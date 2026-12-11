import {
  applyParamsToScript,
  type BuiltTx,
  customNetwork,
  deserializeAddress,
  guard,
  type IEvaluator,
  type IFetcher,
  type ISubmitter,
  mConStr0,
  mConStr1,
  mint,
  type NetworkInput,
  output,
  type PlutusScript,
  referenceInput,
  resolveScriptHash,
  spend,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  cancelParts,
  claimParts,
  lockParts,
  nftNameFromRef,
  registerWithdrawalScript,
  requiredRemainder,
  sortVestingBundle,
  type VestingDatum,
  vestingScript,
  vestingScriptAddress,
} from "@contracts-library/meshjs";

import { bundledBlueprint } from "./blueprint.generated.js";

// Ballast: reward campaigns whose rewards vest only while the depositor stays.
//
// A depositor opens a position (their ADA plus a position token, at the
// Ballast script). The sponsor locks the reward in the contracts-library's
// linear vesting contract, unchanged, with the Ballast script as beneficiary
// and as locker, and the position and the sponsor named in the lock. The
// library asks the beneficiary to approve every claim; Ballast approves only
// while that position is open. Withdrawing the deposit burns the token, so
// later claims are refused and the unvested reward stays in the lock. The
// library asks the locker to approve the recovery; Ballast approves it for
// the sponsor, with a tenth of the ADA that comes back paid to the treasury.
//
// This module has no Node-only dependencies (no `fs`), so it is safe to import
// in a browser frontend as well as a backend. The on-chain blueprint is bundled
// in at build time from ../blueprint/plutus.json (see
// scripts/bundle-blueprint.mjs).

/** Plutus language version the on-chain validators are compiled to. */
export const LANGUAGE_VERSION = "V3" as const;

/**
 * Shape of the CIP-57 blueprint produced by the on-chain `aiken build`. Only
 * the fields this library reads are named; the index signatures tolerate the
 * many other fields a real plutus.json carries (preamble, redeemer, datum, …).
 */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

// Aiken prefixes validator titles with their module name, e.g.
// "ballast.ballast.mint". We match on the "<validator>.<purpose>" suffix so
// the lookup is independent of the module (file) name.
export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(
      `Validator "${suffix}" not found in blueprint. Available: ${known}`,
    );
  }
  return validator.compiledCode;
}

/** The blueprint inlined at build time, or null if none was bundled. */
export { bundledBlueprint };

/** Whether a blueprint was bundled into this build. */
export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

/**
 * Where the contracts read the chain and send transactions. Every Mesh
 * provider (BlockfrostProvider, YaciProvider, ...) is both. Give a MeshWallet
 * the same provider object: its UTxO reads are cached for 10 s, and a submit
 * clears that cache.
 */
export type BallastProvider = IFetcher & ISubmitter;

/**
 * The chain's "now": the latest block's time (POSIX ms). Validity ranges built
 * from it never start ahead of the slot the node checks them against, as the
 * local clock can while the next block is pending.
 */
export async function chainTime(fetcher: IFetcher): Promise<number> {
  const block = await fetcher.get("blocks/latest");
  return Number(block.time) * 1000;
}

/** The payment key hash behind an address. */
export function paymentKeyHash(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error("The address has no payment key");
  return pubKeyHash;
}

/**
 * The Settings instance that can pause new deposits: the settings NFT (policy
 * id + hex token name) and the address of the UTxO holding it. See
 * `settingsRefFor` in ./settings.ts.
 */
export type SettingsRef = {
  policyId: string;
  tokenName: string;
  address: string;
};

/** The UTxO holding the settings NFT, or undefined if it isn't on chain. */
export async function findSettingsUtxo(
  fetcher: IFetcher,
  settings: SettingsRef,
): Promise<UTxO | undefined> {
  const utxos = await fetcher.fetchAddressUTxOs(
    settings.address,
    settings.policyId + settings.tokenName,
  );
  return utxos.find((u) => u.output.plutusData !== undefined);
}

/**
 * Protocol fees, in basis points, paid to the treasury. The validator refuses
 * a claim or a recovery that does not pay its fee (reward_lock.ak).
 */
export const CLAIM_FEE_BPS = 50n; // 0.5% of the reward ADA a claim takes out
export const RETURN_FEE_BPS = 1_000n; // 10% of the reward ADA a sponsor recovers
// An output cannot hold less than the ledger's minimum (just under 1 ADA).
const SMALLEST_FEE = 1_000_000n;
const feeOf = (lovelace: bigint, bps: bigint): bigint => {
  // Rounded up: the validator wants the fee to cover its share in full.
  const fee = (lovelace * bps + 9_999n) / 10_000n;
  return fee > SMALLEST_FEE ? fee : SMALLEST_FEE;
};
/**
 * The least ADA a reward lock holds. The library's default (1.5 ADA) is under
 * the ledger's minimum for a lock that names a position and a sponsor, so a
 * claim near the end of a schedule would leave an output too small to exist.
 */
