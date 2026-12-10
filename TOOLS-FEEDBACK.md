# Tools feedback

Friction met while building with cardano-init and contracts-library, each with steps to reproduce. Environment for every item unless stated: a fresh AWS EC2 `t3a.xlarge`, Ubuntu 24.04, Node 22.24.0 from NodeSource, `cardano-init` 0.6.1, Aiken 1.1.24, `@bloxbean/yaci-devkit` 0.12.

## 1. The first `just test` fails when the devnet has to download its node

**What happened.** On a machine that has never run Yaci DevKit, the first `just test` fails in the devnet step. The on-chain and off-chain tests pass first.

```
Waiting for the devnet node, indexer and faucet (up to 150s) ...
timed out waiting for the devnet node and indexer
Devnet did not become ready
```

**Cause.** `yaci-devkit up` downloads cardano-node (about 207 MB) and its other components inside the 150 second readiness wait. Here the download was reset once, and the wait ran out. `devnet/.yaci-devnet.log` shows it, under about fifty stack traces:

```
Downloading cardano-node: FAILED: Connection reset
cardno-node binary is not found in /home/ubuntu/.yaci-cli/cardano-node/bin
Cluster not found : default
```

**Reproduce.**

```sh
npm install -g @bloxbean/yaci-devkit@0.12
npx cardano-init@0.6.1 --name probe --on-chain aiken --off-chain meshjs --devnet yaci --contracts-library
cd probe && CARDANO_INIT_REQUIRE_DEVNET=1 just test     # on a slow or flaky link
```

**Workaround.** Run `yaci-devkit download` once before the first `just test`. The second run then passed (10 of 10 tests).

**Suggestion.** Have `devnet-test.sh` fetch the components before it starts the readiness clock, or print the download failure from the log in place of the timeout message. `cardano-init doctor` could also check for `~/.yaci-cli/cardano-node/bin/cardano-node`.

## 2. The devnet integration test of the untouched scaffold takes over six minutes

**What happened.** With the devnet up, the one generated integration test took 375 seconds, and `just test` took 7 minutes 22 seconds in total.

```
✓ src/contract.integration.test.ts (1 test) 374947ms
  ✓ GiftCard + Settings on a Yaci devnet > redeems only while the protocol is not paused 374945ms
```

**Reproduce.** `CARDANO_INIT_REQUIRE_DEVNET=1 just test` on the scaffold from item 1, after the components are downloaded.

**Why it matters.** `just test` is the command a contributor runs most. At seven minutes a run, a day of work allows few runs, and every further devnet test a project adds makes it longer.

## 3. The Aiken install command that `cardano-init doctor` prints fails on Ubuntu 24.04

**What happened.** The suggested command fails with a permissions error.

```sh
sudo npm install -g @aiken-lang/aikup && aikup install v1.1.24
# npm error code EACCES
# npm error syscall rmdir
# npm error path /usr/lib/node_modules/@aiken-lang/aikup/node_modules/.bin
```

**Workaround.** Remove the npm package and use Aiken's own installer:

```sh
sudo npm uninstall -g @aiken-lang/aikup
curl --proto '=https' --tlsv1.2 -LsSf https://install.aiken-lang.org | sh
aikup install v1.1.24
```

**Suggestion.** Print the `install.aiken-lang.org` installer as the recommended command on Linux.

## 4. The scaffold pins two different versions of contracts-library

**What happened.** A project generated with `--contracts-library` pins the Aiken library at `v0.1.0` and the MeshJS package at `0.2.0`, while the comment generated beside the pin says to move them together.

```toml
# on-chain/aiken.toml
# Bump together with @contracts-library/meshjs in ../off-chain/package.json:
# the off-chain package ships the Settings validator this code reads.
[[dependencies]]
name = "input-output-hk/contracts-library-aiken"
version = "v0.1.0"
```

```json
"@contracts-library/meshjs": "0.2.0"
```

`input-output-hk/contracts-library-aiken` has a `v0.2.0` tag.

**Reproduce.** Generate a project as in item 1, then `grep -n version on-chain/aiken.toml` and `grep -n contracts-library off-chain/package.json`.

**Suggestion.** Generate both pins from one version constant in the template.

## 5. The generated root `.env` selects the preview network

