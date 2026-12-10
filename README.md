# Ballast

**Reward campaigns on Cardano that stop paying a depositor who leaves.**

A sponsor (an exchange, a lending market, a treasury programme) pays depositors to keep liquidity in place for the length of a campaign. Paid through an ordinary vesting lock, a reward keeps vesting after the deposit behind it is gone. Ballast ties each reward to its deposit: the reward vests only while the depositor's position is open, and the part a leaver did not earn goes back to the sponsor.

One campaign, paid both ways with real transactions by `just replay`: 1,000 ADA of reward for each of two depositors of 100 ADA, and one of them leaves at half time.

| | Plain vesting lock | Ballast |
|---|---:|---:|
| Paid to the depositor who stayed | 1,000 ADA | 1,000 ADA |
| Paid to the depositor who left at half time | 1,000 ADA | 500 ADA |
| **Left for the sponsor to take back** | **0 ADA** | **500 ADA** |
| Reward per ADA-day kept, the one who stayed | 7,200 | 7,200 |
| Reward per ADA-day kept, the one who left | 13,091 | 6,545 |

*Reward per ADA-day kept* is the reward a depositor received, divided by the deposit times the days it stayed. On the plain lock the depositor who left was paid nearly twice as much per day of liquidity as the one who stayed. On Ballast the two were paid at about the same rate.

Measured on the local devnet on 10 December 2026, in a campaign of 120 seconds; the leaver's claim took the half that had vested at 60 seconds, and their withdrawal landed 66 seconds in. A two-minute campaign makes the per-day figures large: read the columns against each other. `just replay` prints this table for your own run, with every transaction hash.

## Status of this commit

Built and tested on the local devnet: the validator, the transaction builders, the campaign replay, the page with its seven wallet steps, and the tests below. Not done yet: the preprod deployment. Until it is committed, `just frontend` with a preprod key says the contracts are not deployed there and keeps the wallet steps off, and the first screen has a recorded campaign only beside a devnet where `just replay` has run. The pitch, [`pitch/ballast.pdf`](pitch/ballast.pdf), is built on the devnet run above until the preprod run replaces it. This section goes when the deployment lands.

## Why this, why now

