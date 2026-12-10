import {
  BlockfrostProvider,
  BrowserWallet,
  type BuiltTx,
  CachedFetcher,
  MeshWallet,
  TxError,
  type UTxO,
  YaciProvider,
} from "@meshsdk/core";
import {
  claimParts,
  requiredRemainder,
  type VestingDatum,
  vestingScriptAddress,
} from "@contracts-library/meshjs";
import {
  Ballast,
  chainTime,
  devnetNetwork,
  LOCK_MIN_LOVELACE,
  operatorAddress,
  paymentKeyHash,
  refused,
  settingsRefFor,
} from "keel-off-chain";

import { deployment, devnet } from "../site";
import type { Facts } from "./progress";
import { CONFIRM_MS, LIVE, type Refused, type Session, type WalletChoice } from "./session";

// The one module that owns the chain side of the page: the provider, the
// Ballast contract, the connected wallet and the transactions of the live
// steps. It pulls in MeshJS, a large download, so the page loads it with
// `import("./chain")` and the first screen never waits for it.

/**
 * Every read and submit goes to /chain on the page's own server, which
 * forwards it to the devnet or to the preprod provider and keeps the key (see
 * vite.config.ts). There is no other endpoint, so no mainnet provider. The
 * wallet and the builders share this one object: a submit clears the UTxO
 * cache they read through.
 */
export const provider = devnet ? new YaciProvider("/chain/") : new BlockfrostProvider("/chain");

let building: Promise<Ballast> | undefined;

/** The Ballast contract bound to this build's Settings deployment, as off-chain/src/cli.ts builds it. */
export function ballast(): Promise<Ballast> {
  building ??= (async () => {
    if (deployment === null) throw new Error("This build has no Settings deployment");
    return new Ballast({
      provider,
      network: devnet ? await devnetNetwork(provider) : "preprod",
      settings: settingsRefFor(deployment, 0),
      treasury: operatorAddress(deployment, 0),
    });
  })().catch((error: unknown) => {
    // A devnet that was down may be up at the next try.
    building = undefined;
    throw error;
  });
  return building;
}

/** The wallet is on mainnet. The page keeps no handle to it. */
export class WrongNetwork extends Error {}

/** The wallet is on a testnet, and not this one: the chain has never seen what it holds. */
export class OtherTestnet extends Error {}

/**
 * The wallet as the builders take it: its own UTxOs and its signature, with
 * the change of every transaction sent to one address.
 */
type Payer = {
  getChangeAddress(): Promise<string>;
  getUtxos(): Promise<UTxO[]>;
  getNetworkId(): Promise<number>;
  signTx(tx: string, partial?: boolean, full?: boolean): Promise<string>;
};

export type Connection = {
  wallet: Payer;
  name: string;
  /**
   * The address the wallet named when it first connected, kept in the session.
   * The builders take the position's owner and the locks' sponsor from the
   * payer's change address, so the page holds it still: a wallet that names a
   * new change address after each transaction keeps one key for the whole run.
   */
  address: string;
  throwaway: boolean;
};

/** The connected wallet, for the steps that build and sign with it. */
export let connection: Connection | null = null;

/** The CIP-30 wallet extensions in this browser. */
export const installed = () => BrowserWallet.getInstalledWallets();

/** Words for a new throwaway key. */
export const brew = (): string[] => MeshWallet.brew() as string[];

export async function connect(choice: WalletChoice, kept?: string): Promise<Connection> {
  let wallet: BrowserWallet | MeshWallet;
  if (choice.kind === "extension") {
    wallet = await BrowserWallet.enable(choice.id);
    if ((await wallet.getNetworkId()) !== 0) throw new WrongNetwork();
    // Every testnet has network id 0, so one of the wallet's own UTxOs is asked
    // for here. Not on a reload: a run under way has UTxOs still on their way to a block.
    // shortcut: only the first UTxO is asked for; ask for more if wallets list unconfirmed ones first.
    const [held] = kept === undefined ? await wallet.getUtxos() : [];
    if (
      held &&
      (await provider.fetchUTxOs(held.input.txHash).catch(() => [])).length === 0 &&
      // Only a chain that answers can say it does not know a transaction.
      (await chainTime(provider).then(
        () => true,
        () => false,
      ))
    )
      throw new OtherTestnet();
  } else {
    wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words: choice.words },
    });
    await wallet.init();
  }
  const address = kept ?? (await wallet.getChangeAddress());
  connection = {
    wallet: {
      getChangeAddress: async () => address,
      getUtxos: () => wallet.getUtxos(),
      getNetworkId: () => wallet.getNetworkId(),
      signTx: (tx, partial, full) => wallet.signTx(tx, partial, full),
    },
    name: choice.kind === "extension" ? choice.name : "Throwaway key",
    address,
    throwaway: choice.kind === "throwaway",
  };
  return connection;
}

