# Project memory

Working state for this repository. No secret values are stored here or anywhere in the repository.

## Event

Cardano DevX Hackathon (alwaystrue, sponsored by Input Output). Rules are quoted in [RULES.md](RULES.md).

| What | UTC | IST |
|---|---|---|
| Hacking opens | Thu 10 Dec 2026 12:00 | Thu 10 Dec 17:30 |
| Kickoff form closes | Thu 10 Dec 23:59 | Fri 11 Dec 05:29 |
| Final submission | Sun 13 Dec 18:00 | Sun 13 Dec 23:30 |
| Pitch deck | Tue 15 Dec 18:00 | Tue 15 Dec 23:30 |

## Decisions

- 10 Dec: stack is Aiken, MeshJS and Yaci DevKit, the combination `cardano-init --contracts-library` generates.
- 10 Dec: builds and tests run on one AWS instance, not on the laptop. The laptop edits files and runs git.
- 10 Dec: preprod and the local devnet only. No mainnet, no real funds.
- 10 Dec: the hosted frontend, if any, goes on a free host, never on the build instance.
- 10 Dec: the repository keeps a neutral name (`keel`); the product name lives in the README.
- 10 Dec: the pitch PDF goes into the final commit, so the entry stands without the Business Phase.
- 10 Dec: the product is **Ballast**: an incentive campaign whose rewards vest only while the depositor's position stays open. Rewards sit in the library's linear vesting lock with our validator as the script beneficiary.
- 10 Dec: scope cut from day one. One validator (position, position token, still-there check); the sponsor's key creates the locks (no pool handler); each lock is tied to its position by a bundle entry with total 0; leaving is claim, then withdraw; recovery time is the campaign end plus a stated grace period.
- 10 Dec: fee model for the pitch is 0.5% when a campaign is funded plus 10% of the reward ADA that comes back to the sponsor.
- 10 Dec: if the still-there check is not green on the devnet by Fri 11 Dec 22:00 IST, the claim condition becomes signatures on the same lock (fallback named Signoff).
- 10 Dec: one script hash serves four purposes (mint, spend, withdraw, publish). The reward lock is the library's linear vesting UTxO, unmodified: beneficiary is the Ballast script, locker is the sponsor's key, and a bundle entry with total 0 under the Ballast policy names the position. (Changed later the same day: Ballast is also the locker; see the return-fee line below.)
- 10 Dec: a position's deposit is whatever the position UTxO holds beside its token: ADA, or other assets such as a pool's LP tokens. The validator does not value it. The replay deposits ADA.
- 10 Dec: unclaimed rewards at recovery follow the library's rule. After `end + grace` the sponsor's Cancel takes whatever the lock holds, vested or not; until the sponsor recovers, a claim still works.
- 10 Dec: the Settings `pause_protocol` flag stops new deposits only. Withdrawals and claims never read it.
- 10 Dec: fees are outputs the builders add (0.5% of the reward tied to positions in `fund`, 10% of the recovered ADA in `recover`), paid to the operator's address, which is the key that owns the Settings instance. The validator does not enforce them; the README and spec say so. (Changed later the same day for the return fee; see the next line.)
- 10 Dec: the return fee is enforced on chain. A reward lock names Ballast as beneficiary and as locker, and names its sponsor in a second bundle entry with total 0 (a 28-byte key hash; a position name is 32 bytes). The script reads the redeemer each lock is spent with: `Claim` gets the still-there check, `Cancel` needs the sponsor's signature and a tenth of the cancelled ADA paid to the treasury key, which is a script parameter. A lock naming Ballast in one role only is refused, so a lock built to skip the fee never pays out. The funding fee stays a builder output: no script runs when a lock is created. This replaces the two lines above about the locker and about fees not being enforced.
- 10 Dec: an independent review found one incentive issue and no theft or freeze: the operator earns 10% of a reward that returns against 0.5% of one that is paid, and a depositor who leaves at once ties up that lock until the recovery time. The fee model is unchanged; the spec states the issue and the bound (fund in periods).
- 10 Dec: a second independent review, of the return-fee rule, found no theft or freeze. Two changes came out of it: the fee counts only at the treasury key's bare address (a stake part would give away the staking rights of the fee), and the spec says the fee is the price of a `Cancel`, since a sponsor that owns the position a lock names is paid by claim like any depositor.
- 10 Dec: each recorded refusal is paid by a wallet made for that run (20 ADA each from the operator, not recovered). A wallet that paid for a failed transaction holds its collateral change, which the devnet indexer serves without address or amount, so a reused payer cannot build.
- 10 Dec: `topupOnDevnet` gives the devnet faucet 20 s and five tries; the faucet sometimes refuses or never answers when two callers use it.
- 10 Dec: reward locks hold at least 2.5 ADA (the library's 1.5 ADA default is under the ledger's minimum for a lock with two naming entries).
- 10 Dec: `just replay` uses four accounts of one mnemonic: operator (0), sponsor (1), stayer (2), leaver (3). The leaver claims the Ballast lock at half time, withdraws, and claims the plain lock after the end.
- 10 Dec: the Settings deployment is saved per network (`off-chain/settings.<network>.json`); the devnet's file is git-ignored, the preprod one is committed.
- 10 Dec: the off-chain side accepts `DEMETER_API_KEY` or `BLOCKFROST_PROJECT_ID`.
- 10 Dec: the preprod provider is Demeter (operated by TxPipe; its free tier serves a Blockfrost-compatible API, Ogmios and Kupo on preprod at 5 requests a second, no card needed). The frontend also accepts a Blockfrost key.