**What happened.** The generated root `.env` contains `CARDANO_NETWORK=preview`, and `cardano-init --help` lists no option to choose the network. A project that has to deploy to preprod changes it by hand.

**Reproduce.** Generate a project as in item 1, then `grep CARDANO_NETWORK .env` and `npx cardano-init@0.6.1 --help`.

**Suggestion.** A `--network` option on the one-shot command.

## 6. A second devnet test file makes `just test` fail at the faucet

**What happened.** With the scaffold's `contract.integration.test.ts` and one more integration test file, `just test` failed in the scaffold's own test:

```
× GiftCard + Settings on a Yaci devnet > redeems only while the protocol is not paused 213ms
  → {"data":{"address":"addr_test1…","adaAmount":10,"status":false,"message":"Topup failed"}
```

and the devnet log shows the faucet's transaction refused: `All inputs are spent. Transaction has probably already been included`.

**Cause.** Vitest runs test files in parallel workers. Both files fund fresh wallets from the Yaci faucet at the same moment, and the faucet builds two transactions from the same UTxO.

**Reproduce.** Copy `off-chain/src/contract.integration.test.ts` to a second `*.integration.test.ts` file in the untouched scaffold and run `CARDANO_INIT_REQUIRE_DEVNET=1 just test`.

**What we did.** `vitest run --no-file-parallelism` in `off-chain/package.json`. The template could ship that flag, or say in the test's header that the faucet serves one caller at a time.

## 7. The devnet indexer reports every stake credential as registered

**What happened.** A script used through withdraw-0 must have its stake credential registered once. To make that step repeatable we asked the provider whether it already is. On the devnet, `YaciProvider.fetchAccountInfo` answers `{"active": true}` for any reward address, including one made from a script hash of 28 zero bytes that was never registered. Yaci Store's `/accounts/{stake}` returns the same body for both.

**Reproduce.** On a running devnet:

```sh
curl http://localhost:8080/api/v1/accounts/stake_test17qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqy9fs5p
# {"stake_address":"stake_test17qqq…","controlled_amount":0,"withdrawable_amount":0,"pool_id":null}
```

**What we did.** We submit the registration and treat the node's `StakeKeyRegisteredDELEG` as "already done" (`Ballast.alreadyRegistered`). The node's reason is only in `error.cause` (see item 9).

## 8. `registerWithdrawalScript` is exported from the smart wallet module only

**What happened.** A vesting lock with a script beneficiary cannot be claimed until that script's stake credential is registered. The vesting docs and `claimParts` do not mention it. The helper that does it, `registerWithdrawalScript` in `withdraw_zero.ts`, reaches the package root only through `smart_wallet/index.ts`; the library's own vesting e2e test uses a different, unexported helper (`registerStakeCredential` in `e2e/src/devnet.ts`, the legacy certificate).

**Suggestion.** Export `withdraw_zero.ts` from the root on its own, and link it from `claimParts`' `authorizer` documentation: "the authorizer's stake credential must be registered first".

## 9. A transaction the node refuses says why only in `error.cause`

**What happened.** `built.submit()` on a transaction the node rejects throws `TxPlanError` with code `REJECTED` and a fixed message ("the ledger refused the transaction, and no delivery of it by this object may have gone through…"). The node's reason (`BadInputsUTxO`, `StakeKeyRegisteredDELEG`, …) is inside `error.cause`, as JSON within a JSON string, three levels deep.

**Suggestion.** Put the first ledger error in the message.

## 10. Two `claimParts` in one transaction do not compose

**What happened.** Claiming two vesting locks in one transaction by concatenating two `claimParts(...)` fails before evaluation:

```
TxBuildError: validity: a transaction holds a single validity interval
```

Each call adds its own `validity({ from })`, even when both are the same. (A script beneficiary also needs `authorizer: { manual: true }` on the second call, or its withdrawal is added twice.)

**What we did.** Filtered the `validity` part out of the second call (`off-chain/src/campaign.ts`, the "two locks, one position" attempt). A `claimManyParts`, or leaving the validity part to the caller, would make batching possible; the on-chain validator already supports it.

## 11. One `settings.json` for every network

**What happened.** The scaffold saves the Settings deployment to `off-chain/settings.json` whatever the network. A devnet run overwrites the deployment of a public network, and a reset devnet leaves a file that points at nothing ("Settings UTxO not found").

