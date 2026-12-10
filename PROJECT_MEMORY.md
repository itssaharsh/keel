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
- 10 Dec: the preprod provider is Demeter (operated by TxPipe; its free tier serves a Blockfrost-compatible API, Ogmios and Kupo on preprod at 5 requests a second, no card needed). The frontend also accepts a Blockfrost key.

## Resource inventory

| Provider | Resource | Balance or cost | Expires | Decision |
|---|---|---|---|---|
| AWS (ap-south-1) | one EC2 `t3a.xlarge`, 40 GB gp3, tagged `project=devex` | on-demand, paid from existing credits; stopped when no job runs | terminated after the pitch deadline, 15 Dec | builds and tests only |
| AWS Budgets | budget `devex-alerts` | emails at $25 and at $50 of actual spend; notifies only | 1 Jan 2027 | keep until teardown |
| AWS | key pair `devex`, security group `devex-ssh` (SSH from one address) | free | deleted at teardown | access to the instance |
| GitHub | this public repository | free | none | judged repository |
| Demeter | preprod Blockfrost-compatible endpoint (`DEMETER_API_KEY`) | free tier, 5 requests a second | account not created yet; free tier needs enrolment to run past 30 days | chosen preprod provider |
| Blockfrost | preprod project (`BLOCKFROST_PREPROD_KEY`) | free plan | not set up yet | second provider for the frontend |
| Cardano preprod | deploy wallet, test ADA from the faucet | test ADA only | none | deploys and demo transactions |

Keys live in environment files outside the repository (`off-chain/.env.local` on the build instance, which git ignores).

## Status

10 Dec, 20:45 IST: product chosen (Ballast). Repository public since 13:59 UTC; first commit is the untouched `cardano-init` 0.6.1 project (`e6be441`), which passed `CARDANO_INIT_REQUIRE_DEVNET=1 just test` on the build instance (10 of 10 tests). No product code yet. Build instance: running.

Next: the position validator and the devnet test "claim refused after withdraw" (gate Fri 11 Dec 11:00 IST).

Risks: the devnet's first start downloads a 200 MB node binary and can time out (see TOOLS-FEEDBACK.md); the contracts library is an unaudited preview; the scaffold's root `.env` selects `preview` and must select `preprod` before deployment.