## Resource inventory

| Provider | Resource | Balance or cost | Expires | Decision |
|---|---|---|---|---|
| AWS (ap-south-1) | one EC2 `t3a.xlarge`, 40 GB gp3, tagged `project=devex` | on-demand, paid from existing credits; stopped when no job runs | terminated after the pitch deadline, 15 Dec | builds and tests only |
| AWS Budgets | budget `devex-alerts` | emails at $25 and at $50 of actual spend; notifies only | 1 Jan 2027 | keep until teardown |
| AWS | key pair `devex`, security group `devex-ssh` (SSH from one address) | free | deleted at teardown | access to the instance |
| GitHub | this public repository | free | none | judged repository |
| Demeter | preprod Blockfrost-compatible endpoint (`DEMETER_API_KEY`) | free tier, 5 requests a second | account not created yet; free tier needs enrolment to run past 30 days | chosen preprod provider |
| Blockfrost | preprod project (`BLOCKFROST_PROJECT_ID`) | free plan | not set up yet | second provider for the frontend |
| Cardano preprod | deploy wallet (throwaway seed in `~/keys/preprod.env` on the build instance, mode 600; account 0 is the operator), test ADA from the faucet | not funded yet; test ADA only | none | deploys and demo transactions |
| Local devnet | throwaway seed in `off-chain/.env.local` on the build instance | faucet ADA, no value | gone when the devnet resets | tests and `just replay` |

Keys live in environment files outside the repository (`off-chain/.env.local` on the build instance, which git ignores).

## Status

10 Dec, 23:40 IST: the validator enforces the return fee (see Decisions), counted only at the treasury key's bare address. Ten refused actions are recorded on chain per campaign, each paid by a wallet made for the run. Two independent reviews are done and their findings fixed or stated in the spec. 67 Aiken checks, 32 off-chain tests (19 on the devnet), a 30-mutant check of the unit tests, a lockfile and a dependency audit. A first pitch PDF is in `pitch/`, built on the devnet run. Not built yet: preprod deployment, frontend (in progress, untracked in `frontend/`). Build instance: running.

Next: preprod deployment once a provider key and faucet ADA are in place; the frontend (`frontend/`, Vite and React, provider key kept behind a local proxy) and the root `just frontend` target; the pitch rebuilt on the preprod run.

Risks: a two-minute campaign on preprod depends on block times of about 20 s (the leaver's claim and withdrawal must both land before the end, and the recorded refusals of each phase before the UTxOs they name are spent); the contracts library is an unaudited preview, and its script-locker path is exercised here before its own end-to-end tests cover it; the funding fee is not enforced on-chain.
