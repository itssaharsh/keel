import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, type NetworkInput, YaciProvider } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import { type Actor, type CampaignReport, playCampaign, refused } from "./campaign.js";
import { Ballast, chainTime, hasBundledBlueprint, paymentKeyHash } from "./contract.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { launchSettings, operatorAddress, ProtocolSettings } from "./settings.js";

// Ballast against a real local devnet (Yaci DevKit), with real transactions:
// one whole campaign (see ./campaign.ts), then the pause flag and the recovery
// rule. Gated so it runs ONLY when a devnet is available and the on-chain
// blueprint has been built:
//
//   • INDEXER_URL — written to ../.env by `just -f devnet/Justfile dev`, or
//     exported by the devnet component's ephemeral `just test`.
//   • a bundled blueprint — produced by the on-chain `just build`.
//
// Otherwise it skips, so `just test` stays green with no devnet. This file ends
// in `.test.ts`, so it is excluded from the library build (tsconfig).

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

// When set (by the end-to-end CI smoke test), a skip is a failure — but only
// once a devnet is actually live (INDEXER_URL set).
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("Ballast on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error(
        "Devnet is live but no bundled blueprint — build the on-chain component first.",
      );
    });
  });
}

const ADA = 1_000_000n;
const DEPOSIT = 100n * ADA;
const REWARD = 1_000n * ADA;