export function disconnect(): void {
  connection = null;
}

// ---------- what the chain holds ----------

const lovelaceIn = (utxo: UTxO): bigint =>
  BigInt(utxo.output.amount.find((asset) => asset.unit === "lovelace")?.quantity ?? 0);

/**
 * The two locks step 3 funds: the Ballast one tied to the position, and a
 * plain one as the library makes it, paid to the wallet's key (as
 * off-chain/src/campaign.ts builds it). The wallet is the sponsor of both.
 */
function datums(contract: Ballast, key: string, position: string, start: number) {
  const end = start + LIVE.campaignMs;
  const plain: VestingDatum = {
    beneficiary: { kind: "key", hash: key },
    locker: { kind: "key", hash: key },
    vesting: [{ policyId: "", assetName: "", total: LIVE.reward }],
    startTime: start,
    endTime: end,
    recoveryTime: end + LIVE.graceMs,
  };
  return {
    ballast: contract.rewardLock({
      sponsorKeyHash: key,
      position,
      reward: LIVE.reward,
      start,
      end,
      grace: LIVE.graceMs,
    }),
    plain,
  };
}

/** The position and the two locks of this session, as they are on chain now. */
async function held(contract: Ballast, { address }: Connection, session: Session) {
  const key = paymentKeyHash(address);
  const name = session.position ?? "";
  const start = session.start ?? 0;
  const position = session.position ? await contract.position(name) : undefined;
  const locks =
    session.start === undefined ? [] : await provider.fetchAddressUTxOs(vestingScriptAddress());
  const holds = (utxo: UTxO, mark: string) => (utxo.output.plutusData ?? "").includes(mark);
  // A datum writes its times as 8-byte integers.
  const starts = `1b${start.toString(16).padStart(16, "0")}`;
  return {
    position,
    datum: datums(contract, key, name, start),
    // The Ballast lock names the position. The plain one names only the
    // wallet's key, so its start time tells it from an earlier run's.
    ballast: locks.find((utxo) => holds(utxo, name)),
    plain: locks.find(
      (utxo) => !holds(utxo, contract.hash) && holds(utxo, key) && holds(utxo, starts),
    ),
    // Read last: the provider answers a failed UTxO query with an empty list,
    // and only this call throws when the chain cannot be reached.
    time: await chainTime(provider),
  };
}

/** What a claim built at `time` would move out of a lock: what it holds, less what the builder must leave. */
function claimable(lock: UTxO | undefined, datum: VestingDatum, time: number): bigint {
  if (!lock) return 0n;
  const rest = requiredRemainder(datum, time).find((asset) => asset.policyId === "")?.total ?? 0n;
  const stays = rest > 0n && rest < LOCK_MIN_LOVELACE ? LOCK_MIN_LOVELACE : rest;
  return lovelaceIn(lock) > stays ? lovelaceIn(lock) - stays : 0n;
}

type Moved = { spent(address: string): bigint; made(address: string): bigint };
// A transaction in a block does not change: each one is read once.
const moved = new Map<string, Moved>();

/** The lovelace a transaction spent from an address and paid to one; undefined until the provider has it. */
async function movedBy(hash: string): Promise<Moved | undefined> {
  type Entry = {
    address: string;
    amount: { unit: string; quantity: string }[];
    collateral?: boolean;
    reference?: boolean;
  };
  if (!moved.has(hash)) {
    const tx: { inputs: Entry[]; outputs: Entry[] } | undefined = await provider
      .get(`txs/${hash}/utxos`)
      .catch(() => undefined);
    if (!tx) return undefined;
    const at = (entries: Entry[]) => (address: string) =>
      entries
        // Blockfrost lists what was only read or pledged with what was spent.
        .filter((entry) => entry.address === address && !entry.collateral && !entry.reference)
        .flatMap((entry) => entry.amount)
        .filter((asset) => asset.unit === "lovelace")
        .reduce((sum, asset) => sum + BigInt(asset.quantity), 0n);
    moved.set(hash, { spent: at(tx.inputs), made: at(tx.outputs) });
  }
  return moved.get(hash);
}

