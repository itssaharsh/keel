# Tasks

Times are IST (UTC+5:30).

## For the team member to do (not automated)

- [ ] confirm you registered individually as a participant, on Luma and in the event Discord (kickoff session: "every member needs to be registered individually both in the Luma page and in Discord.")
- [ ] fill in the kickoff form before Fri 11 Dec 05:29 IST: team name, every member's name and email, this repository's URL
- [ ] create a free Demeter account, add a preprod key to the key file outside the repository
- [ ] set a browser wallet to preprod and fund it from the faucet

## Checkpoints

- [ ] **Fri 11 Dec 05:29** kickoff form submitted (team name, name and email, this repository's URL)
- [ ] **Fri 11 Dec 11:00** gate: the devnet test "claim refused after withdraw" is green, driven through the library's `claimParts` with our script as the lock's beneficiary
- [ ] **Fri 11 Dec 22:00** if that test is still red: switch the claim condition to signatures on the same lock (fallback named Signoff)
- [ ] **Sat 12 Dec 04:30** validators complete and tested; deployed to preprod; addresses and policy IDs in the README
- [ ] **Sat 12 Dec 22:00** feature freeze; README, threat model and replay command done; `just frontend` runs against preprod; pitch PDF drafted in `pitch/` (it must be in the final commit)
- [ ] **Sun 13 Dec 15:00** fresh-clone `just build` and `just test` green; rules in RULES.md checked line by line against the final commit
- [ ] **Sun 13 Dec 17:30** final form submitted with the final commit hash (hard deadline 23:30)
- [ ] **Sun 13 Dec 17:30** pitch PDF in the final commit (who pays, how it earns and when it covers costs, why now)
- [ ] **Tue 15 Dec 23:30** last moment a changed pitch PDF is accepted

## Before every checkpoint

- [ ] fresh clone on the build instance: `CARDANO_INIT_REQUIRE_DEVNET=1 just build && just test`
- [ ] no secrets in the tree or the history; `.env.local` ignored
- [ ] PROJECT_MEMORY.md and this file updated

## Teardown (AWS)

- [ ] at submission: stop the `devex` instance
- [ ] after the pitch deadline (15 Dec): terminate the instance, delete its volume and any snapshots, delete key pair `devex` and security group `devex-ssh`
- [ ] delete budget `devex-alerts` once the last charge has posted
- [ ] nothing a judge opens may depend on the instance
