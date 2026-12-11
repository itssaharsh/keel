import { lockParts, requiredRemainder } from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import { pubKeyAddress, serializeAddressObj, type UTxO } from "@meshsdk/core";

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

  it("refuses a treasury address with a stake part, which the validator would not count", () => {
    const staked = serializeAddressObj(pubKeyAddress("00".repeat(28), "22".repeat(28)), 0);
    expect(
      () =>
        new Ballast({
          provider: undefined as never,
          network: "preprod",
          settings: settingsRef(0),
          treasury: staked,
        }),
    ).toThrow(/no stake part/);
  });

  it("binds the treasury into the script: another treasury is another script", () => {
    const other = new Ballast({
      provider: undefined as never,
      network: "preprod",
      settings: settingsRef(0),
      treasury: operatorAddress({ ...deployment(0), authKeyHash: "11".repeat(28) }, 0),
    });
    expect(other.hash).not.toBe(offline(settingsRef(0)).hash);
  });

  it("holds both roles of the lock, and names the position and the sponsor without locking anything for them", () => {
    const ballast = offline(settingsRef(0));
    const datum = ballast.rewardLock(terms);
    expect(datum.beneficiary).toEqual({ kind: "script", hash: ballast.hash });
    expect(datum.locker).toEqual({ kind: "script", hash: ballast.hash });
    // In the ascending key order the library asks for.
    expect(datum.vesting).toEqual([
      { policyId: "", assetName: "", total: terms.reward },
      { policyId: ballast.hash, assetName: terms.sponsorKeyHash, total: 0n },
      { policyId: ballast.hash, assetName: terms.position, total: 0n },
    ]);
    expect(datum.recoveryTime).toBe(terms.end + terms.grace);
  });

  it("is a lock the unmodified library accepts and schedules", () => {
    const datum = offline(settingsRef(0)).rewardLock(terms);
    // lockParts validates the bundle and the value; it throws on a bad lock.
    expect(lockParts({ datum })).toHaveLength(1);
    // Half way through, half the reward must stay; the two naming entries need nothing.
    expect(requiredRemainder(datum, (terms.start + terms.end) / 2)).toEqual([
      { policyId: "", assetName: "", total: terms.reward / 2n },
    ]);
  });

  it("charges 0.5% of what a claim takes out of a Ballast lock, and nothing on a plain lock", () => {
    const ballast = offline(settingsRef(0));
    const tied = ballast.rewardLock(terms);
    const plain = { ...tied, beneficiary: { kind: "key", hash: terms.sponsorKeyHash } } as const;
    const lock = {
      input: { txHash: "00".repeat(32), outputIndex: 0 },
      output: { address: "", amount: [{ unit: "lovelace", quantity: terms.reward.toString() }] },
    };
    const half = (terms.start + terms.end) / 2;
    expect(treasury.startsWith("addr_test1")).toBe(true);
    // Half way, half the reward goes back to the lock: the fee is on the other half.
    expect(ballast.claimFee(lock, tied, half)).toBe((terms.reward / 2n) * 5n / 1_000n);
    // At the end nothing goes back: the fee is on the whole lock.
    expect(ballast.claimFee(lock, tied, terms.end)).toBe((terms.reward * 5n) / 1_000n);
    expect(ballast.claimFee(lock, plain, terms.end)).toBe(0n);
    // A fee smaller than an output can hold is raised to 1 ADA.
    const small = { ...lock, output: { ...lock.output, amount: [{ unit: "lovelace", quantity: "10000000" }] } };
    expect(ballast.claimFee(small, { ...tied, vesting: [{ ...tied.vesting[0]!, total: 10_000_000n }] }, terms.end)).toBe(1_000_000n);
  });


  it("rounds the return fee up, so ten times the fee always covers what comes back", () => {
    const lock = {
      input: { txHash: "00".repeat(32), outputIndex: 0 },
      output: { address: "", amount: [{ unit: "lovelace", quantity: "1000000001" }] },
    } as UTxO;
    expect(offline(settingsRef(0)).returnFee(lock)).toBe(100_000_001n);
  });
});