(canRun ? describe : describe.skip)("Ballast on a Yaci devnet", () => {
  let provider: YaciProvider;
  let network: NetworkInput;
  let operator: Actor;
  let sponsor: Actor;
  let stayer: Actor;
  let leaver: Actor;
  let ballast: Ballast;
  let report: CampaignReport;

  /** A fresh wallet funded by the faucet: one collateral UTxO, two to spend. */
  async function fundedWallet(): Promise<Actor & { words: string[] }> {
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    const address = await wallet.getChangeAddress();
    // Yaci's topup amount is in ADA, not lovelace.
    for (const ada of ["10", "10000", "10000"]) await provider.addressTopup(address, ada);
    for (let tries = 0; (await provider.fetchAddressUTxOs(address)).length < 3; tries++) {
      if (tries > 60) throw new Error("the devnet faucet did not fund the wallet in time");
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return { wallet, address, words };
  }

  const submit = async (built: BuiltTx): Promise<string> => {
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash);
    return built.txHash;
  };

  /** A Ballast instance bound to a new Settings instance owned by the operator. */
  async function launch(paused: boolean): Promise<Ballast> {
    const input = { provider, wallet: operator.wallet, network };
    const { built, deployment } = await launchSettings({ ...input, paused });
    await submit(built);
    const settings = new ProtocolSettings({ ...input, deployment });
    const treasury = operatorAddress(deployment, 0);
    return new Ballast({ provider, network, settings: settings.ref, treasury });
  }

  beforeAll(async () => {
    provider = new YaciProvider(indexerUrl, adminUrl);
    const funded = await fundedWallet();
    operator = funded;
    sponsor = await fundedWallet();
    stayer = await fundedWallet();
    leaver = await fundedWallet();
    network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: funded.words,
      },
      provider,
    );
    ballast = await launch(false);
    // One minute of campaign, twenty seconds of grace.
    report = await playCampaign({
      provider,
      ballast,
      sponsor,
      stayer,
      leaver,
      deposit: DEPOSIT,
      reward: REWARD,
      durationMs: 60_000,
      graceMs: 20_000,
      leadMs: 5_000,
      log: (line) => console.log(line),
    });
  }, 900_000);

  const byBallast = (purpose: string) => ({ purpose, script: ballast.hash });

  // ---- The refused actions. Each was built against the live devnet during
  // the campaign and failed in the script named here.

  it("claim refused after withdraw", () => {
    expect(report.refusals.claimAfterWithdraw).toEqual(byBallast("withdrawal"));
  });

  it("claim on someone else's position refused without its owner's signature", () => {
    expect(report.refusals.someoneElsesReward).toEqual(byBallast("withdrawal"));
  });

  it("one approval refused for two locks when only one position is shown", () => {
    expect(report.refusals.twoLocksOnePosition).toEqual(byBallast("withdrawal"));
  });

  it("forging a second token for an open position refused", () => {
    expect(report.refusals.forgedPosition).toEqual(byBallast("mint"));
  });

  it("claim on an old lock refused with a new deposit", () => {
    expect(report.refusals.newDepositOldLock).toEqual(byBallast("withdrawal"));
  });

  it("sponsor's recovery refused before the grace period ends, by the library", () => {
    expect(report.refusals.earlyRecovery).toEqual({
      purpose: "spend",
      script: ballast.vestingHash,
    });
  });

  it("withdrawal of someone else's deposit refused", () => {
    expect(report.refusals.withdrawByNonOwner).toEqual(byBallast("spend"));
  });

  it("taking the deposit while keeping the position token refused", () => {
    expect(report.refusals.tokenKeptWithoutBurn).toEqual(byBallast("spend"));
  });

  // ---- What the campaign paid.

  it("pays the stayer in full on both kinds of lock", () => {
    expect(report.paid.stayer).toEqual({ plain: REWARD, ballast: REWARD });
  });

  it("pays a leaver in full on a plain lock, and returns nothing to the sponsor", () => {
    expect(report.paid.leaver.plain).toBe(REWARD);
    expect(report.returned.plain).toBe(0n);
  });

  it("pays a half-time leaver half on Ballast, and returns the other half to the sponsor", () => {
    expect(report.paid.leaver.ballast).toBe(REWARD / 2n);
    expect(report.returned.ballast).toBe(REWARD / 2n);
    expect(report.recoveryTx).toMatch(/^[0-9a-f]{64}$/);
  });

  it("pays the protocol 0.5% of the reward tied to positions and 10% of what returns", () => {
    // Two Ballast locks were funded; the two plain locks carry no fee.
    expect(report.fees.funding).toBe((2n * REWARD * 5n) / 1_000n);
    expect(report.fees.onReturn).toBe(report.returned.ballast / 10n);
  });

  // ---- Outside the campaign.

  it("a paused protocol refuses new deposits", async () => {
    const paused = await launch(true);
    expect(
      await refused(async () => (await paused.open(stayer.wallet, DEPOSIT)).built),
    ).toEqual({ purpose: "mint", script: paused.hash });
  }, 120_000);

  it("after the grace period the sponsor's recovery takes a reward nobody claimed", async () => {
    const { built, name } = await ballast.open(stayer.wallet, DEPOSIT);
    await submit(built);
    const position = (await ballast.position(name))!;
    const start = Math.ceil((await chainTime(provider)) / 1000) * 1000;
    const datum = ballast.rewardLock({
      sponsorKeyHash: paymentKeyHash(sponsor.address),
      position: name,
      reward: REWARD,
      start,
      end: start + 10_000,
      grace: 10_000,
    });
    const lock = (await ballast.lockIn(await submit(await ballast.fund(sponsor.wallet, datum))))!;

    // The stayer never claims. Once the grace period is over the sponsor takes
    // the whole reward, although all of it had vested.
    await waitUntil(provider, datum.recoveryTime + 2000);
    const recovery = await submit(await ballast.recover(sponsor.wallet, lock, datum));
    expect(await ballast.lockIn(recovery)).toBeUndefined();

    // The stayer's claim now spends a lock that is gone: the node refuses it.
    await expect(
      ballast.claim(stayer.wallet, lock, datum, { position }).then(submit),
    ).rejects.toSatisfy((error) =>
      /BadInputsUTxO|All inputs are spent/.test(
        JSON.stringify((error as { cause?: unknown }).cause),
      ),
    );
    await submit(await ballast.withdraw(stayer.wallet, position));
  }, 180_000);
});
