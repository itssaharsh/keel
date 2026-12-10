import { LIVE, type Sent, type Session } from "./session";

// Where the live run stands. The session says which transactions were sent;
// the chain says what they left behind, and only that enables a step.

/** What the chain holds for this session, as chain.ts reads it. Amounts in lovelace. */
export type Facts = {
  /** The latest block's time, POSIX ms: the only clock the steps go by. */
  time: number;
  balance: bigint;
  /** What funding the two locks pays Ballast's treasury. */
  fundingFee: bigint;
  /** The position is at the Ballast script. */
  open: boolean;
  /** What each lock holds; null when there is no lock: not funded yet, claimed whole, or taken back. */
  held: { ballast: bigint | null; plain: bigint | null };
  /** What a claim built now would move out of each lock. */
  claimable: { ballast: bigint; plain: bigint };
  /** What taking the Ballast lock back would pay the treasury; null when there is no lock. */
  returnFee: bigint | null;
  /** The recovery, read from its transaction: what came back after the fee, and the fee. */
  recovered: { back: bigint; fee: bigint } | null;
  /** What the plain lock's latest claim since the leave paid, read from its transaction. */
  paidAfter: bigint | null;
};

/** One lock as its plate shows it. `funded` is false until the funding transaction is in a block. */
export type LockView = { funded: boolean; left: bigint; claimed: bigint };

export type Action = Sent | "tryClaim";

export type Progress = {
  /** The step whose turn it is, 2 to 7; 8 once nothing is left to do. */
  live: number;
  /** Which buttons the chain says can succeed now. */
  can: Record<Action, boolean>;
  /** What the wallet must hold before the first step, for all seven. */
  needed: bigint;
  /** The deposit has been withdrawn. */
  left: boolean;
  locks: { ballast: LockView; plain: LockView };
  /** The campaign's times (POSIX ms), once it is funded. */
  start?: number;
  end?: number;
  recovery?: number;
};

export function progress(session: Session, facts: Facts): Progress {
  const has = (step: Sent) => session.sent?.some((tx) => tx.step === step) ?? false;
  const { held, claimable, recovered } = facts;
  const funded = session.start !== undefined;
  const end = funded ? session.start! + LIVE.campaignMs : undefined;
  const recovery = funded ? end! + LIVE.graceMs : undefined;
  const left = has("leave") && !facts.open;
  const quiet = session.pending === undefined;

  // A lock that is not there was either never seen (its funding is still on
  // its way) or emptied: by claims, or for the Ballast one by the recovery.
  const lock = (now: bigint | null, emptied: bigint | null): LockView =>
    now !== null
      ? { funded: true, left: now, claimed: LIVE.reward - now }
      : emptied !== null
        ? { funded: true, left: 0n, claimed: emptied }
        : { funded: false, left: 0n, claimed: 0n };
  const locks = {
    ballast: lock(
      held.ballast,
      recovered
        ? LIVE.reward - recovered.back - recovered.fee
        : has("claimBallast")
          ? LIVE.reward
          : null,
    ),
    plain: lock(held.plain, has("claimPlain") ? LIVE.reward : null),
  };

  const needed = LIVE.deposit + 2n * LIVE.reward + facts.fundingFee + LIVE.spare;
  const live =
    session.position === undefined
      ? 2
      : !funded
        ? 3
        : !left
          ? has("claimBallast")
            ? 5
            : 4
          : held.ballast === null
            ? 8
            : session.refusal === undefined
              ? 6
              : 7;
  return {
    live,
    needed,
    left,
    locks,
    start: session.start,
    end,
    recovery,
    can: {
      deposit: quiet && live === 2 && facts.balance >= needed,
      fund: quiet && live === 3 && facts.open,
      claimBallast: quiet && funded && facts.open && claimable.ballast > 0n,
      claimPlain: quiet && funded && claimable.plain > 0n,
      leave: quiet && live === 5 && facts.open,
      tryClaim: quiet && left && held.ballast !== null,
      // The library's validator wants the recovery strictly after this time.
      recover: quiet && left && held.ballast !== null && facts.time > recovery!,
    },
  };
}
