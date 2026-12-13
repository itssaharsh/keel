# Project memory

Working state for this repository. No secret values are stored here or anywhere in the repository.

## Event

Cardano DevX Hackathon (alwaystrue, sponsored by Input Output). Rules are quoted in [RULES.md](RULES.md).

| What | UTC | IST |
|---|---|---|
| Hacking opens | Thu 10 Dec 2026 12:00 | Thu 10 Dec 17:30 |
| Kickoff form closes | Thu 10 Dec 23:59 | Fri 11 Dec 05:29 |
| His code stop (was 15:00 IST) | Sun 13 Dec 15:30 | Sun 13 Dec 21:00 |
| Tag `freeze-2026-12-13` pushed | Sun 13 Dec 16:30 | Sun 13 Dec 22:00 |
| Code freeze: after it only `pitch/` changes, each commit checked with `git show --stat` | Sun 13 Dec 18:00 | Sun 13 Dec 23:30 |
| Judges pre-evaluate | Mon 14 Dec | Mon 14 Dec |
| Last pitch PDF upload that counts (rule 10; the only change after the freeze) | Tue 15 Dec 18:00 | Tue 15 Dec 23:30 |
| Final form closes (he fills it on 14 Dec, with the freeze commit) | Tue 15 Dec 23:59 | Wed 16 Dec 05:29 |
| Live round, a shortlist of 10 to 30 teams: 10 min on value and business, 10 min Q&A | Tue 15 Dec | Tue 15 Dec |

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
- 11 Dec: the provider key is kept on the laptop at `~/.config/devex/keys.env` (outside the repository) and copied to the build instance only for a run. Preprod account addresses (throwaway mnemonic, `~/keys/preprod.env` on the instance): operator (0) `addr_test1qrt03lgr67malrdln4xvay6c2q7ya7wafqpqyyxhn7g9r0lzj0u3h7ugalrdgvq8x6mderx5ugk0nzc87g73xlzq6v9qn08ksc`; accounts 1 to 3 are funded by the operator during `just replay`.
- 11 Dec: the mnemonic file is not quoted, so sourcing it in a shell runs words as commands: read it with a parser, never `. ~/keys/preprod.env`.
- 11 Dec: the Demeter path is verified: `loadEnv` with only `DEMETER_API_KEY` set builds `https://<key>.cardano-preprod.blockfrost-m1.demeter.run/api/v0`, and `createProvider` read the operator's UTxOs and the protocol parameters through it. The dashboard shows the endpoint as `cardano-preprod.blockfrost-m1.dmtr.host`; that host takes the key in the hostname or in a `project_id` or `dmtr-api-key` header, and refuses requests without it (401). Both keys are in `~/.config/devex/keys.env`.
- 10 Dec: the preprod provider is Demeter (operated by TxPipe; its free tier serves a Blockfrost-compatible API, Ogmios and Kupo on preprod at 5 requests a second, no card needed). The frontend also accepts a Blockfrost key.

## Resource inventory

| Provider | Resource | Balance or cost | Expires | Decision |
|---|---|---|---|---|
| AWS (ap-south-1) | one EC2 `t3a.xlarge`, 40 GB gp3, tagged `project=devex` | on-demand, paid from existing credits; stopped when no job runs | terminated at teardown, after submission | builds and tests only |
| AWS Budgets | budget `devex-alerts` | emails at $25 and at $50 of actual spend; notifies only | 1 Jan 2027 | keep until teardown |
| AWS | key pair `devex`, security group `devex-ssh` (`sg-0aecfdeee92cb3221`) | free | deleted at teardown | access to the instance |
| AWS | its one inbound rule: TCP 22 from the builder laptop's current address as a /32, nothing else (never 0.0.0.0/0). Added 13 Dec 02:50 IST at his yes; the rule for the laptop's old address was removed then. The address is kept out of this public file. | free | removed at teardown, after submission | SSH for the box steps |
| GitHub | this public repository | free | none | judged repository |
| Demeter | preprod Blockfrost-compatible endpoint (`DEMETER_API_KEY`) | free tier, 5 requests a second | account not created yet; free tier needs enrolment to run past 30 days | chosen preprod provider |
| Blockfrost | preprod project (`BLOCKFROST_PROJECT_ID`) | free plan | not set up yet | second provider for the frontend |
| Cardano preprod | deploy wallet (throwaway seed in `~/keys/preprod.env` on the build instance, mode 600; account 0 is the operator), test ADA from the faucet | not funded yet; test ADA only | none | deploys and demo transactions |
| Local devnet | throwaway seed in `off-chain/.env.local` on the build instance | faucet ADA, no value | gone when the devnet resets | tests and `just replay` |

