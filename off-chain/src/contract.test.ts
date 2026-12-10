import { lockParts, requiredRemainder } from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import { Ballast, hasBundledBlueprint, type SettingsRef } from "./contract.js";
import { operatorAddress, settingsRefFor } from "./settings.js";

// The blueprint is bundled before tests run (the npm "pretest" hook calls
// scripts/bundle-blueprint.mjs), so these run only once the on-chain component
// has been built. They need no wallet or network: script parameterisation,
// address derivation and the reward datum are pure.
const bundled = hasBundledBlueprint();

const deployment = (outputIndex: number) => ({
  seedUtxo: {
    txHash: "0000000000000000000000000000000000000000000000000000000000000000",
    outputIndex,
  },
  authKeyHash: "00000000000000000000000000000000000000000000000000000000",
  applyDelay: 0,
});
const settingsRef = (outputIndex: number): SettingsRef =>
  settingsRefFor(deployment(outputIndex), 0);
const treasury = operatorAddress(deployment(0), 0);

function offline(settings: SettingsRef): Ballast {
  // Pure derivation does not touch the provider; cast for the offline test.
  return new Ballast({ provider: undefined as never, network: "preprod", settings, treasury });
}

const terms = {
  sponsorKeyHash: "11111111111111111111111111111111111111111111111111111111",
  position: "22".repeat(32),
  reward: 1_000_000_000n,
  start: 1_000_000,
  end: 1_120_000,
  grace: 60_000,
};

(bundled ? describe : describe.skip)("Ballast (offline)", () => {
  it("derives one script per Settings instance, at a test-network address", () => {
    const ballast = offline(settingsRef(0));
    expect(ballast.hash).toMatch(/^[0-9a-f]{56}$/);
    expect(ballast.address.startsWith("addr_test1")).toBe(true);
    expect(offline(settingsRef(0)).hash).toBe(ballast.hash);
    expect(offline(settingsRef(1)).hash).not.toBe(ballast.hash);
  });

  it("names the position in the lock without locking anything for it", () => {
    const ballast = offline(settingsRef(0));
    const datum = ballast.rewardLock(terms);
    expect(datum.beneficiary).toEqual({ kind: "script", hash: ballast.hash });
    expect(datum.locker).toEqual({ kind: "key", hash: terms.sponsorKeyHash });
    expect(datum.vesting).toEqual([
      { policyId: "", assetName: "", total: terms.reward },
      { policyId: ballast.hash, assetName: terms.position, total: 0n },
    ]);
    expect(datum.recoveryTime).toBe(terms.end + terms.grace);
  });

  it("is a lock the unmodified library accepts and schedules", () => {
    const datum = offline(settingsRef(0)).rewardLock(terms);
    // lockParts validates the bundle and the value; it throws on a bad lock.
    expect(lockParts({ datum })).toHaveLength(1);
    // Half way through, half the reward must stay; the position entry needs nothing.
    expect(requiredRemainder(datum, (terms.start + terms.end) / 2)).toEqual([
      { policyId: "", assetName: "", total: terms.reward / 2n },
    ]);
  });

  it("charges 0.5% on the reward tied to positions, and nothing on a plain lock", () => {
    const ballast = offline(settingsRef(0));
    const tied = ballast.rewardLock(terms);
    const plain = { ...tied, beneficiary: { kind: "key", hash: terms.sponsorKeyHash } } as const;
    expect(treasury.startsWith("addr_test1")).toBe(true);
    expect(ballast.fundingFee(tied, tied, plain)).toBe((2n * terms.reward * 5n) / 1_000n);
    expect(ballast.fundingFee(plain)).toBe(0n);
    // A fee smaller than an output can hold is raised to 1 ADA.
    expect(ballast.fundingFee({ ...tied, vesting: [{ ...tied.vesting[0]!, total: 10n }] })).toBe(
      1_000_000n,
    );
  });
});
