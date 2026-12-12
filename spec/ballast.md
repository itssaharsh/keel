# Ballast protocol

## Overview

A **sponsor** pays depositors a reward for keeping ADA deposited for the length
of a campaign. With an ordinary vesting lock the reward keeps vesting after the
depositor has withdrawn. Ballast ties each reward to the deposit it pays for:
the reward vests only while the **position** is open. When a depositor
withdraws, what has not vested stays locked, and the sponsor takes it back
after the campaign.

The reward itself is held by the unmodified linear vesting validator of the
[contracts-library](https://github.com/input-output-hk/contracts-library)
(beta). Ballast is the lock's *beneficiary* and its *locker*. The library asks
the beneficiary to approve every claim, and Ballast approves only when the
position the lock names is still open. The library asks the locker to approve
the recovery, and Ballast approves it only for the sponsor the lock names. The
protocol's treasury is paid a tenth of the ADA that comes back and 0.5% of what
a claim takes out.

The **operator** can pause new deposits through a contracts-library Settings
instance. Nothing can pause a withdrawal or a claim.

## Actors

| Actor     | Role                                                                                    |
|-----------|-----------------------------------------------------------------------------------------|
| Depositor | Opens a position with a deposit, claims the reward as it vests, withdraws when leaving.  |
| Sponsor   | Locks a reward for a position with its own key; recovers what is left after the grace period, less the return fee. |
| Operator  | Owns the Settings instance: launches it, proposes/applies `pause_protocol`. Its key is the treasury the protocol fees are paid to. |

## Assets

- **Position token**: one native token per position, under the `ballast`
  policy (the script's own hash).
  - Its asset name is `blake2b_256(serialise_data(seed))`, where `seed` is an
    output the opening transaction spends (the library's
    `token_name_from_ref`). An output is spent once, so a name is used once.
  - It never leaves the script: it is minted into a position and burned when
    the position is spent.
- **Deposit**: everything in the position UTxO beside the position token:
  ADA, or any other assets, such as a pool's LP tokens or another protocol's
  receipt token. The validator does not value it.
- **Reward**: ADA in a library vesting UTxO (a *reward lock*).

## Validators

### `ballast` (one script: mint, spend, withdraw, publish)

Parameters:
- `vesting_hash: ScriptHash`: the library's linear vesting validator.
- `treasury: VerificationKeyHash`: the key both fees are paid to. It is
  part of the script, so no one can redirect a fee or change its rate on a
  deployed instance.
- `settings_policy: PolicyId`, `settings_token_name: AssetName`: the settings
  NFT of the Settings instance that can pause new deposits.

Position datum: `PositionDatum { owner: VerificationKeyHash }`.

Mint redeemer: `MintAction = Open { seed: OutputReference } | Close`
(`Open` = constructor 0, `Close` = constructor 1). The other purposes ignore
their own redeemer; `withdraw` reads the redeemer each vesting input is spent
with (the library's `VestingRedeemer = Claim | Cancel`).

| Purpose | Must hold |
|---------|-----------|
| `mint`, `Open { seed }` | The Settings UTxO is a reference input and `pause_protocol` is `False`. Exactly one asset of this policy is minted: `+1` of `token_name_from_ref(seed)`. `seed` is among the inputs. Exactly one output holds the token; it is at this script, has no reference script, and carries an inline `PositionDatum`. Whatever else that output holds is the deposit. The datum's `owner` signs. |
| `mint`, `Close` | Every quantity of this policy in the transaction's mint is negative. |
| `spend` (a position) | The datum's `owner` signs, and every token of this policy in the spent UTxO is burned in the transaction. |
| `withdraw` (reward locks) | Every input at `vesting_hash` must carry an inline `VestingDatum`. One that names this script as neither `beneficiary` nor `locker` is ignored. One that names it must name it as **both**, and is then judged by the redeemer it is spent with. **`Claim`, the still-there check:** (a) every bundle entry under this policy has a total of 0; (b) exactly one of them has a 32-byte name, the position; (c) a **reference input** at this script holds one token of that name; (d) that position's `owner` signs. **`Cancel`, the return fee:** (a) exactly one bundle entry under this policy has a 28-byte name, the sponsor's key hash; (b) that key signs. **Both fees, over the whole transaction:** *returned* is the lovelace in all the locks spent with `Cancel`; *claimed* is the lovelace in all the locks spent with `Claim`, less the lovelace in outputs at `vesting_hash` that carry an inline `VestingDatum` naming this script in both roles, and never below 0. The lovelace in outputs to the `treasury` key must be at least returned / 10 + claimed / 200. |
| `publish` | The certificate registers a credential (the library's `withdraw_zero.accept_registration`). Deregistration and delegation are refused. |

### Library validators, used unchanged

- **Linear vesting** holds each reward lock. A reward lock is a `VestingDatum`
  with:
  - `beneficiary = Script(ballast)`, so every `Claim` needs Ballast's
    zero-ADA withdrawal in the same transaction;
  - `locker = Script(ballast)`, so the `Cancel` needs it too;
  - `vesting = [(ADA, reward), (ballast policy, position name, 0), (ballast
    policy, sponsor key hash, 0)]`, in the ascending key order the library
    asks for. The last two entries lock nothing. They name the position and
    the sponsor, inside a datum the library forces every continuing output to
    reproduce exactly, so neither can be edited after the lock is created. A
    position name is a Blake2b-256 hash (32 bytes) and a key hash is 28 bytes,
    so the two entries cannot be taken for one another;
  - `start_time`, `end_time`, and `recovery_time = end_time + grace`.
- **Settings** holds `pause_protocol: Bool`. Changing it takes a proposal and
  an apply, by the operator's key.

## Transactions

| Transaction | Inputs | Reference inputs | Mint | Outputs | Signed by |
|-------------|--------|------------------|------|---------|-----------|
| Register (once) | payer | | | | payer; certificate: register `Script(ballast)` |
| Open | seed, payer | Settings | `+1` position token | position: deposit + token, `PositionDatum` | owner |
| Fund | sponsor | | | one reward lock per position, at the vesting script | sponsor |
| Claim | reward lock | position | | the unvested remainder, same address and datum (none once fully vested); 0.5% of the ADA taken out to the treasury | owner; withdrawal: 0 ADA from `Script(ballast)` |
| Withdraw | position | | `-1` position token | deposit to the owner | owner |
| Recover | reward lock, after `recovery_time` | | | a tenth of the lock's ADA to the treasury; the rest to the sponsor | sponsor; withdrawal: 0 ADA from `Script(ballast)` |

Leaving is two transactions: Claim, then Withdraw. A depositor who withdraws
without claiming first gives up what had vested: the claim needs the position,
and it is gone.

## Invariants

- **B1 (the token stays inside).** A position token exists only in a position
  UTxO at the Ballast script. `Open` mints it there; spending that UTxO burns it.
- **B2 (one name, once).** A position token's name comes from an output the
  opening transaction spends, so no name is ever minted twice, and a
  withdrawn position cannot be recreated.
- **B3 (claim needs the live position).** A `Claim` on a lock whose
  beneficiary is Ballast is valid only if the transaction references the open
  position the lock names and that position's owner signs.
- **B4 (each lock on its own).** One withdrawal run checks every Ballast lock
  the transaction spends. A lock is never approved because another one was.
- **B5 (leaving ends the reward).** After Withdraw, B1 and B2 leave no UTxO
  that satisfies B3 for that lock. Its remainder can only be recovered by the
  sponsor.
- **B6 (exit is always open).** Withdraw needs the owner's signature and the
  burn. It reads no Settings, no clock and no other party's state.
- **B7 (both roles or neither).** Ballast approves no transaction that spends
  a vesting UTxO naming it in only one of the two roles. A lock that could pay
  out through the still-there check can therefore be cancelled only through
  the return fee.
- **B9 (what comes back pays the fee).** A `Cancel` on a Ballast lock is valid
  only if the sponsor the lock names signs and the transaction pays the
  treasury at least a tenth of the ADA in every lock it cancels, added up, so
  one payment never settles two recoveries. A payment counts only at the
  treasury key's own address, with no stake part.
- **B10 (what a claim takes out pays the fee).** A transaction that claims
  from Ballast locks is valid only if it also pays the treasury at least 0.5%
  of the ADA it takes out of them: what the claimed locks held, less what goes
  back into Ballast locks at the vesting script. The two fees are added up and
  checked against one total, so one payment never settles both.
- **B8 (pause stops deposits only).** `pause_protocol` is read by `Open` and by
  nothing else.

## Rules this protocol chose

- **Unclaimed rewards at recovery.** A depositor has until
  `recovery_time = end_time + grace` to claim. From then on the sponsor's
  `Cancel` takes whatever the lock still holds, vested or not. This is the
  library's rule and Ballast does not change it. Until the sponsor actually
  recovers, a claim still works.
- **Recovery waits for the grace period.** A sponsor cannot take a leaver's
  remainder back early: the library allows `Cancel` only after
  `recovery_time`. A depositor who leaves in the first minute therefore ties
  up the whole reward of that lock until then. A sponsor bounds this by
  funding in periods: a lock per position per period, renewed only for
  positions that are still open.
- **Fees.** The return fee, 10% of the ADA a sponsor takes back with `Cancel`,
  is enforced by the validator (B9). The claim fee, 0.5% of the ADA a claim
  takes out of a Ballast lock, is enforced too (B10). Nothing is charged when
  a lock is created, because no script runs then. `claim` rounds the fee up,
  to at least 1 ADA.
- **The fee is on everything that comes back,** vested or not: a reward the
  depositor earned and never claimed pays it too.
- **The fee is the price of a recovery, not of being a sponsor.** A sponsor
  can also be a depositor. A lock it funds for a position it owns itself pays
  out to it by claim, like any reward, and owes only the claim fee, because
  nothing was recovered. The money was its own, so this gains it nothing; a
  leaver's lock names the leaver's position, which is gone, and only `Cancel`
  reaches it. (`claim_approved_for_a_sponsor_that_owns_the_position`)

## Threat model and known assumptions

### Defended

Each line names the tests that show it: Aiken unit tests in
`on-chain/validators/ballast.ak`, and devnet tests with real transactions in
`off-chain/src/contract.integration.test.ts`. The campaign also submits each
refused transaction marked as failing (`record` in `off-chain/src/campaign.ts`):
a node accepts it only if a script in it really fails, so its presence in a
block records the refusal on chain.

- **Reward after leaving.** A claim after the withdrawal has no position to
  reference. (B5; `claim_refused_after_withdrawing`; devnet "claim refused
  after withdraw")
- **Someone else's reward.** Referencing another depositor's open position
  does not help without that owner's signature.
  (B3; `claim_refused_without_the_owner_signature`; devnet "claim on someone
  else's position refused without its owner's signature")
- **One approval for many locks.** A transaction that claims two locks and
  shows one position is refused. (B4;
  `claim_refused_when_a_second_lock_is_not_covered`,
  `two_locks_refused_when_one_owner_has_not_signed`; devnet "one approval
  refused for two locks when only one position is shown")
- **Forged position.** A token cannot be minted for an existing name, in a
  quantity other than one, or to an address other than the script; a UTxO at
  the script without the token, or the token outside the script, is not a
  position. (B1, B2; `open_refused_with_another_token_name`,
  `open_refused_minting_two_tokens`, `open_refused_minting_a_second_name`,
  `open_refused_when_the_token_leaves_the_script`,
  `claim_refused_with_a_position_that_holds_no_token`,
  `claim_refused_with_the_token_outside_the_script`; devnet "forging a second
  token for an open position refused")
- **Coming back for an old lock.** A new deposit gets a new name, so it cannot
  revive a lock that named the withdrawn position.
  (B2; `claim_refused_with_another_position`; devnet "claim on an old lock
  refused with a new deposit")
- **Early recovery by the sponsor.** Refused by the library's vesting
  validator, with Ballast's approval and the fee in place.
  (`recovery_refused_by_the_library_until_the_grace_period_is_over`; devnet
  "sponsor's recovery refused before the grace period ends, by the library")
- **Recovery without the fee.** Refused whether the fee is missing, one
  lovelace short, paid to another key, paid to a script with the treasury's
  hash, paid to the treasury key under a stake key of the payer's choosing
  (which would hand over the staking rights of the fee), or paid once for two
  locks. (B9; `recovery_refused_without_the_fee`,
  `recovery_refused_one_lovelace_short`,
  `recovery_refused_when_the_fee_goes_elsewhere`,
  `recovery_refused_when_the_fee_goes_to_a_script_with_the_treasury_hash`,
  `recovery_refused_when_the_fee_output_carries_a_stake_credential`,
  `two_recoveries_refused_with_the_fee_of_one`,
  `claim_and_recovery_refused_when_the_recovery_skips_the_fee`; devnet
  "sponsor's recovery refused without the return fee")
- **Recovery by someone else.** Only the sponsor the lock names takes the
  remainder: not a stranger who pays the fee, and not the depositor.
  (B9; `recovery_refused_for_a_stranger`,
  `recovery_refused_for_the_position_owner`,
  `recovery_refused_when_the_sponsor_is_named_under_another_policy`; devnet
  "recovery by someone who is not the sponsor refused, fee or no fee")
- **A claim without the fee.** Refused whether the fee is missing, one
  lovelace short, paid to another key, or paid once for two claims; whether
  the rest is moved out of the vesting script or into a lock Ballast does not
  hold; and when a claim and a recovery pay only the return fee. ADA a claim
  puts into a new Ballast lock owes nothing yet, since it pays when it leaves
  that lock, but it never lowers the return fee. (B10;
  `claim_refused_without_the_claim_fee`,
  `claim_refused_one_lovelace_short_of_the_claim_fee`,
  `claim_refused_when_the_claim_fee_goes_elsewhere`,
  `two_claims_refused_with_the_claim_fee_of_one`,
  `claim_refused_when_the_rest_is_kept_outside_the_vesting_script`,
  `claim_refused_when_the_rest_goes_to_a_lock_ballast_does_not_hold`,
  `claim_refused_when_the_rest_goes_to_a_lock_that_pays_someone_else`,
  `claim_refused_one_lovelace_short_on_a_partial_claim`,
  `claim_and_recovery_refused_with_the_return_fee_alone`,
  `recovery_refused_when_a_new_lock_offsets_the_fee`;
  `claim_fee_owed_only_on_what_leaves_the_lock`,
  `claim_and_recovery_approved_beside_a_new_lock`)
- **A lock built to skip the fee.** A sponsor who keeps its own key as the
  locker could recover without Ballast. Such a lock never pays out, so it is
  of no use as a reward. (B7;
  `claim_refused_when_the_sponsor_kept_the_locker_role`,
  `recovery_refused_when_ballast_is_only_the_locker`)
- **A cliff dressed as a linear schedule.** A naming entry with a total above
  0 would make the library hold every claim back until the end, since no
  token of the Ballast policy can sit in a lock. Ballast approves no claim on
  such a lock. (`claim_refused_when_a_named_entry_hides_a_cliff`)
- **Taking someone's deposit.** Only the owner's key spends a position.
  (`withdraw_refused_for_a_stranger`; devnet "withdrawal of someone else's
  deposit refused")
- **Keeping the token after withdrawing.** Spending a position without burning
  its token is refused, so a withdrawn deposit cannot keep earning.
  (`withdraw_refused_without_the_burn`; devnet "taking the deposit while
  keeping the position token refused")
- **Spending and claiming at once.** A position that is spent in the
  transaction instead of referenced does not approve a claim.
  (`claim_refused_when_the_position_is_spent_not_referenced`)
- **Trapped funds.** No pause, deadline or third party stands between an owner
  and their deposit, or between a depositor with an open position and a vested
  reward. (B6, B8; `withdraw_cannot_be_paused`, `claim_cannot_be_paused`;
  devnet "a paused protocol refuses new deposits")
- **Losing the stake credential.** The script refuses to deregister it, and
  to delegate it, so nobody can make every claim fail by removing it.
  (`deregistration_refused`, `delegation_refused`,
  `registration_with_delegation_refused`)
- **Malformed locks.** A lock that names no position, or two, never pays out;
  it stays for the sponsor to recover. A lock that names no sponsor, or two,
  can never be recovered: `fund` always names exactly one.
  (`claim_refused_when_the_lock_names_no_position`,
  `claim_refused_when_the_lock_names_two_positions`,
  `recovery_refused_when_the_lock_names_no_sponsor`,
  `recovery_refused_when_the_lock_names_two_sponsors`,
  `refused_when_a_vesting_input_carries_a_datum_hash`)
- **The library and Ballast on one transaction.** The unit tests above call
  Ballast alone. Four more hand the same transaction to the library's own
  `validate_claim` or `validate_cancel` and to Ballast, as the ledger does.
  (`claim_passes_the_library_and_ballast_together`,
  `claim_after_withdrawing_passes_the_library_and_is_refused_by_ballast`,
  `claim_after_withdrawing_refused_by_ballast`,
  `recovery_passes_the_library_and_ballast_together`)

### Assumptions / out of scope

- **The sponsor's key creates the locks.** Nothing on-chain checks that a lock
  exists for a position, that it holds the promised reward, or that its
  schedule and grace period are the announced ones. A depositor reads the lock
  before relying on it. Reserving the lock at deposit, from a campaign budget
  that the deposit draws it from in the same transaction, is not built; it is
  the next build.
- **Reward size is the sponsor's decision.** The validator does not compare a
  reward with the deposit it is tied to. A position cannot shrink (it can only
  be spent whole), so the deposit a sponsor saw is the deposit that stays.
- **Unclaimed rewards can be recovered** after the grace period (see *Rules*).
- **Withdrawing before claiming** gives up the vested, unclaimed part.
- **Who gains when a depositor leaves.** The operator earns 10% of a reward
  that comes back and 0.5% of one that is paid out, and a depositor who leaves
  at once costs a sponsor those fees and the wait until `recovery_time`.
  Nothing on chain stops an operator, or anyone, from depositing in order to
  leave. A sponsor decides which positions to fund and for how long: funding
  in periods (see *Rules*) bounds the cost to one period's reward.
- **The fee is counted over the whole transaction.** Every output at the
  treasury address counts towards the fees of the locks claimed or cancelled
  in it. A second script that asked for a payment to the same address in the
  same transaction (another Ballast instance with the same treasury) would
  count the same output. Only the
  operator's own income can be affected.
- **Fees count ADA only.** `returned` and `claimed` add up lovelace. A lock
  whose reward is another token pays fees only on the ADA it holds; nothing on
  chain makes a reward ADA. Only the operator's income is affected.
- **The ADA floor of a lock is not on the schedule.** `fund` keeps at least
  2.5 ADA in a lock, the ledger's minimum for it with room to spare. For a
  reward smaller than that, the difference can be taken with the first claim.
- **Only locks at `vesting_hash` are checked.** Ballast's withdrawal is valid
  in any transaction that spends no input at `vesting_hash`, for anyone. A
  lock at any other script (a fork of the library, another version of its
  vesting validator) that named Ballast would be approved without a position.
  `fund` only ever creates locks at `vesting_hash`.
- **Rewards sent to the script's stake credential.** A stake pool could name
  the Ballast credential as its reward account. The library's builder
  withdraws exactly 0, which the ledger refuses while the account holds a
  balance; anyone can clear it with a withdrawal of the balance in a
  transaction of their own, since such a transaction spends no lock.
- **A lock tied to a position of another Ballast instance** (another Settings
  instance, hence another script hash) is a plain script-beneficiary lock of
  that other instance. This script ignores it.
- **Anyone can lock a reward for any position.** It is a gift: only the
  position's owner can claim it.
- **Position address.** `Open` fixes the payment credential, not the stake
  credential: an owner may attach their own stake key to their deposit. The
  `open` builder does not, and `position(name)` looks only at the address
  without one; a claim takes the position UTxO itself, wherever it is.
- **A claim and the withdrawal in one transaction.** Whether the ledger lets
  one UTxO be an input and a reference input at once depends on the protocol
  version, and this is not tested here. Where it does, an owner can claim and
  close the position in one transaction instead of two. The claim is still
  bounded by what has vested and still needs the owner's signature, so no more
  is paid than by claiming first.
- **The contracts-library is pre-release and not audited.** Ballast inherits
  the vesting validator's own assumptions (its spec, section 7): the claimed
  amount is bounded by the validity range's lower bound, value beyond the
  datum's totals is not schedule-protected, and well-formedness of a lock at
  creation is an off-chain responsibility.
