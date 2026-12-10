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
