# Cue card: Ballast, 10 minutes

**Claim (first words):** Ballast pays a campaign's reward only while the deposit stays.

## Rows

Each row has its start time and time budget at the runsheet's pace (101 words a minute).

| # | Screen | Row | Starts | Budget |
|---|---|---|---|---|
| 1 | Slide 1 → 2 | The claim; who loses money | 0:00 | 1:58 |
| 2 | Slide 3 | How it works | 1:58 | 1:06 |
| 3 | Slide 5 → 6 | Who pays; market size | 3:04 | 1:44 |
| 4 | Slide 7 → 8 | Alternatives; who first | 4:48 | 1:30 |
| 5 | Terminal → explorer → slide 4 | The live run; proof | 6:17 | 1:12 |
| 6 | Slide 9 → 10 | Cost to run; limits | 7:29 | 1:18 |
| 7 | Slide 11 → 12 | Next; the ask; the claim again | 8:47 | 1:13 |

## Three numbers, said exactly

1. **"twenty-seven million ADA"**: PRIME's LP incentive line (rows 1 and 3). Its 120M ADA treasury withdrawal was enacted in epoch 650, mainnet governance action `gov_action122wue2k65qq8gmpz795z2axt8apka6ay6xt3pwg8jxj5yfkujmtsqvlfpu7`. Do not say a hundred and twenty.
2. **"seven and a half ADA in claim fees and fifty ADA on the return"** (row 3).
   - Claim fees: the leaver's claim `5d69887e…4470` (2.5) and the stayer's claim `ee2e4972…367e` (5).
   - Return fee: `81215fd8…c2a2` (50).
3. **"four hundred and fifty of a thousand ADA back, against zero"** (rows 5 and 7).
   - Recovery `81215fd8…c2a2`: 500 out of the lock, 50 fee, 450 to the sponsor.
   - Never say five hundred as the sponsor's.
   - The other figure is "about three hundred and forty-five" if the leaver had claimed first.

## Live run and fallback

- On the build box, run `~/run-preprod.sh 120 10` about 4 minutes before the call. It takes 8 to 9 minutes and must finish before row 5.
- **If the live run stalls for more than 20 s, switch to `pitch/fallback.webm`.**
