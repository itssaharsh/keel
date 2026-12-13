# Tasks

Times are IST (UTC+5:30).

## For the team member to do (not automated)

- [x] confirm you registered individually as a participant (Luma accepted, his word 11 Dec), on Luma and in the event Discord (kickoff session: "every member needs to be registered individually both in the Luma page and in Discord.")
- [x] (submitted, his word 11 Dec) fill in the kickoff form before Fri 11 Dec 05:29 IST: team name, every member's name and email, this repository's URL
- [x] (Blockfrost project, 11 Dec) create a free Demeter account (or a Blockfrost preprod project) and put the key in `~/.config/devex/keys.env` on the laptop (`DEMETER_API_KEY=` or `BLOCKFROST_PROJECT_ID=`)
- [x] (10,000 tADA, faucet tx 021ab152…c576, 11 Dec) fund the operator's preprod address (account 0, in PROJECT_MEMORY.md) from the Cardano testnet faucet: about 5,000 test ADA for each `just replay`
- [x] (Eternl, account 0, `addr_test1qqs9m8d0…gvs6l`, faucet tx cd41d8da…2068, 11 Dec) set a browser wallet to preprod and fund it from the faucet

## Checkpoints

- [x] **Fri 11 Dec 05:29** kickoff form submitted (team name, name and email, this repository's URL)
- [x] **Fri 11 Dec 11:00** gate: the devnet test "claim refused after withdraw" is green, driven through the library's `claimParts` with our script as the lock's beneficiary (green Thu 10 Dec 20:55; the Signoff fallback is not needed)
- [x] **Sat 12 Dec 04:30** validators complete and tested; deployed to preprod; addresses and policy IDs in the README (11 Dec; redeployed with the claim fee, see below)
- [ ] **Sat 12 Dec 13:00** findings and feature freeze (moved from 22:00 on 11 Dec, B8; after it, submission work only); README, threat model and replay command done; `just frontend` runs against preprod; pitch PDF drafted in `pitch/` (it must be in the final commit)
- [x] **Sun 13 Dec 15:00** fresh-clone `CARDANO_INIT_REQUIRE_DEVNET=1 just build && just test` green (13 Dec 02:54 IST, `72b9f53`, exit 0: 79 Aiken checks, 32 off-chain with 19 on the devnet, 11 page tests)
- [x] pitch PDF in the repository (`pitch/ballast.pdf`: who pays, how it earns and when it covers costs, why now)
- [ ] **Sun 13 Dec 20:00 IST** his Eternl "Your transactions" hashes, each linked to a preprod explorer on the README's first screen
- [ ] **Sun 13 Dec 21:00 IST** his code stop (moved from 15:00); rules in RULES.md checked line by line against the freeze commit
- [ ] **Sun 13 Dec 22:00 IST** tag `freeze-2026-12-13` pushed; its hash and UTC time in PROJECT_MEMORY.md
- [ ] **Sun 13 Dec 23:30 IST** code freeze: after it, commits only under `pitch/`, each checked with `git show --stat`
- [ ] **Mon 14 Dec** he fills the final form with the freeze commit (it closes Wed 16 Dec 05:29 IST); judges pre-evaluate
- [ ] **Tue 15 Dec** live round if shortlisted (10 to 30 teams): 10 min on value and business, 10 min Q&A
- [ ] **Tue 15 Dec 23:30 IST** last moment a changed pitch PDF counts (rule 10)

## Build order

- [x] Ballast validator (position token, position, still-there check, stake registration) with unit tests
- [x] transaction builders on the library's `lockParts`, `claimParts`, `cancelParts`; campaign runner; devnet tests of the refused actions and the amounts paid
- [x] `just replay`: one campaign on the devnet, plain lock against Ballast
- [x] protocol fees as outputs in `fund` and `recover`
- [x] the return fee enforced by the validator: Ballast is the lock's locker, and a recovery needs the sponsor's signature and a tenth to the treasury key
- [x] independent review of the validator, by an AI reviewer with a fresh context (no way to take or freeze funds found); its test gaps closed, and a mutation check added (`just -f on-chain/Justfile mutants`)
- [x] second review of the same kind, of the return-fee rule (no way to take or freeze funds found; the fee output must now be the treasury key's bare address; the spec says the fee is the price of a recovery)
- [x] preprod: Settings instance, stake registration, `just replay`; script address, policy id and transaction links in the README (11 Dec, `33b5f23`)
- [x] each refused action also recorded on chain as a failed transaction (devnet; the replay and its test)
- [x] refused actions recorded on preprod, with their links in the README
- [x] frontend: `just frontend`, plain lock and Ballast side by side, seven wallet steps, `.env.example` (run end to end on the devnet with a throwaway key)
- [ ] frontend run against preprod with a browser wallet extension
- [x] dependency audit (`npm audit --omit=dev`: two high findings, both inside MeshJS's own dependency chain, no fix available; stated in the README) and a lockfile for `off-chain/`
- [x] pitch PDF in `pitch/` (first version, on the devnet run)
- [x] pitch PDF rebuilt on the preprod run (11 Dec)

- [x] frozen baseline (B6): `frozen.py record` on the accepted Aiken and off-chain tests (67 + 32) from the preprod session's `just test`, then the Stop hook on (11 Dec 16:07 UTC)
- [x] claim fee (his yes, 11 Dec 23:30; redeployed and replayed on preprod 12 Dec 00:55, `9c1b285f…84e4`; only the frozen re-record by him is left): 0.5% of what a claim takes out of a Ballast lock, enforced in the validator with the return fee; funding fee removed. 79 Aiken checks, 32 off-chain green on the box, 39 mutants; spec B10; then he re-records the frozen baseline (79 + 32), preprod redeploy and `just replay 600 180`, README, page, pitch. Fallback: revert to `f52615b` if not green by Sat 10:30 IST
- [x] **Sat 12 Dec 04:30** judge panel round 1 on the packet updated with the preprod run (shortlist 4/6; fixes: hosted wallet tab, enforced claim fee, README uniqueness claim)
- [x] hosted page runs the wallet steps (Vercel, key server-side, `f52615b`)
- [ ] his Eternl run of the seven steps on the hosted page; he sends the hashes by 20:00 IST 13 Dec; they go on the README's first screen
- [x] page restyle, his ask (12 Dec 03:40 IST, `c37e8e4`, redeployed): animated money-flow first screen, light look, live steps unchanged
- [x] panel round 2 (12 Dec 02:00 IST): shortlist 5/6, finalist 4/6; fixes in `1f96c42`
- [x] after the freeze, his ask (13 Dec 02:30 IST, P5): page polish and plain-words lede (`15a4bc0`, redeployed); README against farms and snapshot payouts, measured cost to run, reservation at deposit as the next build in README, spec and pitch (`caabfaa`); pilot message drafted in `panel/devex/pilot-message.md`
- [x] SSH to the build instance: one rule, TCP 22 from the laptop's current /32 (his yes, 13 Dec 02:45 IST); the old rule removed
- [x] frozen baseline re-recorded 13 Dec 15:10 IST on his yes: 111 passing (79 + 32); `29f18ce` replaced 4 funding-fee assertions with 6 claim-fee ones (note in PROJECT_MEMORY.md)
- [x] fee wording: README, page and pitch say claim fee and return fee only; no funding fee left
- [x] LICENSE (Apache-2.0, as cardano-init and the contracts-library) and a README line; README and pitch say the audit follows the reservation, so it reviews the final design (`dd0bf17`)
- [x] pitch v1 in the repo (`09adc47`), every number recomputed by a model of another family; panel round 3; v2 (`c88e924`, no words added)
- [x] talk `pitch/runsheet.md` (no flags), questions `pitch/qa.md`, fallback clip `pitch/fallback.webm`
- [ ] **Mon 14 Dec** two timed spoken rehearsals (he speaks, Claude times); top up the operator wallet from the preprod faucet before the live replay
- [ ] hosted-page run of the seven steps, hashes into the README under "run from the hosted page": his Eternl run, or fund the throwaway key open in the Playwright tab (`addr_test1qznyucdgr6hf660c5flqnqne7qm8duavjahjzsyfu4dj366w22wdpr3gu46g9ygypfxk57e8gt297h3akcjqxquxm6cqnu6dv6`, needs 60 tADA) from the faucet

## Before every checkpoint

- [ ] fresh clone on the build instance: `CARDANO_INIT_REQUIRE_DEVNET=1 just build && just test`
- [ ] no secrets in the tree or the history; `.env.local` ignored
- [ ] PROJECT_MEMORY.md and this file updated

## Teardown (AWS)

- [ ] at submission: stop the `devex` instance
- [ ] after submission: remove the SSH rule, terminate the instance, delete its volume and any snapshots, delete key pair `devex` and security group `devex-ssh`
- [ ] delete budget `devex-alerts` once the last charge has posted
- [ ] nothing a judge opens may depend on the instance
