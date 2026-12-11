import {
  type BuiltTx,
  guard,
  type IEvaluator,
  mConStr0,
  mint,
  output,
  referenceInput,
  type Signer,
  spend,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { cancelParts, claimParts, type VestingDatum } from "@contracts-library/meshjs";

import {
  Ballast,
  chainTime,
  findSettingsUtxo,
  paymentKeyHash,
  type Refusal,
  refused,
} from "./contract.js";
import { type ChainProvider, waitForTx, waitUntil } from "./node.js";

// One reward campaign, played end to end with real transactions: a sponsor, a
// depositor who stays and a depositor who leaves at half time. Each depositor
// gets the same reward twice, once in a plain library vesting lock (paid to
// their key) and once in a Ballast lock (tied to their position), so the two
// can be compared on the same deposits and the same schedule. Along the way
// the actors try the actions Ballast must refuse, and can leave each one on
// chain as a failed transaction.
//
// The devnet integration test and `just replay` both run this.

export type Actor = { wallet: TxWallet & Signer; address: string };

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
  /**
   * Also put every refused action on chain as a failed transaction. `ballast`
   * is the same instance built with the `unevaluated` evaluator; each payer
   * pays for one action and loses its collateral, so there is one per action.
   */
  record?: { ballast: Ballast; payers: Actor[] };
  log?: (line: string) => void;
};

/** A refusal, and the same transaction in a block, marked as failing (with `record`). */
export type RecordedRefusal = Refusal & { recordedTx?: string };

/** How many refused actions a campaign tries: `record` needs as many payers. */
export const REFUSED_ACTIONS = 10;

/**
 * Give each payer two small UTxOs, one of them to lose as collateral, in one
 * transaction from `funder`.
 */
export async function fundPayers(ballast: Ballast, funder: Actor, payers: Actor[]): Promise<BuiltTx> {
  const lovelace = 10_000_000n;
  return ballast.builder.build(
    payers.flatMap(({ address }) => [
      output({ address, value: { lovelace } }),
      output({ address, value: { lovelace } }),
    ]),
    { payer: funder.wallet },
  );
}

type RedeemerTag = "SPEND" | "MINT" | "CERT" | "REWARD" | "VOTE" | "PROPOSE";
const REDEEMER_TAGS: readonly RedeemerTag[] = ["SPEND", "MINT", "CERT", "REWARD", "VOTE", "PROPOSE"];

/**
 * An evaluator that does not run the scripts: every redeemer gets the same
 * generous budget. A builder that uses it builds a transaction a script will
 * refuse, which the strict builder never does.
 */
export const unevaluated: IEvaluator = {
  evaluateTx: async (tx) =>
    (deserializeTx(tx).witnessSet().redeemers()?.values() ?? []).map((redeemer) => ({
      index: Number(redeemer.index()),
      tag: REDEEMER_TAGS[redeemer.tag()]!,
      budget: { mem: 2_000_000, steps: 1_000_000_000 },
    })),
};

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
    claimAfterWithdraw: RecordedRefusal;
    someoneElsesReward: RecordedRefusal;
    twoLocksOnePosition: RecordedRefusal;
    forgedPosition: RecordedRefusal;
    newDepositOldLock: RecordedRefusal;
    earlyRecovery: RecordedRefusal;
    withdrawByNonOwner: RecordedRefusal;
    tokenKeptWithoutBurn: RecordedRefusal;
    recoveryWithoutFee: RecordedRefusal;
    recoveryByStranger: RecordedRefusal;
  };
  /** Reward lovelace each depositor received, per kind of lock. */
  paid: {
    stayer: { plain: bigint; ballast: bigint };
    leaver: { plain: bigint; ballast: bigint };
  };
  /** Reward lovelace left in the leaver's lock when the sponsor could recover it. */
  returned: { plain: bigint; ballast: bigint };
  /** Lovelace the treasury received: out of the Ballast claims, and out of the recovery. */
  fees: { onClaim: bigint; onReturn: bigint };
  recoveryTx: string;
};