/**
 * What the recovery moved, read from the transaction itself: the lock it
 * spent, and out of it the fee it paid Ballast's treasury.
 */
async function recoveryOf(contract: Ballast, hash: string): Promise<Facts["recovered"]> {
  const tx = await movedBy(hash);
  if (!tx) return null;
  const fee = tx.made(contract.treasury);
  return { back: tx.spent(vestingScriptAddress()) - fee, fee };
}

/** What a claim paid, read from its transaction: what it took out of the lock, less what it left there. */
async function claimOf(hash: string): Promise<bigint | null> {
  const tx = await movedBy(hash);
  return tx ? tx.spent(vestingScriptAddress()) - tx.made(vestingScriptAddress()) : null;
}

/** The wallet's ADA, over the UTxOs the wallet itself lists: they may be at several addresses. */
const balanceOf = async ({ wallet }: Connection): Promise<bigint> =>
  (await wallet.getUtxos()).reduce((sum, utxo) => sum + lovelaceIn(utxo), 0n);

export async function read(connection: Connection, session: Session): Promise<Facts> {
  const contract = await ballast();
  const now = await held(contract, connection, session);
  const sent = session.sent ?? [];
  const recovery = sent.find((tx) => tx.step === "recover");
  const leave = sent.findIndex((tx) => tx.step === "leave");
  const claimAfter =
    leave === -1 ? undefined : sent.slice(leave).findLast((tx) => tx.step === "claimPlain");
  return {
    time: now.time,
    balance: await balanceOf(connection),
    fundingFee: contract.fundingFee(now.datum.ballast, now.datum.plain),
    open: now.position !== undefined,
    held: {
      ballast: now.ballast ? lovelaceIn(now.ballast) : null,
      plain: now.plain ? lovelaceIn(now.plain) : null,
    },
    claimable: {
      ballast: claimable(now.ballast, now.datum.ballast, now.time),
      plain: claimable(now.plain, now.datum.plain, now.time),
    },
    returnFee: now.ballast ? contract.returnFee(now.ballast) : null,
    recovered: recovery && !now.ballast ? await recoveryOf(contract, recovery.hash) : null,
    // Not asked for while it is still on its way to a block.
    paidAfter:
      claimAfter && claimAfter.hash !== session.pending ? await claimOf(claimAfter.hash) : null,
  };
}

// ---------- the steps ----------

/** What a step is doing, for its button to say. */
export type Stage = "building" | "signing" | "waiting";
type Report = (stage: Stage) => void;

/** Build a transaction, sign it with the connected wallet and submit it. */
async function send(build: () => Promise<BuiltTx>, report: Report): Promise<string> {
  report("building");
  // The wallet's view of its own UTxOs is kept for 10 s; a build must not start from an old one.
  CachedFetcher.wrap(provider).clearVolatile();
  const built = await build();
  report("signing");
  await built.sign();
  await built.submit();
  return built.txHash;
}

/** Step 2: open a position with the deposit in it. */
export async function deposit({ wallet }: Connection, report: Report) {
  const contract = await ballast();
  // Throws when the chain cannot be reached, which the builder's own reads do not.
  await chainTime(provider);
  let position = "";
  const hash = await send(async () => {
    const opened = await contract.open(wallet, LIVE.deposit);
    position = opened.name;
    return opened.built;
  }, report);
  return { hash, position };
}

/** Step 3: as the sponsor, fund the two locks in one transaction. */
export async function fund(connection: Connection, session: Session, report: Report) {
  const contract = await ballast();
  // Whole seconds, so every time of the campaign is the start of a slot.
  const start = Math.ceil((await chainTime(provider)) / 1000) * 1000 + LIVE.leadMs;
  const datum = datums(contract, paymentKeyHash(connection.address), session.position!, start);
  const hash = await send(() => contract.fund(connection.wallet, datum.ballast, datum.plain), report);
  return { hash, start };
}