export const LOCK_MIN_LOVELACE = 2_500_000n;
const lovelaceIn = (utxo: UTxO): bigint =>
  BigInt(utxo.output.amount.find((asset) => asset.unit === "lovelace")?.quantity ?? 0);

export type BallastInput = {
  /** Reads chain state (UTxOs, protocol parameters, cost models) and submits. */
  provider: BallastProvider;
  /** "preprod", "preview", or a devnet's `customNetwork(...)`. */
  network: NetworkInput;
  /** The Settings instance whose `pause_protocol` flag gates new deposits. */
  settings: SettingsRef;
  /**
   * The key address the protocol fees are paid to, with no stake part; its
   * key hash is a script parameter.
   */
  treasury: string;
  /**
   * Computes the scripts' execution units in place of the builder's own
   * evaluation. The campaign passes one that does not run the scripts, to put
   * a refused action on chain as a failed transaction.
   */
  evaluator?: IEvaluator;
};

/**
 * A local devnet as a network to build for. It restarts with a new genesis, so
 * its slot clock is read from the indexer: slot length and epoch length from
 * `/genesis` when it serves one (else 1 s slots), and the start from the latest
 * block's time and slot.
 */
export async function devnetNetwork(provider: {
  get(url: string): Promise<any>;
}): Promise<NetworkInput> {
  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // No genesis endpoint (Yaci Store): keep the devnet default of 1 s slots.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

/** Which script refused a transaction, and in which of its purposes. */
export type Refusal = { purpose: string; script: string };

/**
 * Build a transaction that a script must refuse, and say which script did.
 * Anything else (it builds, or fails for another reason) is an error.
 */
export async function refused(build: () => Promise<BuiltTx>): Promise<Refusal> {
  try {
    await build();
  } catch (error) {
    const { code, message = "" } = error as { code?: string; message?: string };
    const script = /script: ([0-9a-f]{56})/.exec(message)?.[1];
    if (code === "EVALUATION_FAILED" && script !== undefined) {
      // The message starts with the failing part: `withdrawal: ...`, `spend "label": ...`.
      return { purpose: message.split(/[ :]/)[0]!, script };
    }
    throw error;
  }
  throw new Error("a transaction that should have been refused was built");
}

/** One reward: `reward` lovelace vesting linearly from `start` to `end`. */
export type RewardTerms = {
  /** The key that funds the lock and may recover what is left. */
  sponsorKeyHash: string;
  /** Token name (hex) of the position the reward is tied to. */
  position: string;
  reward: bigint;
  /** POSIX milliseconds. */
  start: number;
  end: number;
  /** How long after `end` the depositor can still claim, in milliseconds. */
  grace: number;
};

export class Ballast {
  /** The one script behind every purpose: mint, spend, withdraw, publish. */
  readonly script: PlutusScript;
  /** Its hash: the position policy id, and the reward locks' beneficiary and locker. */
  readonly hash: string;
  /** The address positions live at. */
  readonly address: string;
  /** Hash of the library's vesting validator, where the reward locks live. */
  readonly vestingHash: string;
  /** The Settings instance this script is bound to. */
  readonly settings: SettingsRef;
  /** Where `claim` and `recover` pay the protocol fees. */
  readonly treasury: string;
  /** Builds every Ballast transaction; public for callers composing their own. */
  readonly builder: TxBuilder;
  private readonly provider: BallastProvider;

  constructor(input: BallastInput) {
    if (bundledBlueprint === null) {
      throw new Error(
        "No blueprint was bundled into this build. Build the on-chain component " +
          "(its `just build` writes ../blueprint/plutus.json), then run the " +
          "off-chain `just build`.",
      );
    }
    const { stakeCredentialHash, stakeScriptCredentialHash } = deserializeAddress(input.treasury);
    if (stakeCredentialHash || stakeScriptCredentialHash) {
      throw new Error(
        "The treasury address must have no stake part: the validator counts the " +
          "return fee only at the treasury key's bare address.",
      );
    }
    this.provider = input.provider;
    this.settings = input.settings;
    this.treasury = input.treasury;
    this.builder = new TxBuilder({
      network: input.network,
      provider: input.provider,
      ...(input.evaluator && { evaluator: input.evaluator }),
    });
    const vesting = vestingScript();
    this.vestingHash = resolveScriptHash(vesting.code, vesting.version);
    const code = applyParamsToScript(findValidator(bundledBlueprint, "ballast.mint"), [
      this.vestingHash,
      paymentKeyHash(input.treasury),
      input.settings.policyId,
      input.settings.tokenName,
    ]);
    this.script = { code, version: LANGUAGE_VERSION };
    this.hash = resolveScriptHash(code, LANGUAGE_VERSION);
    this.address = this.builder.scriptAddress(this.script);
  }

  /**
   * Register the script's stake credential, once per network. The library
   * calls the beneficiary and the locker as a zero-ADA withdrawal, and the
   * ledger accepts a withdrawal only from a registered credential.
   */
  register = (payer: TxWallet): Promise<BuiltTx> =>
    this.builder.build([registerWithdrawalScript(this.script)], { payer });

  /**
   * Whether a failed `register` submission was refused because the credential
   * is already registered, which is fine: it can never be deregistered.
   */
  static alreadyRegistered = (error: unknown): boolean =>
    JSON.stringify((error as { cause?: unknown })?.cause ?? "").includes("StakeKeyRegistered");

  /**
   * Open a position owned by the wallet's key and put the deposit in it:
   * lovelace, or assets by unit, such as a pool's LP tokens (without lovelace
   * the position holds the minimum an output needs). The position token's
   * name is derived from a UTxO this transaction spends, so no two positions
   * ever share a name. Refused while the protocol is paused. Returns the
   * built, UNSIGNED transaction and the position's token name.
   */
  open = async (
    wallet: TxWallet,
    deposit: bigint | Record<string, bigint>,
  ): Promise<{ built: BuiltTx; name: string }> => {
    const settingsUtxo = await findSettingsUtxo(this.provider, this.settings);
    if (settingsUtxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${this.settings.address}. ` +
          "Launch the Settings instance first (`just settings-init`).",
      );
    }
    const { utxos, changeAddress } = await this.builder.readPayer(wallet);
    const seed = utxos[0];
    if (seed === undefined) throw new Error("No UTxOs found in wallet");
    const owner = paymentKeyHash(changeAddress);
    const name = nftNameFromRef({ txHash: seed.txHash, outputIndex: seed.outputIndex });
    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: seed, label: "seed" }),
        mint.plutus({
          script: this.script,
          redeemer: { data: mConStr0([mConStr0([seed.txHash, seed.outputIndex])]) },
          assets: { [name]: 1n },
        }),
        output({
          address: this.address,
          value: {
            ...(typeof deposit === "bigint" ? { lovelace: deposit } : deposit),
            [this.hash + name]: 1n,
          },
          datum: { type: "inline", data: mConStr0([owner]) },
          label: "position",
        }),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        guard.pubKey({ keyHash: owner }),
      ],
      { payer: wallet },
    );
    return { built, name };
  };

  /** The open position with this token name, or undefined once withdrawn. */
  position = async (name: string): Promise<UTxO | undefined> =>
    (await this.provider.fetchAddressUTxOs(this.address, this.hash + name))[0];

  /**
   * The library vesting datum for a reward tied to a position. Ballast holds
   * both roles, so it approves every claim and the recovery. Two bundle
   * entries lock nothing (their total is zero): under the Ballast policy they
   * name the position whose owner may claim, and the key of the sponsor who
   * may take back what is left.
   */
  rewardLock(terms: RewardTerms): VestingDatum {
    return {
      beneficiary: { kind: "script", hash: this.hash },
      locker: { kind: "script", hash: this.hash },
      vesting: sortVestingBundle([
        { policyId: "", assetName: "", total: terms.reward },
        { policyId: this.hash, assetName: terms.position, total: 0n },
        { policyId: this.hash, assetName: terms.sponsorKeyHash, total: 0n },
      ]),
      startTime: terms.start,
      endTime: terms.end,
      recoveryTime: terms.end + terms.grace,
    };
  }

  /**
   * The fee `claim` adds on a lock Ballast holds: a share of the ADA the claim
   * takes out at `validFrom`, which is the lock's ADA less the remainder the
   * library sends back to it (none once everything has vested).
   */
  claimFee = (lock: UTxO, datum: VestingDatum, validFrom: number): bigint => {
    if (!(datum.beneficiary.kind === "script" && datum.beneficiary.hash === this.hash)) return 0n;
    const remainder = requiredRemainder(datum, validFrom);
    const rest = remainder.find((asset) => asset.policyId === "")?.total ?? 0n;
    const kept = remainder.length === 0 ? 0n : rest > LOCK_MIN_LOVELACE ? rest : LOCK_MIN_LOVELACE;
    const out = lovelaceIn(lock) - kept;
    return out > 0n ? feeOf(out, CLAIM_FEE_BPS) : 0n;
  };

  /** The fee `recover` adds: a share of the ADA the sponsor takes back. */
  returnFee = (lock: UTxO): bigint => feeOf(lovelaceIn(lock), RETURN_FEE_BPS);

  /**
   * The sponsor locks rewards in the library's vesting contract, one lock per
   * datum, all in one transaction.
   */
  fund = (sponsor: TxWallet, ...datums: VestingDatum[]): Promise<BuiltTx> =>
    this.builder.build(
      datums.map((datum) => lockParts({ datum, minUtxoLovelace: LOCK_MIN_LOVELACE })),
      { payer: sponsor },
    );

  /**
   * A vesting lock among a transaction's outputs: one `fund` created, or the
   * remainder a `claim` returned (undefined when the claim took the rest).
   * `marker` picks one of several by hex text only its datum holds: the
   * position's token name, or a key beneficiary's hash.
   */
  lockIn = async (txHash: string, marker = ""): Promise<UTxO | undefined> =>
    (await this.provider.fetchUTxOs(txHash)).find(
      (utxo) =>
        utxo.output.address === vestingScriptAddress() &&
        (utxo.output.plutusData ?? "").includes(marker),
    );

  /**
   * Claim what has vested by `validFrom` (default: the chain's time), through
   * the library's own `claimParts`. When the beneficiary is this script, the
   * claim is approved only if the transaction references the open position the
   * lock names and is signed by that position's owner: the wallet, unless
   * `owner` names another key that will sign. Such a claim pays the claim fee.
   */
  claim = async (
    wallet: TxWallet,
    lock: UTxO,
    datum: VestingDatum,
    options: { position?: UTxO; validFrom?: number; owner?: string } = {},
  ): Promise<BuiltTx> => {
    const { changeAddress } = await this.builder.readPayer(wallet);
    const validFrom = options.validFrom ?? (await chainTime(this.provider));
    const fee = this.claimFee(lock, datum, validFrom);
    return this.builder.build(
      [
        ...claimParts({
          vestingUtxo: lock,
          datum,
          validFrom,
          authorizer: { scriptCbor: this.script.code },
          minUtxoLovelace: LOCK_MIN_LOVELACE,
        }),
        fee > 0n &&
          output({ address: this.treasury, value: { lovelace: fee }, label: "claim fee" }),
        options.position !== undefined &&
          referenceInput({ utxo: options.position, label: "position" }),
        guard.pubKey({ keyHash: options.owner ?? paymentKeyHash(changeAddress) }),
      ],
      { payer: wallet },
    );
  };

  /** Withdraw the deposit. Burns the position token, which ends its claims. */
  withdraw = async (wallet: TxWallet, position: UTxO): Promise<BuiltTx> => {
    const { changeAddress } = await this.builder.readPayer(wallet);
    const token = position.output.amount.find((asset) => asset.unit.startsWith(this.hash));
    if (token === undefined) throw new Error("This UTxO holds no position token");
    return this.builder.build(
      [
        spend.plutus({
          utxo: position,
          script: this.script,
          redeemer: { data: mConStr0([]) },
          label: "position",
        }),
        mint.plutus({
          script: this.script,
          redeemer: { data: mConStr1([]) },
          assets: { [token.unit.slice(this.hash.length)]: -1n },
        }),
        guard.pubKey({ keyHash: paymentKeyHash(changeAddress) }),
      ],
      { payer: wallet },
    );
  };

  /**
   * After the grace period, the sponsor takes back whatever is still in the
   * lock, vested or not, through the library's `cancelParts`, and pays the
   * return fee out of it. Ballast, the locker, approves only with that fee
   * and the signature of the sponsor the lock names: the wallet, unless
   * `sponsor` names another key that will sign. `validFrom` defaults to the
   * chain's time.
   */
  recover = async (
    wallet: TxWallet,
    lock: UTxO,
    datum: VestingDatum,
    options: { validFrom?: number; sponsor?: string } = {},
  ): Promise<BuiltTx> => {
    const { changeAddress } = await this.builder.readPayer(wallet);
    return this.builder.build(
      [
        ...cancelParts({
          vestingUtxo: lock,
          datum,
          validFrom: options.validFrom ?? (await chainTime(this.provider)),
          authorizer: { scriptCbor: this.script.code },
        }),
        output({
          address: this.treasury,
          value: { lovelace: this.returnFee(lock) },
          label: "return fee",
        }),
        guard.pubKey({ keyHash: options.sponsor ?? paymentKeyHash(changeAddress) }),
      ],
      { payer: wallet },
    );
  };
}
