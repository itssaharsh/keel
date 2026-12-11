import { writeFileSync } from "node:fs";

import { MeshWallet, output, TxBuilder } from "@meshsdk/core";

import {
  type Actor,
  type CampaignReport,
  fundPayers,
  playCampaign,
  REFUSED_ACTIONS,
  unevaluated,
} from "./campaign.js";
import { Ballast, findSettingsUtxo, hasBundledBlueprint } from "./contract.js";
import {
  type BallastEnv,
  createBallastFromEnv,
  createWalletFromEnv,
  deploymentFile,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";
import {
  launchSettings,
  operatorAddress,
  ProtocolSettings,
  settingsRefFor,
} from "./settings.js";

// Runnable entry point for `just dev` / `npm start`, the Settings commands and
// the campaign replay. It submits real transactions when the blueprint is
// bundled and the required environment variables are present, and degrades to
// guidance otherwise. The blueprint is bundled from ../blueprint/plutus.json
// before this runs (the npm "pre" hooks call scripts/bundle-blueprint.mjs).
//
//   npm start                                  # status: blueprint + env + settings
//   npx tsx src/cli.ts settings-init [delayMs] # launch the Settings instance
//   npx tsx src/cli.ts pause | unpause         # propose + apply the pause flag
//   npx tsx src/cli.ts replay [seconds] [graceSeconds]

const ADA = 1_000_000n;

async function printStatus(): Promise<void> {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled.");
    console.log(
      "Build the on-chain component first:  just -f ../on-chain/Justfile build",
    );
    return;
  }
  console.log("Bundled on-chain blueprint: ballast (mint, spend, withdraw, publish).");

  const env = loadEnv();
  if (!env.ok) {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return;
  }

  const deployment = loadDeployment(deploymentFile(env.env));
  if (deployment === null) {
    console.log("Environment ready. No Settings instance yet; launch one with:");
    console.log("  npx tsx src/cli.ts settings-init");
    return;
  }
  const { ballast, settings } = await createBallastFromEnv({ env: env.env, deployment });
  console.log(`Ballast script hash (position policy id): ${ballast.hash}`);
  console.log(`Position address: ${ballast.address}`);
  try {
    const state = await settings.read();
    console.log(`Settings: pause_protocol = ${state.paused}`);
    if (state.pending) {
      const at = new Date(state.pending.applyAfter).toISOString();
      console.log(`  pending: pause_protocol = ${state.pending.paused} (apply after ${at})`);
    }
  } catch (err) {
    console.log(err instanceof Error ? err.message : String(err));
  }
}

function requireEnv(): BallastEnv {
  if (!hasBundledBlueprint()) {
    throw new Error(
      "No blueprint bundled. Build on-chain first: " +
        "just -f ../on-chain/Justfile build",
    );
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(
      `Missing required configuration: ${env.missing.join(", ")}. ` +
        "See .env.example.",
    );
  }
  return env.env;
}

async function connect() {
  const env = requireEnv();
  const deployment = loadDeployment(deploymentFile(env));
  if (deployment === null) {
    throw new Error(
      `No Settings instance (${deploymentFile(env)} missing). Launch one first: ` +
        "npx tsx src/cli.ts settings-init",
    );
  }
  return createBallastFromEnv({ env, deployment });
}

async function settingsInit(applyDelay: number): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);

  // On a local devnet, top the wallet up from the faucet so a fresh wallet has
  // funds + collateral. Amount is in ADA. No-op (and not needed) on Blockfrost.
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) {
    console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);
  }

  const { built, deployment } = await launchSettings({
    provider,
    wallet,
    network: await resolveNetwork(env, provider),
    applyDelay,
  });
  await built.sign();
  await built.submit();
  const { txHash } = built;
  await waitForTx(provider, txHash, address);
  saveDeployment(deployment, deploymentFile(env));

  console.log("Settings launched with pause_protocol = false.");
  console.log(`  tx: ${txHash}`);
  console.log(`  saved to ${deploymentFile(env)}; the Ballast script is bound to it.`);
}

async function setPaused(paused: boolean): Promise<void> {
  const { settings, provider, wallet } = await connect();
  const address = await wallet.getChangeAddress();

  // The settings validator rejects a proposal that doesn't change the value.
  const state = await settings.read();
  if (state.paused === paused && state.pending === null) {
    console.log(`Already pause_protocol = ${paused}; nothing to do.`);
    return;
  }

  let applyAfter: number;
  if (state.pending?.paused === paused) {
    applyAfter = state.pending.applyAfter;
    console.log(`pause_protocol = ${paused} is already proposed; applying it.`);
  } else {
    const proposal = await settings.proposePaused(paused);
    await proposal.built.sign();
    await proposal.built.submit();
    const proposeTx = proposal.built.txHash;
    console.log(`Proposed pause_protocol = ${paused}.`);
    console.log(`  tx: ${proposeTx}`);
    await waitForTx(provider, proposeTx, address);
    applyAfter = proposal.applyAfter;
  }

  console.log(`Waiting until ${new Date(applyAfter).toISOString()} to apply it…`);
  await waitUntil(provider, applyAfter);

  const apply = await settings.apply();
  await apply.sign();
  await apply.submit();
  const applyTx = apply.txHash;
  await waitForTx(provider, applyTx, address);
  console.log(`Applied: pause_protocol = ${paused}.`);
  console.log(`  tx: ${applyTx}`);
}