**What we did.** One file per network (`settings.<network>.json`, the devnet's git-ignored), in `deploymentFile` of `off-chain/src/node.ts`.

## 12. The devnet indexer describes a failed transaction as a valid one

**What happened.** We put refused actions on chain as transactions marked as failing (README, "What it refuses"). The node takes them and keeps the collateral, but Yaci Store's `/txs/{hash}` says `"invalid": false` for them, and gives `"required_signers": null` although the transaction names one. The same body spells a field `netowrk_id`.

**Reproduce.** Run `just replay` on a devnet, take one of the "recorded as failed transaction" hashes it prints, and:

```sh
curl -s http://localhost:8080/api/v1/txs/<hash>
# … "total_output":0, "fees":728294, "total_collateral":728294, "required_signers":null, "netowrk_id":0, "invalid":false
```

**What we did.** On the devnet the test checks that the fee equals the total collateral and that the inputs the transaction names are still unspent. Blockfrost's `valid_contract` is the field we read on a public network.

**A second effect.** For such a transaction `/txs/{hash}/utxos` lists the outputs the transaction declared, which never came to exist, each with `"address": null, "amount": null`, and does not list the collateral change, which does exist (the address endpoint shows it, at the index after the declared outputs). A wallet that holds that change cannot build its next transaction: the builder reads the wallet's UTxOs again by transaction hash, `YaciProvider.fetchUTxOs` throws on the null amount, and the build ends with

```
fetching the outputs of 334f5a58…cd43 failed: {}
```

The `{}` is `parseHttpError` in `@meshsdk/provider` putting a plain `Error` through `JSON.stringify`, which drops its message. We met this on the second `just replay` on one devnet, and now pay each recorded refusal from a wallet made for that run.

## 13. A wallet accepted as `payer` is not accepted as a signer

**What happened.** `builder.build(parts, { payer })` takes a `TxWallet`. `built.sign({ signers })` takes a `Signer`, whose `signTx` is required, while `TxWallet`'s Mesh form has it optional. A function that receives a `TxWallet` and wants a second wallet to co-sign does not compile:

```
error TS2322: Type 'TxWallet | TxWallet[]' is not assignable to type 'Signer | readonly Signer[] | undefined'.
  … Type 'undefined' is not assignable to type '(tx: string, partialSign?: boolean, returnFullTx?: boolean) => Promise<string>'.
```

**What we did.** Typed our actors' wallets as `TxWallet & Signer` (`off-chain/src/campaign.ts`).

## 14. No supported way to build a transaction that a script refuses

**What happened.** To record a refusal on chain, or to test what a failed script costs, a transaction must be built although its scripts fail. The builder always evaluates, and throws `EVALUATION_FAILED`. The way round is a custom `IEvaluator` that returns fixed budgets, which has to parse the transaction to list its redeemers; `deserializeTx` is not re-exported from `@meshsdk/core`, so `@meshsdk/core-cst` becomes a direct dependency. The validity flag is then flipped in the bytes (`…f5f6` to `…f4f6`) before `builder.fromCbor`.

**Suggestion.** A build option that skips evaluation with stated budgets, and one that sets the validity flag, would turn about thirty lines (`unevaluated` and `tried` in `off-chain/src/campaign.ts`) into two.

## 15. A devnet faucet top-up that never answers

**What happened.** Once in about ten campaign runs, a call to `YaciProvider.addressTopup` did not return: five of six top-ups were logged by the devnet, the sixth request stayed open for over six minutes until we stopped the process. The devnet itself kept producing blocks.

**What we did.** Reran. We now fund the eight payer accounts in one transaction from a funded wallet, not from the faucet, which also avoids item 6.

## 16. `cancelParts` builds a cancel at exactly `recoveryTime`, which the vesting validator refuses

**What happened.** The off-chain guard in `@contracts-library/meshjs` (`vesting.ts`) is `if (validFrom < datum.recoveryTime) throw new Error("Cannot cancel before recoveryTime")`, so `validFrom === datum.recoveryTime` is accepted. On chain, `validate_cancel` asks for `is_entirely_after(validity_range, datum.recovery_time)`, and with an inclusive lower bound that is `recovery_time < low`: strictly after. `cancelParts({ vestingUtxo, datum, validFrom: datum.recoveryTime })` therefore builds a transaction that the library's own validator refuses. We met it in a devnet test that expected our script to refuse and found the vesting script refusing first.

**What we did.** Our builders pass the current chain time, which is past the recovery time by then (`Ballast.recover` in `off-chain/src/contract.ts`).

**Suggestion.** Make the guard `validFrom <= datum.recoveryTime`, or add one slot inside `cancelParts`.

The same guard also means a cancel before the recovery time cannot be built at all, so a test of the on-chain rule has to replace the validity part by hand (`cancelOf` in `off-chain/src/campaign.ts`); see item 14.

## 17. A cancel by a script locker has no end-to-end test in the library

**What happened.** `cancelParts` takes an `authorizer` for a locker that is a script, and the validator's `Cancel` asks that script for a withdrawal, the same way a claim asks a script beneficiary. The library's `offchain/meshjs/e2e/test/vesting.e2e.test.ts` (main branch, read 10 Dec 2026) covers a script beneficiary, approving and refusing, but every lock in it has `locker: { kind: "key" }`. Ballast is the locker of every reward lock, so that path ran here first. It worked on the devnet without a change to the library.

**Suggestion.** Two cases beside the existing ones: a cancel approved by a script locker, and one the script refuses.

## 18. The default 1.5 ADA floor of a vesting lock is under the ledger minimum for a lock with a larger datum

**What happened.** `lockParts` and `claimParts` floor the ADA of a lock at `minUtxoLovelace`, 1,500,000 by default. A Ballast reward lock carries two script credentials and three bundle entries in its datum, and the ledger wants 1,948,120 lovelace for it. A claim near the end of the schedule, when less than that is still unvested, could not be built:

```
TxBuildError: output: the output holds 1500000 lovelace, less than the 1948120 it needs
```

**What we did.** Pass `minUtxoLovelace: 2_500_000n` to both (`LOCK_MIN_LOVELACE` in `off-chain/src/contract.ts`), with a devnet test of a claim 20 seconds before the end.

**Suggestion.** Compute the floor from the datum and the protocol parameters instead of a constant, or say in the documentation of `minUtxoLovelace` that the default suits a key-to-key lock with one asset.

## 19. The scaffold has no lockfile, and its dependency tree has two high-severity advisories

**What happened.** `off-chain/` is installed with `npm install` and the scaffold commits no `package-lock.json`, so two clones made a week apart can get different transitive versions, and `npm audit` refuses to run (`ENOLOCK`). With a lockfile made from the scaffold's own `package.json` (`npm i --package-lock-only`), `npm audit --omit=dev` reports 7 advisories, 2 of them high: `@fastify/busboy <=3.2.1`, reached through `undici` ← `@connectrpc/connect-node` ← `@utxorpc/sdk` ← `@meshsdk/provider` ← `@meshsdk/core` ← `@contracts-library/meshjs`, with "No fix available".

**What we did.** Committed `off-chain/package-lock.json`, and said in the README which advisories remain and why this project does not reach them.

**Suggestion.** Have `cardano-init` commit the lockfile it tested with, and make the UTxO RPC provider an optional dependency of `@meshsdk/provider`.

## 20. No frontend role, and no seam for a page to reuse the off-chain builders

**What happened.** The event asks for "a frontend that runs against preprod with a single command documented in the README (e.g. "just frontend")". `cardano-init` 0.6.1 has no frontend role or template, and the interface contract it generates has two seams, `blueprint/plutus.json` and `.env`. A page that builds the same transactions as `off-chain/` needs a third thing: the builders themselves. The generated `AGENTS.md` says "Components talk to the contract, not to each other" and "Don't … make one component import another's source".

**What we did.** Added `frontend/` as a fourth component with the same `build`, `test`, `clean` and `dev` targets, and a root `just frontend`. It depends on the off-chain component as a package (`"keel-off-chain": "file:../off-chain"`), so it imports that component's build output, never its source. With `install-links=true` npm copies the package instead of linking it, which keeps one copy of `@meshsdk/core` in the bundle; the price is that `npm install` prints "up to date" and keeps the old copy after the off-chain build changes, so `frontend/Justfile` removes the stale copy first.

**Suggestion.** A frontend role (`--frontend vite-react`) that generates this wiring, a root `frontend` target, a `.env.example` with the provider key kept on the dev server, and a sentence in the generated `AGENTS.md` saying a frontend may consume the off-chain component's build as a package.
