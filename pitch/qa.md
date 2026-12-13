# Ballast: the 30 questions most likely in the live round

For the 10 minutes of questions on 15 Dec, from the IOG and alwaystrue judges. Each answer is two sentences, then the proof to put on screen. **★ = learn by heart.** Slide numbers are those of `pitch/ballast.pdf`.

## Business

**1. ★ Who pays you?**
The sponsor pays 10% of the reward ADA that comes back to it, and each depositor pays 0.5% of the reward ADA it claims. Both go to a treasury key that is part of the script, so neither the rate nor the address can be changed on a deployed instance.
Show: slide 5; spec, `ballast` parameters (`treasury`).

**2. ★ How does it make money, in numbers?**
Per budget V with a share r never earned, fees are 0.5% × (1 − r) × V + 10% × r × V: 2.4% of the budget at r = 20%. On PRIME's ₳27.0M that is ₳648,000.
Show: slide 5 table; slide 6.

**3. ★ When does it cover its costs?**
There are no servers, keepers or oracle, so the one large cost is an audit: at an assumed $30,000 and r = 20%, about ₳7.8M of rewards run through Ballast covers it. That is 29% of one programme's budget.
Show: slide 9.

**4. ★ Your market is $86k a year. Why build this?**
That is the deposit incentives I could source on Cardano today, about $3.6M a year, and I show it as found rather than inflate it. It grows with every programme that pays in ADA, and token rewards would bring in the own-token emissions too.
Show: slide 6, the table and its "Not counted" line.

**5. What if r is 5%, not 20%?**
At 5% the fee rate is 0.98% and break-even needs about ₳19.2M of rewards, so the business is slower but the sponsor still saves 4.5% of its budget. r is assumed in every figure, and measuring it is what the first campaign is for.
Show: slide 9, the break-even table; slide 10, "r is assumed".

**6. ★ Why not use the contracts-library's vesting, or Sablier or Hedgey, as they are?**
The library's vesting lock pays to the end whatever the depositor does: in our run it paid a leaver all 1,000 ADA. Cancelable streams return money to the sender only when the sender cancels; Ballast stops the reward when the deposit itself leaves, with no one watching.
Show: slide 4, the plain lock row; slide 7.

**7. Why not pay rewards off chain from a snapshot?**
Then depositors have to trust the sponsor's script and its payout, which is the Cardano baseline AlphaGrowth scores 28.8 of 100 on incentive infrastructure. Ballast makes the rule a validator: a depositor can read its own lock, and a claim is a transaction anyone can check.
Show: slide 7, "Manual or snapshot payout"; slide 11 table.

**8. ★ What stops someone forking this at zero fee?**
Nothing in the code: it is Apache-2.0, and the fee is a script parameter. What a fork does not get is an audited deployment and the first campaign's measured r, which is what a sponsor needs before it commits a budget.
Show: README, License; slide 11.

**9. Won't depositors avoid a reward that can stop?**
A depositor who stays is paid exactly what a plain lock pays, and only one who leaves gives up the unearned part. The sponsor spends less per ADA-day of deposit kept, 23% less in our run, so it can offer more to those who stay.
Show: slide 4, the stayer columns (1,000 and 1,440 on both rows).

**10. ★ Who is your first customer, and have you talked to them?**
First AlphaGrowth for PRIME, because its own page lists the post-incentive exodus as a high-impact risk and keeps a reserve "returned if unearned"; then the DEXs in the forum's retention pilot, then Liqwid. None has been contacted yet, and I say so on the slide.
Show: slide 8.

**11. Will there be a token?**
No: fees are paid in ADA to the treasury, and nothing in the design needs a token. A position token exists, but it is a receipt that lives and dies inside the script, not something to sell.
Show: spec, invariant B1.

**12. Is this regulated? Do you hold customer money?**
The operator holds no one's money: a deposit sits at the script and only its owner's signature takes it out, which no pause, clock or other party can stop. I have not had legal advice; before mainnet the fee, the treasury and the sponsor's terms get it.
Show: README, "Nothing can hold a depositor's money"; spec B6.

**13. Why now?**
Cardano's own plans are paying for liquidity at scale, ₳27.0M in PRIME's draft, while Cardano DeFi fell from about 452M to 297M ADA over the past year. The kickoff deck lists vested reward campaigns as a gap, at 28.8 of 100.
Show: slide 2; slide 7 note.

**14. Why should a sponsor pay 10% on its own money?**
Without Ballast that money is not the sponsor's: a plain lock pays it to the depositor who left. Getting nine tenths of it back is the saving; in our run, 450 ADA against 0.
Show: slide 1.

**15. Can the operator deposit and leave just to earn the 10%?**
Nothing on chain stops anyone depositing in order to leave, and the spec says so. The sponsor chooses which positions to fund and can fund in periods, which caps the loss at one period's reward less 90% back.
Show: spec, "Who gains when a depositor leaves".

