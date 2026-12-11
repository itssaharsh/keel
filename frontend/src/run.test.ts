import { expect, test } from "vitest";

import { levelsAt, marks, type RecordedRun, timeline } from "./run";

const ADA = 1_000_000;

// The shape of a two-minute run: 1,000 ADA of reward, the leaver claims at
// half time and withdraws 64 s in, the sponsor may recover 60 s after the end
// and a tenth of what it recovers is the return fee.
const run = {
  start: 1_000_000,
  end: 1_120_000,
  recovery: 1_180_000,
  leftAt: 1_064_000,
  reward: String(1_000 * ADA),
  paid: { leaver: { plain: String(1_000 * ADA), ballast: String(500 * ADA) } },
  returned: { plain: "0", ballast: String(500 * ADA) },
  fees: { onClaim: String(7.5 * ADA), onReturn: String(50 * ADA) },
  recoveryTx: "r",
  transactions: [
    { step: "leaver deposits", hash: "a" },
    { step: "leaver claims the Ballast lock at half time", hash: "b" },
    { step: "leaver withdraws the deposit", hash: "c" },
    { step: "leaver deposits again", hash: "d" },
    { step: "stayer claims the Ballast lock", hash: "e" },
    { step: "leaver, gone since half time, claims the plain lock", hash: "f" },
    { step: "sponsor recovers the leaver's unvested reward", hash: "r" },
  ],
} as RecordedRun;

const level = (plain: number, ballast: number, unpaid: number, back: number) => ({
  plain: plain * ADA,
  ballast: ballast * ADA,
  unpaid: unpaid * ADA,
  back: back * ADA,
});

test("both levels rise together while the deposit stays", () => {
  expect(levelsAt(run, 0)).toEqual(level(0, 0, 0, 0));
  expect(levelsAt(run, 30_000)).toEqual(level(250, 250, 0, 0));
  expect(levelsAt(run, 60_000)).toEqual(level(500, 500, 0, 0));
});

test("after the leave the Ballast level holds; the rest is unpaid, not yet back", () => {
  const atLeave = levelsAt(run, 64_000);
  expect(atLeave.ballast).toBe(500 * ADA);
  expect(atLeave.unpaid).toBe(500 * ADA);
  expect(atLeave.back).toBe(0);
  expect(atLeave.plain).toBeCloseTo((1_000 * ADA * 64) / 120);
  expect(levelsAt(run, 179_000)).toEqual(level(1_000, 500, 500, 0));
});

test("the sponsor gets the unpaid part back after the grace period, less the return fee", () => {
  expect(levelsAt(run, 180_000)).toEqual(level(1_000, 500, 500, 450));
});

test("time before the campaign is clamped to its start", () => {
  expect(levelsAt(run, -5_000)).toEqual(level(0, 0, 0, 0));
});

test("the moments come from the run's numbers", () => {
  expect(marks(run)).toEqual({ claimed: 60_000, left: 64_000, end: 120_000, takenBack: 180_000 });
});

test("each transaction takes the last moment reached before it", () => {
  expect(timeline(run).map((tx) => tx.at)).toEqual([
    0, 60_000, 64_000, 64_000, 120_000, 120_000, 180_000,
  ]);
});
