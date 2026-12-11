import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  type BuiltTx,
  MeshWallet,
  mint,
  type NetworkInput,
  YaciProvider,
} from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import {
  type Actor,
  type CampaignReport,
  fundPayers,
  playCampaign,
  REFUSED_ACTIONS,
  unevaluated,
} from "./campaign.js";
import { Ballast, chainTime, hasBundledBlueprint, paymentKeyHash, refused } from "./contract.js";
import { resolveNetwork, topupOnDevnet, waitForTx, waitUntil } from "./node.js";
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

  async function newWallet(): Promise<Actor & { words: string[] }> {
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    return { wallet, address: await wallet.getChangeAddress(), words };
  }

  /** A fresh wallet funded by the faucet: one collateral UTxO, two to spend. */
  async function fundedWallet(): Promise<Actor & { words: string[] }> {
    const { wallet, address, words } = await newWallet();
    // Yaci's topup amount is in ADA, not lovelace.
    for (const ada of ["10", "10000", "10000"]) await topupOnDevnet(provider, address, ada);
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

  /** What a Ballast instance bound to a new Settings instance of the operator's is built from. */
  async function launch(paused: boolean) {
    const input = { provider, wallet: operator.wallet, network };
    const { built, deployment } = await launchSettings({ ...input, paused });
    await submit(built);
    const settings = new ProtocolSettings({ ...input, deployment });
    const treasury = operatorAddress(deployment, 0);
    return { provider, network, settings: settings.ref, treasury };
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
    const launched = await launch(false);
    ballast = new Ballast(launched);
    const payers = await Promise.all(Array.from({ length: REFUSED_ACTIONS }, newWallet));
    await submit(await fundPayers(ballast, operator, payers));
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
      record: { ballast: new Ballast({ ...launched, evaluator: unevaluated }), payers },
      log: (line) => console.log(line),
    });
  }, 900_000);

  const byBallast = (purpose: string) => ({ purpose, script: ballast.hash });

  // ---- The refused actions. Each was built against the live devnet during
  // the campaign and failed in the script named here.

  it("every refused action is on chain as a failed transaction that cost its collateral", async () => {
    const recorded = Object.values(report.refusals).map((refusal) => refusal.recordedTx);
    expect(new Set(recorded).size).toBe(REFUSED_ACTIONS);
    for (const hash of recorded) {
      const tx = await provider.get(`txs/${hash}`);
      expect(tx.fees).toBeGreaterThan(0);
      expect(tx.fees).toBe(tx.total_collateral);
    }
  });

  it("claim refused after withdraw", () => {
    expect(report.refusals.claimAfterWithdraw).toMatchObject(byBallast("withdrawal"));
  });

  it("claim on someone else's position refused without its owner's signature", () => {
    expect(report.refusals.someoneElsesReward).toMatchObject(byBallast("withdrawal"));
  });

  it("one approval refused for two locks when only one position is shown", () => {
    expect(report.refusals.twoLocksOnePosition).toMatchObject(byBallast("withdrawal"));
  });

  it("forging a second token for an open position refused", () => {
    expect(report.refusals.forgedPosition).toMatchObject(byBallast("mint"));
  });

  it("claim on an old lock refused with a new deposit", () => {
    expect(report.refusals.newDepositOldLock).toMatchObject(byBallast("withdrawal"));
  });

  it("sponsor's recovery refused before the grace period ends, by the library", () => {
    expect(report.refusals.earlyRecovery).toMatchObject({
      purpose: "spend",
      script: ballast.vestingHash,
    });
  });

  it("withdrawal of someone else's deposit refused", () => {
    expect(report.refusals.withdrawByNonOwner).toMatchObject(byBallast("spend"));
  });

  it("taking the deposit while keeping the position token refused", () => {
    expect(report.refusals.tokenKeptWithoutBurn).toMatchObject(byBallast("spend"));
  });

  it("sponsor's recovery refused without the return fee", () => {
    expect(report.refusals.recoveryWithoutFee).toMatchObject(byBallast("withdrawal"));
  });

  it("recovery by someone who is not the sponsor refused, fee or no fee", () => {
    expect(report.refusals.recoveryByStranger).toMatchObject(byBallast("withdrawal"));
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

  it("pays the protocol 0.5% of what the Ballast claims took out and 10% of what returns", () => {
    // The two Ballast claims took out half a reward and a whole one; plain claims carry no fee.
    expect(report.fees.onClaim).toBe(((report.paid.leaver.ballast + report.paid.stayer.ballast) * 5n) / 1_000n);
    expect(report.fees.onClaim).toBe(((REWARD / 2n + REWARD) * 5n) / 1_000n);
    expect(report.fees.onReturn).toBe(report.returned.ballast / 10n);
  });

  // ---- Outside the campaign.

  it("a paused protocol refuses new deposits", async () => {
    const paused = new Ballast(await launch(true));
    expect(
      await refused(async () => (await paused.open(stayer.wallet, DEPOSIT)).built),
    ).toEqual({ purpose: "mint", script: paused.hash });
  }, 120_000);

  it("a position holds a pool's LP token as its deposit, and gives it back", async () => {
    // A stand-in for a pool's LP token: 5,000 of a token only the stayer can mint.
    const lp = "4c50";
    await submit(
      await ballast.builder.build(
        [
          mint.native({
            script: { type: "sig", keyHash: paymentKeyHash(stayer.address) },
            assets: { [lp]: 5_000n },
          }),
        ],
        { payer: stayer.wallet },
      ),
    );
    const held = async (address: string) =>
      (await provider.fetchAddressUTxOs(address))
        .flatMap((utxo) => utxo.output.amount)
        .find((asset) => asset.unit.endsWith(lp) && asset.unit.length === 56 + lp.length);
    const unit = (await held(stayer.address))!.unit;

    const { built, name } = await ballast.open(stayer.wallet, { [unit]: 5_000n });
    await submit(built);
    const position = (await ballast.position(name))!;
    expect(position.output.amount).toContainEqual({ unit, quantity: "5000" });
    expect(await held(stayer.address)).toBeUndefined();

    await submit(await ballast.withdraw(stayer.wallet, position));
    expect(await held(stayer.address)).toMatchObject({ quantity: "5000" });
  }, 120_000);

  it("a claim near the end leaves a lock the ledger still accepts", async () => {
    const { built, name } = await ballast.open(stayer.wallet, DEPOSIT);
    await submit(built);
    const position = (await ballast.position(name))!;
    // 6 ADA over two minutes, already 100 seconds in: 1 ADA has yet to vest,
    // less than an output may hold.
    const now = Math.ceil((await chainTime(provider)) / 1000) * 1000;
    const datum = ballast.rewardLock({
      sponsorKeyHash: paymentKeyHash(sponsor.address),
      position: name,
      reward: 6n * ADA,
      start: now - 100_000,
      end: now + 20_000,
      grace: 10_000,
    });
    const lock = (await ballast.lockIn(await submit(await ballast.fund(sponsor.wallet, datum))))!;

    const claim = await ballast.claim(stayer.wallet, lock, datum, { position, validFrom: now });
    const rest = (await ballast.lockIn(await submit(claim), name))!;
    // The lock keeps 2.5 ADA, more than the 1 ADA it must, and the rest is paid.
    expect(rest.output.amount).toMatchObject([{ unit: "lovelace", quantity: "2500000" }]);

    await waitUntil(provider, datum.endTime);
    const last = await ballast.claim(stayer.wallet, rest, datum, { position });
    expect(await ballast.lockIn(await submit(last), name)).toBeUndefined();
    await submit(await ballast.withdraw(stayer.wallet, position));
  }, 180_000);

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