## Technical

**16. ★ Walk me through the validator.**
One Aiken script with four purposes: `mint` creates exactly one position token with the deposit, `spend` lets the owner withdraw by burning it, `withdraw` is the approval the library's vesting lock asks for on every claim and recovery, and `publish` registers its stake credential. The reward sits in the library's linear vesting validator, unmodified, with Ballast as both beneficiary and locker.
Show: slide 3; README, "How it works".

**17. ★ Why a withdraw-zero script for the approval?**
The library's vesting lock lets a script beneficiary approve through a withdrawal, so one Ballast run checks every lock in the transaction without changing the library. Each lock is judged on its own (B4), so one valid position never approves another lock.
Show: spec, `withdraw` row and B4; README refusals, two locks on one position's approval.

**18. ★ How do you stop a claim after the depositor leaves?**
A claim must show the position as a reference input, still at the script with its token, signed by its owner. Withdrawing burns the token, and its name came from a spent output, so it can never be minted again.
Show: spec B2, B3, B5; preprod tx `1ff6e7e6…9b1a` (claim after withdrawal, refused).

**19. Can someone claim another depositor's reward, or use one position for two locks?**
No: the lock names one position, its owner must sign, and each lock is checked separately. Both are among the ten attacks refused on preprod as failed transactions.
Show: README, "What it refuses"; slide 4.

**20. Can the sponsor take the reward back early, or skip the fee?**
Early recovery is refused by the library's own `recovery_time`, and a recovery without 10% to the treasury is refused by Ballast. Both are recorded refusals in the run.
Show: README refusals table (early recovery; recovery without the fee).

**21. ★ What is not defended?**
The sponsor's key creates each lock, so nothing on chain checks that a lock exists for a position or holds the promised reward: a depositor reads its lock first. Reserving the reward at deposit fixes that, and it is the next build, before the audit.
Show: slide 10; spec, "Assumptions / out of scope".

**22. ★ How is the fee enforced, and can one payment count twice?**
Over the whole transaction, the ADA paid to the treasury key must be at least a tenth of what is cancelled plus 1/200 of what is claimed: paid × 2,000 ≥ returned × 200 + claimed × 10. Both fees are summed into one check, so one output never settles two recoveries or both fees.
Show: slide 5; spec B9 and B10; tests `recovery_refused_without_the_fee`.

**23. ★ Why on chain? Why not a backend that stops paying?**
A backend would ask depositors and sponsors to trust whoever runs it; here the rule holds even if I disappear, and no one, me included, can freeze a deposit. It also makes every payment and recovery a transaction anyone can sum.
Show: README, "Nothing can hold a depositor's money"; slide 11 table.

**24. ★ How did you use the contracts-library and cardano-init?**
The first commit is the cardano-init scaffold, and the reward lock is the library's linear vesting validator, unmodified, built with `@contracts-library/meshjs`. A library Settings UTxO is read on every deposit, so its pause flag stops new deposits and nothing else.
Show: git log, first commit; README, deployed addresses; spec B8.

**25. How do you know your tests test anything?**
79 Aiken checks, 32 off-chain tests on a devnet, and a mutation run: 39 deliberate faults planted in the validator, and every one made a test fail. Ten attacks were also sent to preprod and refused there.
Show: `just -f on-chain/Justfile mutants`; README, tests.

**26. ★ What is the path to mainnet?**
Three steps in order: reserve the reward at deposit, then an audit of that final design, then mainnet. The library must have an audited release too, since it is a pre-release today.
Show: slide 11.

**27. ★ The deposit sits at your script. How is that liquidity?**
A position holds whatever the depositor puts in, so for a DEX campaign it holds the pool's LP token: the liquidity stays in the pool, and taking the token out is leaving. The devnet test does this with a stand-in token, not a real DEX's LP token.
Show: README, "How it works", the LP token paragraph.

**28. What does it cost per transaction?**
Measured on preprod: about 0.016 ADA a lock to fund, 55 locks in one transaction, and 0.52 ADA for a claim. Off chain, each fee is also at least 1 ADA.
Show: slide 9; preprod txs `dddf4de9…c58a` and `5d69887e…4470`.

## Personal

> Saharsh: these two must be true in your own words. Edit them before you learn them.

**29. ★ You built this alone with AI. How?**
I built it alone in the hackathon window with an AI coding agent writing most of the code, while I chose the problem, the design rules and what to cut, and ran every test and preprod transaction. The rules allow it, and I would rather say it plainly than have you find it in the commits.
Show: git log; README team line.

**30. ★ What can you explain yourself, without notes?**
The still-there check: why a claim needs the position as a reference input, and why burning its token ends the reward for good. And the fee: why returned and claimed are summed into one check, and why the treasury key is a script parameter.
Show: slide 3; spec B3, B5, B10.