/** What a forger puts beside a forged token: the least an output can hold. */
const FORGED_DEPOSIT = 2_000_000n;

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

export async function playCampaign(input: CampaignInput): Promise<CampaignReport> {
  const { provider, ballast, sponsor, stayer, leaver, deposit, reward } = input;
  const log = input.log ?? (() => undefined);
  const transactions: CampaignReport["transactions"] = [];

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

  const payers = [...(input.record?.payers ?? [])];
  const recorded: string[] = [];
  /**
   * Try an action that must be refused: `by` builds it and a script says no.
   * With `record`, the same action is then built without running the scripts,
   * marked as failing and submitted, paid for by a payer of its own. A node
   * takes a transaction marked as failing only if one of its scripts does
   * fail, and then keeps the payer's collateral and spends nothing else. The
   * action carries the signature of `by`, unless a `stranger` can try it as
   * well, in which case the payer is the one acting.
   */
  const tried = async (
    by: Actor,
    build: (ballast: Ballast, payer: Actor) => Promise<BuiltTx>,
    stranger = false,
  ): Promise<RecordedRefusal> => {
    const refusal = await refused(() => build(ballast, by));
    if (input.record === undefined) return refusal;
    const payer = payers.pop();
    if (payer === undefined) throw new Error("record needs one payer for each refused action");
    const { tx } = await build(input.record.ballast, payer);
    // The validity flag follows the witnesses, outside the signed body: true
    // (f5), then no auxiliary data (f6).
    if (!tx.endsWith("f5f6")) throw new Error("the transaction does not end in its validity flag");
    const failing = await input.record.ballast.builder.fromCbor(`${tx.slice(0, -4)}f4f6`);
    await failing.sign({ signers: stranger ? payer.wallet : [payer.wallet, by.wallet] });
    await failing.submit();
    recorded.push(failing.txHash);
    log(`  refused, and recorded as failed transaction ${failing.txHash}`);
    return { ...refusal, recordedTx: failing.txHash };
  };
  /** Wait until every recorded transaction so far is in a block: its inputs must still be there. */
  const recordedLanded = async () => {
    for (const hash of recorded.splice(0)) {
      const info = await found(
        () => provider.get(`txs/${hash}`).catch(() => undefined),
        `the failed transaction ${hash}`,
      );
      // Blockfrost says which kind it is; the devnet's indexer does not.
      if (info.valid_contract === true) throw new Error(`${hash} is on chain as a passing one`);
    }
  };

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
  /** The same reward in the library's lock as it comes: paid to a key, recovered by a key. */
  const plain = (actor: Actor): VestingDatum => ({
    beneficiary: { kind: "key", hash: keyOf(actor) },
    locker: { kind: "key", hash: keyOf(sponsor) },
    vesting: [{ policyId: "", assetName: "", total: reward }],
    startTime: start,
    endTime: end,
    recoveryTime: end + input.graceMs,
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
  ): Promise<{ paid: bigint; fee: bigint; rest: UTxO | undefined }> => {
    const hash = await submit(step, actor, built);
    const rest = await ballast.lockIn(hash, marker);
    return { paid: lovelaceOf(before) - lovelaceOf(rest), fee: await feeIn(hash), rest };
  };

  // ---- First half: both positions are open. Things that must not work.
  await waitUntil(provider, start + 2000);
  const now = await chainTime(provider);
  log("first half: trying the refused actions");

  const someoneElsesReward = await tried(
    leaver,
    (ballast, payer) =>
      ballast.claim(payer.wallet, locks.stayerBallast, datums.stayerBallast, {
        position: stayerPosition.utxo,
      }),
    true,
  );

  const twoLocksOnePosition = await tried(leaver, (ballast, payer) =>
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
      { payer: payer.wallet },
    ),
  );

  const forgedPosition = await tried(
    leaver,
    async (ballast, payer) => {
      const settings = await found(
        () => findSettingsUtxo(provider, ballast.settings),
        "the Settings UTxO",
      );
      const seed = (await ballast.builder.readPayer(payer.wallet)).utxos[0]!;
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
            value: { lovelace: FORGED_DEPOSIT, [ballast.hash + stayerPosition.name]: 1n },
            datum: { type: "inline", data: mConStr0([keyOf(payer)]) },
          }),
          referenceInput({ utxo: settings }),
          guard.pubKey({ keyHash: keyOf(payer) }),
        ],
        { payer: payer.wallet },
      );
    },
    true,
  );

  /**
   * The library's Cancel with Ballast called as the locker, and nothing else,
   * stated honestly as happening at `validFrom`. The library's builder will
   * not write a time before the recovery time, so the validity is set here.
   */
  const cancelOf = (ballast: Ballast, utxo: UTxO, datum: VestingDatum, validFrom: number) => [
    ...cancelParts({
      vestingUtxo: utxo,
      datum,
      validFrom: Math.max(validFrom, datum.recoveryTime),
      authorizer: { scriptCbor: ballast.script.code },
    }).filter((part) => !(part && "kind" in part && part.kind === "validity")),
    validity({ from: validFrom }),
  ];

  const earlyRecovery = await tried(sponsor, (ballast, payer) =>
    // A full recovery, fee included, before the grace period is over.
    ballast.builder.build(
      [
        ...cancelOf(ballast, locks.leaverBallast, datums.leaverBallast, now),
        output({
          address: ballast.treasury,
          value: { lovelace: ballast.returnFee(locks.leaverBallast) },
        }),
        guard.pubKey({ keyHash: keyOf(sponsor) }),
      ],
      { payer: payer.wallet },
    ),
  );

  const withdrawByNonOwner = await tried(
    leaver,
    (ballast, payer) => ballast.withdraw(payer.wallet, stayerPosition.utxo),
    true,
  );

  const tokenKeptWithoutBurn = await tried(leaver, (ballast, payer) =>
    ballast.builder.build(
      [
        spend.plutus({
          utxo: leaverPosition.utxo,
          script: ballast.script,
          redeemer: { data: mConStr0([]) },
        }),
        guard.pubKey({ keyHash: keyOf(leaver) }),
      ],
      { payer: payer.wallet },
    ),
  );

  // ---- Half time: the leaver takes what has vested and leaves.
  await waitUntil(provider, half);
  await recordedLanded();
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

  const claimAfterWithdraw = await tried(leaver, (ballast, payer) =>
    ballast.claim(payer.wallet, leaverBallastRest, datums.leaverBallast, {
      owner: keyOf(leaver),
    }),
  );
  const again = await open("leaver deposits again", leaver);
  const newDepositOldLock = await tried(leaver, (ballast, payer) =>
    ballast.claim(payer.wallet, leaverBallastRest, datums.leaverBallast, {
      position: again.utxo,
      owner: keyOf(leaver),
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
  const afterGrace = await chainTime(provider);
  const recoveryWithoutFee = await tried(sponsor, (ballast, payer) =>
    ballast.builder.build(
      [
        ...cancelOf(ballast, leaverBallastRest, datums.leaverBallast, afterGrace),
        guard.pubKey({ keyHash: keyOf(sponsor) }),
      ],
      { payer: payer.wallet },
    ),
  );
  const recoveryByStranger = await tried(
    leaver,
    (ballast, payer) => ballast.recover(payer.wallet, leaverBallastRest, datums.leaverBallast),
    true,
  );
  await recordedLanded();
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
      recoveryWithoutFee,
      recoveryByStranger,
    },
    paid: {
      stayer: { plain: stayerPlain.paid, ballast: stayerBallast.paid },
      leaver: { plain: leaverPlain.paid, ballast: leaverBallastHalf.paid },
    },
    // What was still locked when the sponsor could recover it.
    returned: { plain: lovelaceOf(leaverPlain.rest), ballast: lovelaceOf(leaverBallastRest) },
    fees: {
      onClaim: leaverBallastHalf.fee + stayerBallast.fee,
      onReturn: await feeIn(recoveryTx),
    },
    recoveryTx,
  };
}
