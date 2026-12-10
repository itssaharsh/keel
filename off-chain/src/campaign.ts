import {
  type BuiltTx,
  guard,
  mConStr0,
  mint,
  output,
  referenceInput,
  spend,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";
import {
  cancelRedeemer,
  claimParts,
  type VestingDatum,
  vestingScript,
} from "@contracts-library/meshjs";

import { Ballast, chainTime, findSettingsUtxo, paymentKeyHash } from "./contract.js";
import { type ChainProvider, waitForTx, waitUntil } from "./node.js";

// One reward campaign, played end to end with real transactions: a sponsor, a
// depositor who stays and a depositor who leaves at half time. Each depositor
// gets the same reward twice, once in a plain library vesting lock (paid to
// their key) and once in a Ballast lock (tied to their position), so the two
// can be compared on the same deposits and the same schedule. Along the way
// the actors try the actions Ballast must refuse.
//
// The devnet integration test and `just replay` both run this.

export type Actor = { wallet: TxWallet; address: string };

export type CampaignInput = {
  provider: ChainProvider;
  ballast: Ballast;
  sponsor: Actor;
  stayer: Actor;
  leaver: Actor;
  /** Each depositor's deposit, in lovelace. */
  deposit: bigint;
  /** Each reward lock, in lovelace. */
  reward: bigint;
  durationMs: number;
  /** How long after the end a depositor can still claim. */
  graceMs: number;
  /** How long after the locks are funded the campaign starts. */
  leadMs: number;
  log?: (line: string) => void;
};

/** Which script refused a transaction, and in which of its purposes. */
export type Refusal = { purpose: string; script: string };

export type CampaignReport = {
  ballastHash: string;
  vestingHash: string;
  /** POSIX milliseconds. */
  start: number;
  end: number;
  recovery: number;
  /** Chain time when the leaver's deposit was withdrawn. */
  leftAt: number;
  deposit: bigint;
  reward: bigint;
  /** Every submitted transaction, in order. */
  transactions: { step: string; hash: string }[];
  /** The actions that were tried and refused. */
  refusals: {
    claimAfterWithdraw: Refusal;
    someoneElsesReward: Refusal;
    twoLocksOnePosition: Refusal;
    forgedPosition: Refusal;
    newDepositOldLock: Refusal;
    earlyRecovery: Refusal;
    withdrawByNonOwner: Refusal;
    tokenKeptWithoutBurn: Refusal;
  };
  /** Reward lovelace each depositor received, per kind of lock. */
  paid: {
    stayer: { plain: bigint; ballast: bigint };
    leaver: { plain: bigint; ballast: bigint };
  };
  /** Reward lovelace left in the leaver's lock when the sponsor could recover it. */
  returned: { plain: bigint; ballast: bigint };
  /** Lovelace the treasury received: when the locks were funded, and out of the recovery. */
  fees: { funding: bigint; onReturn: bigint };
  recoveryTx: string;
};

const lovelaceOf = (utxo: UTxO | undefined): bigint =>
  BigInt(utxo?.output.amount.find((asset) => asset.unit === "lovelace")?.quantity ?? 0);

/** Retry a chain read until it returns a value: an indexer can lag a block. */
async function found<T>(read: () => Promise<T | undefined>, what: string): Promise<T> {
  for (let tries = 0; tries < 60; tries++) {
    const value = await read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`${what} did not appear on chain in time`);
}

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

export async function playCampaign(input: CampaignInput): Promise<CampaignReport> {
  const { provider, ballast, sponsor, stayer, leaver, deposit, reward } = input;
  const log = input.log ?? (() => undefined);
  const transactions: CampaignReport["transactions"] = [];
  const vesting = vestingScript();

  const submit = async (step: string, actor: Actor, built: BuiltTx): Promise<string> => {
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, actor.address);
    transactions.push({ step, hash: built.txHash });
    log(`${step}: ${built.txHash}`);
    return built.txHash;
  };
  const keyOf = (actor: Actor) => paymentKeyHash(actor.address);
  /** What a transaction paid to the protocol's treasury. */
  const feeIn = async (txHash: string): Promise<bigint> =>
    (await provider.fetchUTxOs(txHash))
      .filter((utxo) => utxo.output.address === ballast.treasury)
      .reduce((sum, utxo) => sum + lovelaceOf(utxo), 0n);

  // ---- Setup: the stake credential, two positions, four locks.
  await submit("register the stake credential", sponsor, await ballast.register(sponsor.wallet)).catch(
    (error) => {
      if (!Ballast.alreadyRegistered(error)) throw error;
      log("the stake credential is already registered");
    },
  );

  const open = async (step: string, actor: Actor) => {
    const { built, name } = await ballast.open(actor.wallet, deposit);
    await submit(step, actor, built);
    return { name, utxo: await found(() => ballast.position(name), "the position") };
  };
  const stayerPosition = await open("stayer deposits", stayer);
  const leaverPosition = await open("leaver deposits", leaver);

  // Whole seconds, so every time below is the start of a slot.
  const start = Math.ceil((await chainTime(provider)) / 1000) * 1000 + input.leadMs;
  const end = start + input.durationMs;
  const half = start + input.durationMs / 2;
  const terms = { sponsorKeyHash: keyOf(sponsor), reward, start, end, grace: input.graceMs };
  const tied = (position: string) => ballast.rewardLock({ ...terms, position });
  const plain = (actor: Actor): VestingDatum => ({
    ...tied(""),
    beneficiary: { kind: "key", hash: keyOf(actor) },
    vesting: [{ policyId: "", assetName: "", total: reward }],
  });
  const datums = {
    stayerBallast: tied(stayerPosition.name),
    leaverBallast: tied(leaverPosition.name),
    stayerPlain: plain(stayer),
    leaverPlain: plain(leaver),
  };
  const funded = await submit(
    "sponsor funds four reward locks",
    sponsor,
    await ballast.fund(sponsor.wallet, ...Object.values(datums)),
  );
  const lock = (marker: string) => found(() => ballast.lockIn(funded, marker), "the reward lock");
  const locks = {
    stayerBallast: await lock(stayerPosition.name),
    leaverBallast: await lock(leaverPosition.name),
    stayerPlain: await lock(keyOf(stayer)),
    leaverPlain: await lock(keyOf(leaver)),
  };

  /** Claim a plain lock: the library's parts as they are, signed by the beneficiary. */
  const claimPlain = async (actor: Actor, utxo: UTxO, datum: VestingDatum, validFrom: number) =>
    ballast.builder.build(claimParts({ vestingUtxo: utxo, datum, validFrom }), {
      payer: actor.wallet,
    });

  /** Submit a claim; measure what it paid out and what it left locked. */
  const claimed = async (
    step: string,
    actor: Actor,
    before: UTxO,
    marker: string,
    built: BuiltTx,
  ): Promise<{ paid: bigint; rest: UTxO | undefined }> => {
    const rest = await ballast.lockIn(await submit(step, actor, built), marker);
    return { paid: lovelaceOf(before) - lovelaceOf(rest), rest };
  };

  // ---- First half: both positions are open. Things that must not work.
  await waitUntil(provider, start + 2000);
  const now = await chainTime(provider);
  log("first half: trying the refused actions");

  const someoneElsesReward = await refused(() =>
    ballast.claim(leaver.wallet, locks.stayerBallast, datums.stayerBallast, {
      position: stayerPosition.utxo,
    }),
  );

  const twoLocksOnePosition = await refused(() =>
    ballast.builder.build(
      [
        ...claimParts({
          vestingUtxo: locks.leaverBallast,
          datum: datums.leaverBallast,
          validFrom: now,
          authorizer: { scriptCbor: ballast.script.code },
        }),
        // The second claim rides on the first one's withdrawal and validity.
        ...claimParts({
          vestingUtxo: locks.stayerBallast,
          datum: datums.stayerBallast,
          validFrom: now,
          authorizer: { manual: true },
        }).filter((part) => !(part && "kind" in part && part.kind === "validity")),
        referenceInput({ utxo: leaverPosition.utxo }),
        guard.pubKey({ keyHash: keyOf(leaver) }),
      ],
      { payer: leaver.wallet },
    ),
  );

  const forgedPosition = await refused(async () => {
    const settings = await found(
      () => findSettingsUtxo(provider, ballast.settings),
      "the Settings UTxO",
    );
    const seed = (await ballast.builder.readPayer(leaver.wallet)).utxos[0]!;
    // A second token with the stayer's position name, minted from another seed.
    return ballast.builder.build(
      [
        spend.pubKey({ utxo: seed }),
        mint.plutus({
          script: ballast.script,
          redeemer: { data: mConStr0([mConStr0([seed.txHash, seed.outputIndex])]) },
          assets: { [stayerPosition.name]: 1n },
        }),
        output({
          address: ballast.address,
          value: { lovelace: deposit, [ballast.hash + stayerPosition.name]: 1n },
          datum: { type: "inline", data: mConStr0([keyOf(leaver)]) },
        }),
        referenceInput({ utxo: settings }),
        guard.pubKey({ keyHash: keyOf(leaver) }),
      ],
      { payer: leaver.wallet },
    );
  });

  const earlyRecovery = await refused(() =>
    // The library's Cancel, stated honestly as happening now.
    ballast.builder.build(
      [
        spend.plutus({
          utxo: locks.leaverBallast,
          script: vesting,
          redeemer: { data: cancelRedeemer() },
        }),
        guard.pubKey({ keyHash: keyOf(sponsor) }),
        validity({ from: now }),
      ],
      { payer: sponsor.wallet },
    ),
  );

  const withdrawByNonOwner = await refused(() =>
    ballast.withdraw(leaver.wallet, stayerPosition.utxo),
  );

  const tokenKeptWithoutBurn = await refused(() =>
    ballast.builder.build(
      [
        spend.plutus({
          utxo: leaverPosition.utxo,
          script: ballast.script,
          redeemer: { data: mConStr0([]) },
        }),
        guard.pubKey({ keyHash: keyOf(leaver) }),
      ],
      { payer: leaver.wallet },
    ),
  );

  // ---- Half time: the leaver takes what has vested and leaves.
  await waitUntil(provider, half);
  const leaverBallastHalf = await claimed(
    "leaver claims the Ballast lock at half time",
    leaver,
    locks.leaverBallast,
    leaverPosition.name,
    await ballast.claim(leaver.wallet, locks.leaverBallast, datums.leaverBallast, {
      position: leaverPosition.utxo,
      validFrom: half,
    }),
  );
  const leaverBallastRest = leaverBallastHalf.rest;
  if (leaverBallastRest === undefined) {
    throw new Error("the half-time claim left nothing locked: the campaign is too short");
  }
  await submit(
    "leaver withdraws the deposit",
    leaver,
    await ballast.withdraw(leaver.wallet, leaverPosition.utxo),
  );
  const leftAt = await chainTime(provider);

  const claimAfterWithdraw = await refused(() =>
    ballast.claim(leaver.wallet, leaverBallastRest, datums.leaverBallast),
  );
  const again = await open("leaver deposits again", leaver);
  const newDepositOldLock = await refused(() =>
    ballast.claim(leaver.wallet, leaverBallastRest, datums.leaverBallast, {
      position: again.utxo,
    }),
  );

  // ---- End: everything has vested. The stayer is paid in full, and so is
  // the leaver's plain lock: nothing ties it to the deposit that left.
  await waitUntil(provider, end);
  const stayerBallast = await claimed(
    "stayer claims the Ballast lock",
    stayer,
    locks.stayerBallast,
    stayerPosition.name,
    await ballast.claim(stayer.wallet, locks.stayerBallast, datums.stayerBallast, {
      position: stayerPosition.utxo,
      validFrom: end,
    }),
  );
  const stayerPlain = await claimed(
    "stayer claims the plain lock",
    stayer,
    locks.stayerPlain,
    keyOf(stayer),
    await claimPlain(stayer, locks.stayerPlain, datums.stayerPlain, end),
  );
  const leaverPlain = await claimed(
    "leaver, gone since half time, claims the plain lock",
    leaver,
    locks.leaverPlain,
    keyOf(leaver),
    await claimPlain(leaver, locks.leaverPlain, datums.leaverPlain, end),
  );

  // ---- Recovery: after the grace period the sponsor takes back what the
  // leaver's Ballast lock still holds.
  await waitUntil(provider, end + input.graceMs + 2000);
  const recoveryTx = await submit(
    "sponsor recovers the leaver's unvested reward",
    sponsor,
    await ballast.recover(sponsor.wallet, leaverBallastRest, datums.leaverBallast),
  );

  // ---- The deposits go home.
  await submit(
    "stayer withdraws the deposit",
    stayer,
    await ballast.withdraw(stayer.wallet, stayerPosition.utxo),
  );
  await submit(
    "leaver withdraws the second deposit",
    leaver,
    await ballast.withdraw(leaver.wallet, again.utxo),
  );

  return {
    ballastHash: ballast.hash,
    vestingHash: ballast.vestingHash,
    start,
    end,
    recovery: end + input.graceMs,
    leftAt,
    deposit,
    reward,
    transactions,
    refusals: {
      claimAfterWithdraw,
      someoneElsesReward,
      twoLocksOnePosition,
      forgedPosition,
      newDepositOldLock,
      earlyRecovery,
      withdrawByNonOwner,
      tokenKeptWithoutBurn,
    },
    paid: {
      stayer: { plain: stayerPlain.paid, ballast: stayerBallast.paid },
      leaver: { plain: leaverPlain.paid, ballast: leaverBallastHalf.paid },
    },
    // What was still locked when the sponsor could recover it.
    returned: { plain: lovelaceOf(leaverPlain.rest), ballast: lovelaceOf(leaverBallastRest) },
    fees: { funding: await feeIn(funded), onReturn: await feeIn(recoveryTx) },
    recoveryTx,
  };
}