Keys live in environment files outside the repository (`off-chain/.env.local` on the build instance, which git ignores).

## Status

11 Dec, 04:10 IST: master `06c187f`, unchanged since 01:15 (67 Aiken checks, 32 off-chain tests with 19 on the devnet, 11 page tests; 30 of 30 mutants). Preprod is blocked on two inputs from the team member: the provider key in `~/.config/devex/keys.env` and faucet ADA at the operator address above. Build instance: stopped (started 03:58 to 04:05 IST only to read the addresses).

11 Dec, 16:10 IST: key in place (Blockfrost, preprod; also in the ignored `frontend/.env`); operator funded (10,000 tADA, faucet tx `021ab152…c576`); his Eternl wallet funded (account 0, `addr_test1qqs9m8d0…gvs6l`, faucet tx `cd41d8da…2068`). The build instance cannot start: another instance holds the account's 16-vCPU limit; he will say when it is free. The laptop now has `just` 1.59.0 and Aiken v1.1.24 in the home folder: on-chain build and 67 checks, off-chain 13 unit tests (19 devnet skipped), page 11 tests and build all pass there (lowest free memory 1.07 GB, during the page build); the devnet suite stays on the instance. With nothing behind it the page's first screen is empty ("No recorded run in this build"): the committed `replay.preprod.json` fixes it, so the Vercel copy waits for the preprod replay.

11 Dec, 23:40 IST: preprod done and pushed (`33b5f23`, `4069f36`, `f52615b`): campaign replayed on preprod, README first screen and pitch on it; hosted page at https://ballast-pi-eight.vercel.app runs the wallet steps through a Vercel function that holds the Blockfrost key server-side (`frontend/vercel/`); frozen baseline recorded (67 + 32); panel round 1: shortlist 4/6, fixes = hosted wallet tab (done), fees (below), README uniqueness claim (done).

12 Dec, 01:10 IST: claim fee enforced on chain (his yes, 11 Dec): 0.5% of the ADA a claim takes out of Ballast locks, checked with the return fee as one total (`paid*2000 >= returned*200 + claimed*10`); the unenforced funding fee is gone. Spec B10 and a threat entry; 79 Aiken checks; 32 off-chain green on the box (19 devnet); 39 mutants; a third fresh-context review found no way to take or freeze funds (its test-isolation findings fixed). Redeployed: Ballast `9c1b285f…84e4`, stake registration `a4351890…0b53`; `just replay 600 180` green (leaver out at 370 s; 450 back after the 50 return fee; 7.5 ADA claim fees; 23% less per ADA-day). README, pitch (business pages: sponsor never behind a plain lock), page and run sheet updated; page redeployed. He re-records the frozen baseline (79 + 32).

12 Dec, 02:20 IST: panel round 2 on `29f18ce` (`panel/devex/round2/merge.txt`): shortlist 5/6, finalist 4/6, first 0/6; business 5.8 still lowest. Shared reason: the baseline is a plain lock, not a farm or manual payout. Fixed in `1f96c42`: README farm line (first screen still 254 words), claimed-by rows, ADA-only fees stated, no-JS page summary, pitch cover/closing 450 kept, page 4 alternatives. LATER: campaign budget in Open (7 h, redeploy), sponsor panel (6.5 h), token-fee check (redeploy), LICENSE (his call).

12 Dec, 03:40 IST: page restyled and redeployed (`c37e8e4`, his ask: "fix the ui", then "more dynamic and wow, more moving parts"). The first screen is one animated scene: sponsor, a plain lock and Ballast as glass padlocks, the depositor who left; each recorded transaction sends a burst of dots along its wire; at 370 s the Ballast mark turns across its wire like a valve; "Try to claim after leaving" bounces a claim off it. Wallet figures are the claims, linked to their transactions. Light mint look; Bricolage Grotesque, Geist, Geist Mono. Live steps unchanged; 11 page tests green; foldcheck PASS at 1440 and 390; live page checked (no console errors, footer hash `9c1b285f`, `/chain` 200). Design notes in design-ballast/UI-SPEC.md. Build instance stopped again 12 Dec 03:40 IST (idle); start it before his frozen re-record and put the new IP in `.prod-build/remote.sh`.

