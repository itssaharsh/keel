import { expect, test } from "vitest";

import { type Facts, progress } from "./progress";
import { LIVE, type Sent, type Session } from "./session";

const ADA = 1_000_000n;
const START = 1_000_000;
const RECOVERY = START + LIVE.campaignMs + LIVE.graceMs;

const facts = (over: Partial<Facts> = {}): Facts => ({
  time: START - 30_000,
  balance: 60n * ADA,
  fundingFee: ADA,
  open: false,
  held: { ballast: null, plain: null },
  claimable: { ballast: 0n, plain: 0n },
  returnFee: null,
  recovered: null,
  paidAfter: null,
  ...over,
});
const sent = (...steps: Sent[]) => steps.map((step) => ({ step, hash: step }));
const funded = (...after: Sent[]): Session => ({
  position: "aa",
  start: START,
  sent: sent("deposit", "fund", ...after),
});

test("the deposit waits for the 60 ADA the seven steps need", () => {
  expect(progress({}, facts()).needed).toBe(60n * ADA);
  expect(progress({}, facts()).can.deposit).toBe(true);
  expect(progress({}, facts({ balance: 59n * ADA })).can.deposit).toBe(false);
});

test("funding waits for the position to be on chain, and nothing is offered while a transaction is on its way", () => {
  const deposited: Session = { position: "aa", sent: sent("deposit") };
  expect(progress({ ...deposited, pending: "deposit" }, facts()).can.fund).toBe(false);
  expect(progress(deposited, facts()).can.fund).toBe(false);
  expect(progress(deposited, facts({ open: true })).can.fund).toBe(true);
  expect(progress(deposited, facts({ open: true })).live).toBe(3);
});

test("a claim is offered once the chain says it would pay, and leaving follows the first Ballast claim", () => {
  const locks = { ballast: 20n * ADA, plain: 20n * ADA };
  const before = progress(funded(), facts({ open: true, held: locks }));
  expect([before.live, before.can.claimBallast, before.can.leave]).toEqual([4, false, false]);

  const vested = facts({ open: true, held: locks, claimable: { ballast: 5n * ADA, plain: 5n * ADA } });
  expect(progress(funded(), vested).can).toMatchObject({ claimBallast: true, claimPlain: true });

  const claimed = progress(
    funded("claimBallast"),
    facts({ open: true, held: { ballast: 15n * ADA, plain: 20n * ADA } }),
  );
  expect([claimed.live, claimed.can.leave]).toEqual([5, true]);
  expect(claimed.locks.ballast).toEqual({ funded: true, left: 15n * ADA, claimed: 5n * ADA });
  expect(claimed.locks.plain.claimed).toBe(0n);
});

test("after the leave the Ballast claim can only be tried, and the recovery opens strictly after the grace period", () => {
  const gone = (time: number) =>
    progress(
      funded("claimBallast", "leave"),
      facts({ time, held: { ballast: 15n * ADA, plain: 20n * ADA }, claimable: { ballast: 0n, plain: 9n * ADA } }),
    );
  expect(gone(RECOVERY).left).toBe(true);
  expect(gone(RECOVERY).live).toBe(6);
  expect(gone(RECOVERY).can).toMatchObject({
    claimBallast: false,
    claimPlain: true,
    tryClaim: true,
    recover: false,
  });
  expect(gone(RECOVERY + 1000).can.recover).toBe(true);
});

test("a recovered lock shows what was claimed before it, from the recovery transaction", () => {
  const over = progress(
    funded("claimBallast", "leave", "recover"),
    facts({ recovered: { back: 13_500_000n, fee: 1_500_000n } }),
  );
  expect(over.live).toBe(8);
  expect(over.locks.ballast).toEqual({ funded: true, left: 0n, claimed: 5n * ADA });
  expect(over.can.recover).toBe(false);
});
