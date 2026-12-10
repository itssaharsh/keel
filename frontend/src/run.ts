// The recorded run: one campaign played with real transactions by `just replay`
// and saved as off-chain/replay.<network>.json. It is the off-chain
// component's `CampaignReport` as JSON: amounts are decimal strings of
// lovelace, times are POSIX milliseconds. Every figure on the first screen is
// computed from it here.

export type RecordedRefusal = { purpose: string; script: string; recordedTx?: string };

export const REFUSALS = [
  ["claimAfterWithdraw", "Claim after withdrawing the deposit"],
  ["someoneElsesReward", "Claim on another depositor's position"],
  ["twoLocksOnePosition", "Two locks claimed on one position's approval"],
  ["forgedPosition", "A second token minted for an open position"],
  ["newDepositOldLock", "A new deposit used to revive an old lock"],
  ["earlyRecovery", "Sponsor takes the reward back before the grace period ends"],
  ["withdrawByNonOwner", "Withdrawing someone else's deposit"],
  ["tokenKeptWithoutBurn", "Taking the deposit but keeping the position token"],
  ["recoveryWithoutFee", "Sponsor's recovery refused without the return fee"],
  ["recoveryByStranger", "Recovery by someone who is not the sponsor refused, fee or no fee"],
] as const;

export type RecordedRun = {
  ballastHash: string;
  vestingHash: string;
  start: number;
  end: number;
  recovery: number;
  leftAt: number;
  deposit: string;
  reward: string;
  transactions: { step: string; hash: string }[];
  // A run recorded before the campaign tried an action does not have it.
  refusals: Partial<Record<(typeof REFUSALS)[number][0], RecordedRefusal>>;
  paid: {
    stayer: { plain: string; ballast: string };
    leaver: { plain: string; ballast: string };
  };
  returned: { plain: string; ballast: string };
  fees: { funding: string; onReturn: string };
  recoveryTx: string;
};

/** The run's moments, in milliseconds since the campaign started. */
export function marks(run: RecordedRun) {
  const end = run.end - run.start;
  return {
    // The leaver's only Ballast claim took what had vested by then: on a
    // linear schedule the amount says when.
    claimed: (end * Number(run.paid.leaver.ballast)) / Number(run.reward),
    left: run.leftAt - run.start,
    end,
    takenBack: run.recovery - run.start,
  };
}

/**
 * The leaver's reward `elapsed` ms into the campaign, in lovelace: how far it
 * has been paid on each kind of lock, how much of it the leave left unpaid,
 * and how much has come back to the sponsor. Both levels rise with the
 * schedule. The Ballast one holds at what the leaver claimed, the plain one
 * keeps rising to the end. The unpaid part stays in the lock until the sponsor
 * takes it back after the grace period, and the return fee comes out of it.
 */
export function levelsAt(
  run: RecordedRun,
  elapsed: number,
): { plain: number; ballast: number; unpaid: number; back: number } {
  const share = Math.min(Math.max(elapsed / (run.end - run.start), 0), 1);
  const vested = Number(run.reward) * share;
  const unpaid = Number(run.returned.ballast);
  return {
    plain: Math.min(vested, Number(run.paid.leaver.plain)),
    ballast: Math.min(vested, Number(run.paid.leaver.ballast)),
    unpaid: elapsed >= run.leftAt - run.start ? unpaid : 0,
    back: elapsed >= run.recovery - run.start ? unpaid - Number(run.fees.onReturn) : 0,
  };
}

/** The steps the page looks up, named as off-chain/src/campaign.ts logs them. */
export const STEP = {
  leaverBallast: "leaver claims the Ballast lock at half time",
  leave: "leaver withdraws the deposit",
  stayerBallast: "stayer claims the Ballast lock",
  stayerPlain: "stayer claims the plain lock",
  leaverPlain: "leaver, gone since half time, claims the plain lock",
} as const;

/**
 * Every transaction of the run with the moment it belongs to. The file records
 * their order, not their times, so each one takes the last moment a step
 * before it reached.
 */
export function timeline(run: RecordedRun): { at: number; step: string; hash: string }[] {
  const moments = marks(run);
  let at = 0;
  return run.transactions.map(({ step, hash }) => {
    if (step === STEP.leaverBallast) at = moments.claimed;
    else if (step === STEP.leave) at = moments.left;
    else if (step === STEP.stayerBallast) at = moments.end;
    else if (hash === run.recoveryTx) at = moments.takenBack;
    return { at, step, hash };
  });
}

/** The hash of one of the run's steps, if it was recorded. */
export const txOf = (run: RecordedRun, step: string): string | undefined =>
  run.transactions.find((tx) => tx.step === step)?.hash;

/** Who refused: Ballast, or the contracts-library validator that holds the locks. */
export const refusedBy = (run: RecordedRun, refusal: RecordedRefusal): string =>
  refusal.script === run.vestingHash ? "the library's vesting validator" : "Ballast";

/**
 * The validator's name for the purpose that refused. The builder reports a
 * withdrawal; the validator's handler for it is `withdraw`.
 */
export const purposeOf = (refusal: RecordedRefusal): string =>
  refusal.purpose === "withdrawal" ? "withdraw" : refusal.purpose;

/** Lovelace as ADA, "1,000" or "499.83". */
export const ada = (lovelace: string | number | bigint, digits = 2): string =>
  (Number(lovelace) / 1e6).toLocaleString("en-US", { maximumFractionDigits: digits });

/** Reward ADA per ADA-day of deposit kept in the campaign. */
export const perAdaDay = (paid: string, deposit: string, keptMs: number): string =>
  (Number(paid) / (Number(deposit) * (keptMs / 86_400_000))).toLocaleString("en-US", {
    maximumFractionDigits: 0,
  });

export const seconds = (ms: number): number => Math.round(ms / 1000);

export const short = (hash: string): string => `${hash.slice(0, 6)}…${hash.slice(-4)}`;