const ada = (lovelace: bigint): string =>
  (Number(lovelace) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Reward ADA per ADA-day of deposit kept in the campaign. */
const perAdaDay = (paid: bigint, deposit: bigint, keptMs: number): string =>
  (Number(paid) / (Number(deposit) * (keptMs / 86_400_000))).toLocaleString("en-US", {
    maximumFractionDigits: 0,
  });

function printReport(report: CampaignReport): void {
  const seconds = (ms: number) => Math.round(ms / 1000);
  const { paid, returned, deposit, reward } = report;
  const stayed = report.end - report.start;
  const left = report.leftAt - report.start;
  const row = (label: string, plain: string, ballast: string) =>
    console.log(`${label.padEnd(34)}${plain.padStart(12)}${ballast.padStart(12)}`);
  console.log("");
  console.log(
    `Campaign: ${ada(reward)} ADA of reward per depositor over ${seconds(stayed)} s, ` +
      `deposits of ${ada(deposit)} ADA. The leaver withdrew ${seconds(left)} s in.`,
  );
  row("", "plain lock", "Ballast");
  row("paid to the stayer (ADA)", ada(paid.stayer.plain), ada(paid.stayer.ballast));
  row("paid to the leaver (ADA)", ada(paid.leaver.plain), ada(paid.leaver.ballast));
  row("left for the sponsor (ADA)", ada(returned.plain), ada(returned.ballast));
  row("  of it, Ballast's 10% fee", "0", ada(report.fees.onReturn));
  row("  Ballast's 0.5% fee, out of claims", "0", ada(report.fees.onClaim));
  row(
    "stayer: reward per ADA-day kept",
    perAdaDay(paid.stayer.plain, deposit, stayed),
    perAdaDay(paid.stayer.ballast, deposit, stayed),
  );
  row(
    "leaver: reward per ADA-day kept",
    perAdaDay(paid.leaver.plain, deposit, left),
    perAdaDay(paid.leaver.ballast, deposit, left),
  );
  // What the sponsor spent (rewards paid, which include the claim fees, plus the return fee)
  // per ADA-day either deposit stayed.
  const cost = {
    plain: paid.stayer.plain + paid.leaver.plain,
    ballast: paid.stayer.ballast + paid.leaver.ballast + report.fees.onReturn,
  };
  row("sponsor: spent per ADA-day kept", perAdaDay(cost.plain, deposit, stayed + left), perAdaDay(cost.ballast, deposit, stayed + left));
  console.log("");
  console.log(
    `Ballast cost the sponsor ${(100 - (Number(cost.ballast) / Number(cost.plain)) * 100).toFixed(0)}% less ` +
      "per ADA-day of deposit kept, fees included.",
  );
  console.log("");
  console.log("Refused actions (the script that refused each, and the failed transaction on chain):");
  for (const [action, refusal] of Object.entries(report.refusals)) {
    console.log(`  ${action.padEnd(24)}${refusal.purpose} ${refusal.script}`);
    console.log(`  ${"".padEnd(24)}${refusal.recordedTx}`);
  }
  console.log("");
  console.log(`Recovery transaction: ${report.recoveryTx}`);
}

/**
 * Play one campaign with four accounts of the wallet in MNEMONIC: the protocol
 * operator, who owns Settings and receives the fees (account 0), the sponsor
 * (1), a depositor who stays (2) and one who leaves at half time (3).
 */
async function replay(durationSeconds: number, graceSeconds: number): Promise<void> {
  const env = requireEnv();
  const { provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const actor = async (accountIndex: number): Promise<Actor> => {
    const { wallet } = await createWalletFromEnv(env, accountIndex, provider);
    return { wallet, address: await wallet.getChangeAddress() };
  };
  const operator = await actor(0);
  const [sponsor, stayer, leaver] = [await actor(1), await actor(2), await actor(3)];
  const deposit = 100n * ADA;
  const reward = 1_000n * ADA;

  // Funds: the devnet faucet, or the operator's own ADA on a public network.
  // The sponsor needs four rewards and the fees; a depositor needs two
  // deposits (the leaver comes back once) and fees. Each also gets a small
  // ADA-only UTxO for collateral.
  const balance = async (address: string) =>
    (await provider.fetchAddressUTxOs(address)).reduce(
      (sum, utxo) =>
        sum + BigInt(utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0),
      0n,
    );
  for (const who of [sponsor, stayer, leaver]) {
    const needs = who === sponsor ? 4n * reward + 100n * ADA : 2n * deposit + 30n * ADA;
    if (await topupOnDevnet(provider, who.address, "10")) {
      await topupOnDevnet(provider, who.address, "10000");
    } else if ((await balance(who.address)) < needs) {
      const built = await new TxBuilder({ network, provider }).build(
        [
          output({ address: who.address, value: { lovelace: 10n * ADA } }),
          output({ address: who.address, value: { lovelace: needs } }),
        ],
        { payer: operator.wallet },
      );
      await built.sign();
      await built.submit();
      await waitForTx(provider, built.txHash, who.address);
      console.log(`funded ${who.address.slice(0, 24)}…: ${built.txHash}`);
    }
  }

  // The Settings instance: the saved one if it is on chain, else a new one. A
  // saved one that is missing means a reset devnet; anywhere else it is an error.
  const file = deploymentFile(env);
  let deployment = loadDeployment(file);
  if (
    deployment !== null &&
    (await findSettingsUtxo(provider, settingsRefFor(deployment, env.networkId))) === undefined
  ) {
    if (env.provider.kind !== "yaci") {
      throw new Error(`${file} names a Settings instance that is not on chain.`);
    }
    deployment = null;
  }
  if (deployment === null) {
    await settingsInit(0);
    deployment = loadDeployment(file)!;
  }
  const settings = new ProtocolSettings({ provider, wallet: operator.wallet, network, deployment });
  const ballastInput = {
    provider,
    network,
    settings: settings.ref,
    treasury: operatorAddress(deployment, env.networkId),
  };
  const ballast = new Ballast(ballastInput);
  console.log(`Ballast script hash: ${ballast.hash}`);
  console.log(`Position address:    ${ballast.address}`);

  // Each refused action is also put on chain as a failed transaction, paid for
  // by a wallet made for this run and funded by the operator. A wallet is not
  // used twice: what a failed transaction leaves it is its collateral change,
  // which a devnet indexer lists under the transaction with no address or
  // amount, so the next build from that wallet cannot read it.
  const payers = await Promise.all(
    Array.from({ length: REFUSED_ACTIONS }, async (): Promise<Actor> => {
      const wallet = new MeshWallet({
        networkId: env.networkId,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
      });
      await wallet.init();
      return { wallet, address: await wallet.getChangeAddress() };
    }),
  );
  const funding = await fundPayers(ballast, operator, payers);
  await funding.sign();
  await funding.submit();
  await waitForTx(provider, funding.txHash, payers[0]!.address);
  console.log(`funded the payers of the recorded refusals: ${funding.txHash}`);

  const report = await playCampaign({
    provider,
    ballast,
    sponsor,
    stayer,
    leaver,
    deposit,
    reward,
    durationMs: durationSeconds * 1000,
    graceMs: graceSeconds * 1000,
    // Public networks make a block about every 20 s: leave time for the locks
    // to land before the campaign starts.
    leadMs: env.provider.kind === "yaci" ? 5_000 : 60_000,
    record: { ballast: new Ballast({ ...ballastInput, evaluator: unevaluated }), payers },
    log: (line) => console.log(line),
  });
  printReport(report);

  const saved = `replay.${file.slice("settings.".length)}`;
  writeFileSync(
    saved,
    `${JSON.stringify(report, (_key, value) => (typeof value === "bigint" ? value.toString() : value), 2)}\n`,
  );
  console.log(`Saved to ${saved}.`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case undefined:
    case "status":
      await printStatus();
      break;
    case "settings-init": {
      const delay = Number(args[0] ?? "0");
      if (!Number.isSafeInteger(delay) || delay < 0) {
        throw new Error("usage: settings-init [applyDelayMs]");
      }
      await settingsInit(delay);
      break;
    }
    case "pause":
      await setPaused(true);
      break;
    case "unpause":
      await setPaused(false);
      break;
    case "replay": {
      const [duration, grace] = [Number(args[0] ?? "120"), Number(args[1] ?? "60")];
      if (!(duration >= 20 && duration % 2 === 0 && grace >= 10)) {
        throw new Error("usage: replay [seconds, even, at least 20] [graceSeconds, at least 10]");
      }
      await replay(duration, grace);
      break;
    }
    default:
      throw new Error(
        `Unknown command "${command}". Use: status | settings-init | pause | unpause | replay`,
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  // The node's reason for a refusal (BadInputsUTxO, …) is only in the cause chain.
  for (let c = err?.cause; c; c = c?.cause)
    console.error("cause:", c instanceof Error ? c.message : typeof c === "string" ? c : JSON.stringify(c));
  process.exit(1);
});