/** Steps 4 and 6: claim what has vested, from the Ballast lock or from the plain one. */
export async function claim(
  connection: Connection,
  session: Session,
  lock: "ballast" | "plain",
  report: Report,
) {
  const contract = await ballast();
  const now = await held(contract, connection, session);
  const hash = await send(
    () =>
      lock === "ballast"
        ? contract.claim(connection.wallet, now.ballast!, now.datum.ballast, {
            position: now.position,
          })
        : // The library's parts as they are, signed by the key the lock pays.
          contract.builder.build(
            claimParts({
              vestingUtxo: now.plain!,
              datum: now.datum.plain,
              validFrom: now.time,
              minUtxoLovelace: LOCK_MIN_LOVELACE,
            }),
            { payer: connection.wallet },
          ),
    report,
  );
  return { hash };
}

/** Step 5: withdraw the deposit, which burns the position token. */
export async function leave(connection: Connection, session: Session, report: Report) {
  const contract = await ballast();
  const now = await held(contract, connection, session);
  return { hash: await send(() => contract.withdraw(connection.wallet, now.position!), report) };
}

/**
 * Step 6: build the Ballast claim with the position gone. The script refuses
 * it while the transaction is being built, so nothing is signed or sent: a
 * failing transaction on chain would cost the wallet its collateral.
 */
export async function tryClaim(connection: Connection, session: Session): Promise<Refused> {
  const contract = await ballast();
  const now = await held(contract, connection, session);
  let said = "";
  const refusal = await refused(() =>
    contract
      .claim(connection.wallet, now.ballast!, now.datum.ballast)
      .catch((error: unknown) => {
        said = (error as Error).message;
        throw error;
      }),
  );
  // The evaluation's own first line: which redeemer failed.
  return { ...refusal, reason: said.split("\n")[0]! };
}

/**
 * Step 7: as the sponsor, take back what the Ballast lock still holds. The
 * builder writes the chain's time as the start of validity, and the page
 * offers this only once that time is past the end of the grace period.
 */
export async function recover(connection: Connection, session: Session, report: Report) {
  const contract = await ballast();
  const now = await held(contract, connection, session);
  return {
    hash: await send(
      () => contract.recover(connection.wallet, now.ballast!, now.datum.ballast),
      report,
    ),
  };
}

export class NotConfirmed extends Error {}

/**
 * Wait until the provider knows a submitted transaction's outputs: it is in a
 * block. It is asked for by its hash every `every` ms, whatever addresses the
 * wallet used.
 */
export async function landed(hash: string, every: number): Promise<void> {
  const deadline = Date.now() + CONFIRM_MS;
  while (Date.now() < deadline) {
    // Not before the next block; the provider answers an unknown transaction with an error.
    await new Promise((resolve) => setTimeout(resolve, every));
    if ((await provider.fetchUTxOs(hash).catch(() => [])).length > 0) return;
  }
  throw new NotConfirmed();
}

/** Why a step did not go through, as the page words it. */
export type Failure =
  | { kind: "declined" | "unconfirmed" | "provider" | "setup" | "other" }
  | { kind: "funds"; missing?: bigint };

export function explain(error: unknown): Failure {
  if (error instanceof NotConfirmed) return { kind: "unconfirmed" };
  if (TxError.is(error, "SIGN_DECLINED", "SIGNER_FAILED")) return { kind: "declined" };
  if (TxError.is(error, "INSUFFICIENT_FUNDS")) {
    const { unit, missing } = error.details;
    return { kind: "funds", missing: unit === "lovelace" ? missing : undefined };
  }
  if (TxError.is(error, "INSUFFICIENT_COLLATERAL")) return { kind: "funds" };
  if (TxError.is(error, "PROVIDER_FAILED", "SUBMIT_FAILED")) return { kind: "provider" };
  const { message, cause } = (error ?? {}) as { message?: string; cause?: unknown };
  const said = `${message} ${JSON.stringify(cause ?? "")}`;
  // No Settings UTxO, or a withdrawal from a stake credential nobody registered.
  if (/Settings UTxO not found|WithdrawalsNotInRewards/.test(said)) return { kind: "setup" };
  if (said.includes("No UTxOs found")) return { kind: "funds" };
  // The providers throw the server's answer as it came, not an Error.
  return { kind: error instanceof Error ? "other" : "provider" };
}