- The organisers' kickoff deck, under "Build where Cardano DeFi is short.", lists "Vested reward campaigns" first, in the category "Incentives & points · 28.8", built from the library's "Vesting · Event-triggered assets" ([deck](https://alwaystrue.io/hackathon/kickoff)).
- AlphaGrowth's *Cardano DeFi Ecosystem Audit* (18 September 2026) scores incentive infrastructure 28.8 "against 90 for Ethereum and 37.5 for Sui", and finds that "the count of independent campaign and attribution engines on the chain is zero" (p. 12 of the [PDF](https://ipfs.io/ipfs/bafybeibw2hkvqy7bjb3j2rvirhexgf42prquwm4ci4qpcjk2zox7n3axpa)).
- The [Cardano PRIME page](https://alphagrowth.io/cardano-prime) budgets "LP Incentives / $4.32M / ₳27.0M" and lists "Post-incentive TVL exodus (cliff risk)" as a risk of medium likelihood and high impact. Its treasury withdrawal of 120,000,000 ada was enacted in epoch 650 (governance action `gov_action122wue2k65qq8gmpz795z2axt8apka6ay6xt3pwg8jxj5yfkujmtsqvlfpu7`).

A plain vesting lock answers "pay this out over time". It cannot answer "and stop if they leave", because the lock knows nothing about the deposit. That is the one thing Ballast adds.

## How it works

```
depositor ── Open ─────▶ position UTxO at the Ballast script
                           deposit + 1 position token, datum { owner }

sponsor ──── Fund ─────▶ reward lock at the library's vesting validator (unmodified)
                           beneficiary = Script(ballast)      locker = Script(ballast)
                           vesting = [ (ADA, reward), (ballast policy, position name, 0),
                                       (ballast policy, sponsor's key hash, 0) ]
                           start, end, recovery = end + grace

depositor ── Claim ────▶ the library pays what has vested, if Ballast approves:
                           the position the lock names is a reference input,
                           still at the script with its token, and its owner signs

depositor ── Withdraw ─▶ the position is spent and its token burned.
                           No transaction can satisfy a claim on that lock again.

sponsor ──── Recover ──▶ after recovery time, the library's Cancel returns the remainder,
                           if Ballast approves: the sponsor the lock names signs, and
                           a tenth of the ADA that comes back is paid to the treasury
```

One Aiken validator, [`on-chain/validators/ballast.ak`](on-chain/validators/ballast.ak), is one script hash used for four purposes:

| Purpose | What it decides |
|---|---|
| `mint` | `Open` mints exactly one position token, named after an output the transaction spends, into a position at the script that its owner signed for; refused while the protocol is paused. `Close` only burns. |
| `spend` | A position is spent by its owner, and its token is burned in the same transaction. |
| `withdraw` | The approval a reward lock asks for. The library's vesting validator calls it (as a zero-ADA withdrawal) on every claim and on the recovery of a lock that names Ballast as beneficiary and locker. For a claim it is the still-there check. For a recovery it wants the sponsor's signature and the return fee. It judges every such lock in the transaction on its own, and the fee on their sum. |
| `publish` | Registers the script's stake credential, which the withdrawal needs. Deregistration is refused, so claims cannot be switched off. |

The reward never sits in a Ballast script. It sits in the contracts-library's linear vesting validator, which does the vesting arithmetic, pays the claim, forces the remainder back into the same lock, and lets the sponsor cancel only after the recovery time. A lock names its position and its sponsor in two bundle entries with a total of zero: they lock nothing, and because the library makes every continuing output reproduce the datum exactly, nobody can edit them after the lock is funded.

A position's deposit is whatever the position holds beside its token: ADA, or other assets such as a pool's LP tokens. That is how the liquidity stays where the sponsor wants it: a depositor adds liquidity to a pool and deposits the pool's LP token, and taking the token back out is leaving. The validator does not value the deposit; the sponsor who rewards it does. The replay deposits ADA; the devnet test "a position holds a pool's LP token as its deposit, and gives it back" uses a stand-in token.

The full specification, with nine invariants and the threat model, is in [`spec/ballast.md`](spec/ballast.md).

## What it refuses

Each of these is attempted with a real transaction during the devnet campaign ([`off-chain/src/campaign.ts`](off-chain/src/campaign.ts)), and the test asserts which script refused it and in which purpose. The same rule is also a unit test in [`on-chain/validators/ballast.ak`](on-chain/validators/ballast.ak), where every refused transaction is an accepted one with one thing changed.

| Refused action | Refused by | Devnet test | Unit test |
|---|---|---|---|
| Claim after withdrawing the deposit | Ballast, `withdraw` | claim refused after withdraw | `claim_refused_after_withdrawing` |
| Claim on another depositor's position | Ballast, `withdraw` | claim on someone else's position refused without its owner's signature | `claim_refused_without_the_owner_signature` |
| Two locks claimed on one position's approval | Ballast, `withdraw` | one approval refused for two locks when only one position is shown | `claim_refused_when_a_second_lock_is_not_covered` |
| A second token minted for an open position | Ballast, `mint` | forging a second token for an open position refused | `open_refused_with_another_token_name` |
| A new deposit used to revive an old lock | Ballast, `withdraw` | claim on an old lock refused with a new deposit | `claim_refused_with_another_position` |
| Sponsor takes the reward back before the grace period ends | library vesting, `spend` | sponsor's recovery refused before the grace period ends, by the library | (the library's own tests) |
| Withdrawing someone else's deposit | Ballast, `spend` | withdrawal of someone else's deposit refused | `withdraw_refused_for_a_stranger` |
| Taking the deposit but keeping the position token | Ballast, `spend` | taking the deposit while keeping the position token refused | `withdraw_refused_without_the_burn` |
| Sponsor takes the reward back without paying the return fee | Ballast, `withdraw` | sponsor's recovery refused without the return fee | `recovery_refused_without_the_fee` |
| Someone who is not the sponsor takes the reward back | Ballast, `withdraw` | recovery by someone who is not the sponsor refused, fee or no fee | `recovery_refused_for_a_stranger` |

**Each refusal is also left on chain.** A refused transaction normally leaves no trace, because the builder runs the scripts first and never submits. The campaign therefore builds each refused action a second time without running the scripts, marks it as failing and submits it, paid for by a throwaway account. A node accepts a transaction marked as failing only if one of its scripts really fails; it then keeps the sender's collateral and spends nothing else. So each of these transactions in a block is the chain's own record that the action was refused. `just replay` prints the ten hashes and saves them in `replay.<network>.json`; the devnet test "every refused action is on chain as a failed transaction that cost its collateral" checks them.

`just test` runs 67 Aiken checks, 32 off-chain tests (19 of them against a devnet it starts and stops itself) and 11 tests of the page.

**The tests are themselves tested.** `just -f on-chain/Justfile mutants` removes or weakens one rule of the validator at a time, 30 times, and runs the Aiken checks against each copy. A copy that still passes every check would mean a rule nobody tests. All 30 are caught.

## Rules Ballast chose

- **Leaving is two transactions: claim, then withdraw.** A depositor who withdraws first gives up what had vested but was not yet claimed, because the claim needs the position.
- **Unclaimed rewards at recovery.** A depositor has until the recovery time (campaign end plus the grace period) to claim. From then on the sponsor's recovery takes whatever the lock still holds, vested or not. This is the library's rule and Ballast keeps it; until the sponsor actually recovers, a late claim still works. Tested on the devnet: "after the grace period the sponsor's recovery takes a reward nobody claimed".
- **Nothing can hold a depositor's money.** The pause flag stops new deposits only. Withdrawing needs the owner's signature and nothing else; claiming reads no flag (`withdraw_cannot_be_paused`, `claim_cannot_be_paused`).
- **A leaver's remainder waits for the recovery time.** The library has no early cancel, so a depositor who leaves in the first minute ties up the rest of that lock until then. A sponsor bounds this by funding in periods: one lock per position per period, renewed only for positions still open.
- **Fees.** 10% of the reward ADA a sponsor takes back, and 0.5% of the reward locked through Ballast, paid when the campaign is funded. In the campaign above that is 50 of the 500 ADA recovered and 10 ADA at funding, so of the 500 ADA a plain lock would have paid to someone who had left, the sponsor gets 450 back. **The validator enforces the return fee:** Ballast is the lock's locker, and it approves a recovery only if the transaction pays the treasury key, a parameter of the script, a tenth of the ADA in every lock it takes back, at that key's own address with no stake part. A lock built to avoid this (the sponsor's own key as locker) never pays out. The fee is the price of a recovery: a sponsor that funds a lock for a position of its own is paid by claim like any depositor, which moves its own money and gains it nothing. The funding fee is an output the `fund` builder adds; nothing on chain checks it, because no script runs when a lock is created.

## Run it

Needs [`just`](https://just.systems), Node 22, [Aiken](https://aiken-lang.org) 1.1.24 and, for the devnet, [Yaci DevKit](https://devkit.yaci.xyz) 0.12 (it needs Java; tested with 21).

```bash
just build     # Aiken validator to blueprint/plutus.json, then the off-chain library
just test      # unit tests, then the devnet campaign and its refused actions
```

`just test` skips the devnet tests when Yaci DevKit is not installed; `CARDANO_INIT_REQUIRE_DEVNET=1 just test` makes that a failure.

To watch one campaign, with every transaction hash and the table above:

```bash
just -f devnet/Justfile dev                       # terminal 1: a devnet that stays up
cp off-chain/.env.example off-chain/.env.local    # terminal 2: set MNEMONIC to any throwaway 24 words
just replay                                       # 120 s campaign, 60 s grace; about four minutes
just replay 60 20                                 # shorter: seconds of campaign, seconds of grace
```

The replay uses four accounts of that one wallet: the protocol operator (who owns the pause flag and whose key is the treasury), the sponsor and the two depositors. Ten wallets made for the run, each given 20 test ADA by the operator, pay the collateral of the recorded refusals; that ADA is not recovered. The operator can also run `just -f off-chain/Justfile pause` and `unpause`.

The page, against preprod:

```bash
cp frontend/.env.example frontend/.env    # set BLOCKFROST_PROJECT_ID, or DEMETER_API_KEY
just frontend                             # builds what it needs, then serves http://localhost:5173
```

Its first screen replays the recorded campaign: the two locks side by side, the leave, and what came back to the sponsor. *Run it with your wallet* plays the same campaign in small with a browser wallet set to preprod and holding 60 test ADA: a 10 ADA deposit, two rewards of 20 ADA, a claim, the leave, the claim Ballast refuses, and the take-back, in about six minutes. The provider key stays on the local server that serves the page ([`frontend/vite.config.ts`](frontend/vite.config.ts) adds it to each forwarded request) and never reaches the browser. Without a key the page still opens on the recorded campaign and the refused actions, and the wallet steps stay off.

With a local devnet up instead (terminal 1 above, and `just replay` run once), `just frontend` serves that devnet, and the wallet steps use a throwaway key kept in the browser tab, since a devnet has no wallet extension to connect.

## How it uses cardano-init and the contracts-library

- **cardano-init 0.6.1** generated the project (`--on-chain aiken --off-chain meshjs --devnet yaci --contracts-library`); that output is the first commit. Its layout is kept: the blueprint in `blueprint/plutus.json` is the only link between on-chain and off-chain code, `.env` is the only connection setting, and `just build`, `just test` and `just clean` work at the top level and in each component. Its worked example (a gift card) is replaced by Ballast.
- **Linear vesting** (contracts-library, v0.2.0) holds every reward, unmodified and at its own script hash. Ballast uses its script-beneficiary and script-locker paths: `lockParts`, `claimParts` and `cancelParts` from `@contracts-library/meshjs` build every funding, claim and recovery, and the validator reads the library's `VestingDatum` and the `VestingRedeemer` each lock is spent with. Four unit tests hand one transaction to the library's own `validate_claim` or `validate_cancel` and to Ballast, as the ledger does.
- **Settings** holds the `pause_protocol` flag that `Open` reads as a reference input, with the library's propose-then-apply change.
- **Library helpers on-chain**: `token_name_from_ref` names a position token, and `withdraw_zero.accept_registration` is the whole `publish` handler. Off-chain, `registerWithdrawalScript` registers the stake credential and `nftNameFromRef` derives the same name.

What got in the way while building with both tools, with steps to reproduce each, is in [`TOOLS-FEEDBACK.md`](TOOLS-FEEDBACK.md).

## What is real, and what is not

- **Real:** the validator, the reward locks, and every transaction in the tests and the replay. Refused actions are real transactions that a script rejects.
- **Simulated:** the sponsor and the depositors are accounts of one test wallet, with test ADA. No live programme or pool has used it.
- **Not built:** on-chain enforcement of the funding fee; a pool-side contract that creates the reward lock when a deposit is made (the sponsor's key creates the locks, so a depositor reads the lock before relying on it); an audit. The contracts-library is itself a pre-release and not audited.
- **Reviewed, not audited:** the validator was reviewed twice during the build by an AI reviewer started with no knowledge of how it was written, given the specification, the change and the library's source. Neither review found a way to take or freeze funds. What they did find is fixed (a schedule that could hide a cliff, a fee output that could carry someone else's stake key, tests that changed more than one thing) or stated under *Assumptions* in the specification.
- **Dependencies:** `off-chain/package-lock.json` pins what was tested. `npm audit --omit=dev` there reports two high-severity advisories, both in `@fastify/busboy` (multipart form parsing), which arrives through `undici`, `@connectrpc/connect-node`, `@utxorpc/sdk` and `@meshsdk/provider`; npm lists no fixed version. This project sends no multipart forms and does not use the UTxO RPC provider.
- **Networks:** local devnet and preprod only. Nothing here has touched mainnet.

## What is new here, and what is not

Written during the hackathon: [`on-chain/validators/ballast.ak`](on-chain/validators/ballast.ak) and [`on-chain/lib/ballast/`](on-chain/lib/ballast/), [`off-chain/src/contract.ts`](off-chain/src/contract.ts), [`off-chain/src/campaign.ts`](off-chain/src/campaign.ts), their tests, the `replay` command in [`off-chain/src/cli.ts`](off-chain/src/cli.ts), and [`spec/ballast.md`](spec/ballast.md).

Not ours: the project skeleton, the devnet scripts and the Settings wrapper ([`off-chain/src/settings.ts`](off-chain/src/settings.ts), [`on-chain/lib/protocol_settings.ak`](on-chain/lib/protocol_settings.ak)) come from cardano-init, lightly adapted. The vesting and Settings validators are the contracts-library's, used as published. Transactions are built with [MeshJS](https://meshjs.dev); the validator uses the Aiken standard library.

## Repository

```
on-chain/     Aiken: the Ballast validator and its unit tests
off-chain/    TypeScript (MeshJS): transaction builders, campaign replay, devnet tests
devnet/       Yaci DevKit: the local chain the tests run on
frontend/     Vite and React: the page (recorded campaign, the wallet steps, the refused actions)
blueprint/    plutus.json, written by the on-chain build
spec/         the protocol specification and threat model
pitch/        ballast.pdf: who pays, how Ballast earns and when it covers its costs, why now
RULES.md      the hackathon rules this entry is built to, quoted
```

## Team

Saharsh ([itssaharsh](https://github.com/itssaharsh)), solo.