13 Dec, 02:30 IST: work after the freeze at his direction ("the ui still looks bad, fix it a bit; see why each judge wouldn't make it first and fix those things"; P5, logged in HACKATHON_MEMORY E). Page (`15a4bc0`, redeployed, foldcheck PASS at 1440 and 390, no console errors, key in 0 shipped files): the lede says what Ballast is, for whom and what happens to a leaver; the result card reads "Came back to the sponsor"; tinted scene and your-run panels; locks with a keyhole and a floor shadow; darker captions and upcoming steps; each refusal numbered and stamped as it scrolls in. Docs (`caabfaa`): README first screen sets Ballast against a farm and a snapshot payout (still 266 words); measured cost to run (a Ballast lock is 292 bytes in `dddf4de9…c58a`, about 55 to a transaction, about 0.016 ADA a lock; a claim about 0.52 ADA); reservation at deposit named the next build in README, spec and pitch (pitch roadmap now puts it before the audit; pages 4, 10 and 12 changed, re-rendered locally with `design-ballast/pitch/render.py`, self-check clean, 12 pages). Pilot message drafted for him in `panel/devex/pilot-message.md` (not sent). The build instance was started, but SSH timed out: the security group allows port 22 only from the laptop's old IP, and the laptop's IP has changed. Adding a rule was refused by the permission check, so the instance was stopped again at 02:00 IST. The hosted-page wallet run, the fresh-clone build and test, and his re-record all wait on that.

13 Dec, 03:15 IST: his decisions of 02:45 IST applied. SSH: the security group's one rule now admits only the laptop's current /32; the old rule is removed (inventory above). Fresh clone of `72b9f53` on the box: `CARDANO_INIT_REQUIRE_DEVNET=1 just build && just test` exit 0 in 6 min (79 Aiken checks; off-chain 32 of 32 on the devnet, 19 of them devnet tests; page 11 of 11). Frozen baseline NOT re-recorded: the baseline is `06c187f` (all five recorded hashes match it), and only `29f18ce` changed frozen files since. Aiken 67 to 79 (12 added, none removed, no `fail` marker changed); off-chain 32 to 32 cases, but 4 assertions on the removed funding fee were replaced by 6 on the claim fee (`contract.test.ts` 3 to 4, `contract.integration.test.ts` 1 to 2); `ballast.ak` outside its tests: two comments. Not "tests added only", so it waits for his call; the proof is kept outside the repository. Mutation check on the same clone: 39 of 39 mutants caught (all 9 claim-fee mutants among them). Box stopped 13 Dec 03:10 IST. `dd0bf17`: LICENSE (Apache-2.0, the license of cardano-init, the contracts-library and its Aiken package) and a README line; README and pitch page 12 say the audit follows the reservation, so it reviews the final design (pitch re-rendered, self-check clean). Submission rules 1 to 10 in RULES.md checked against `dd0bf17`: all met (repository created 10 Dec 13:59 UTC and public; first commit the cardano-init scaffold; `just build` and `just test` with the devnet tests; preprod scripts in the README; `just frontend` with `.env.example` and a Blockfrost key; pitch PDF). At the freeze only the delta needs a recheck. The pilot message stays unsent until he reviews it.


13 Dec, 15:10 IST: baseline re-recorded 13 Dec: claim fee 29f18ce. 12 Aiken tests added. 4 funding-fee assertions removed with the funding-fee code and replaced by 6 claim-fee assertions (0.5%, nothing on a plain lock, 1 ADA minimum, a claim at half time). One must-fail test made stricter. Mutants 39/39 caught. Proof: panel/devex/baseline-diff-2026-12-13.txt
Recorded 2026-12-13T09:38:51Z: 111 passing (79 Aiken + 32 off-chain, `just test` on the box with the devnet tests); `frozen.py check` OK. Box stopped. Fee wording checked in the README, the page (source and live bundle) and the pitch: claim fee and return fee only, no funding fee left; nothing to fix.

Next: his Eternl "Your transactions" hashes by 20:00 IST, each linked to a preprod explorer on the README's first screen; if none by 20:00, the devnet run on the first screen, labelled devnet. README and page final pass and the RULES.md line-by-line check; tag `freeze-2026-12-13` pushed by 22:00 IST, its hash and UTC time recorded here. After 23:30 IST only `pitch/` changes, each commit checked with `git show --stat`. Then the PDF and the talk.

Risks: the contracts library is an unaudited preview; operator tADA is down to about 900 (one more replay needs a faucet top-up); if the laptop's address changes again, the box steps need a new rule (his yes); the box's own IP changes on each start.
