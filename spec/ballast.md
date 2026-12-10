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
(beta). Ballast is the lock's *beneficiary*: the library asks Ballast to
approve every claim, and Ballast approves only when the position the lock
names is still open.

The **operator** can pause new deposits through a contracts-library Settings
instance. Nothing can pause a withdrawal or a claim.

## Actors

| Actor     | Role                                                                                    |
|-----------|-----------------------------------------------------------------------------------------|
| Depositor | Opens a position with a deposit, claims the reward as it vests, withdraws when leaving.  |
| Sponsor   | Locks a reward for a position with its own key; recovers what is left after the grace period. |
| Operator  | Owns the Settings instance: launches it, proposes/applies `pause_protocol`, and receives the protocol fees. |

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
- `settings_policy: PolicyId`, `settings_token_name: AssetName`: the settings
  NFT of the Settings instance that can pause new deposits.

Position datum: `PositionDatum { owner: VerificationKeyHash }`.

Mint redeemer: `MintAction = Open { seed: OutputReference } | Close`
(`Open` = constructor 0, `Close` = constructor 1). The other purposes ignore
their redeemer.

| Purpose | Must hold |
|---------|-----------|
| `mint`, `Open { seed }` | The Settings UTxO is a reference input and `pause_protocol` is `False`. Exactly one asset of this policy is minted: `+1` of `token_name_from_ref(seed)`. `seed` is among the inputs. Exactly one output holds the token; it is at this script, has no reference script, and carries an inline `PositionDatum`. Whatever else that output holds is the deposit. The datum's `owner` signs. |
| `mint`, `Close` | Every quantity of this policy in the transaction's mint is negative. |
| `spend` (a position) | The datum's `owner` signs, and every token of this policy in the spent UTxO is burned in the transaction. |
| `withdraw` (the still-there check) | For **every** input at `vesting_hash` with an inline `VestingDatum`: its `locker` is not this script; and if its `beneficiary` is this script, then (a) its bundle has exactly one entry under this policy, naming a position; (b) a **reference input** at this script holds one token of that name; (c) that position's `owner` signs. Inputs at `vesting_hash` whose beneficiary is someone else are ignored. |
| `publish` | The certificate registers a credential (the library's `withdraw_zero.accept_registration`). Deregistration and delegation are refused. |

### Library validators, used unchanged

- **Linear vesting** holds each reward lock. A reward lock is a `VestingDatum`
  with:
  - `beneficiary = Script(ballast)`, so every `Claim` needs Ballast's
    zero-ADA withdrawal in the same transaction;
  - `locker = VerificationKey(sponsor)`;
  - `vesting = [(ADA, reward), (ballast policy, position name, 0)]`. The second
    entry locks nothing. It names the position, inside a datum the library
    forces every continuing output to reproduce exactly, so the link cannot be
    edited after the lock is created;
  - `start_time`, `end_time`, and `recovery_time = end_time + grace`.
- **Settings** holds `pause_protocol: Bool`. Changing it takes a proposal and
  an apply, by the operator's key.

## Transactions

| Transaction | Inputs | Reference inputs | Mint | Outputs | Signed by |
|-------------|--------|------------------|------|---------|-----------|
| Register (once) | payer | | | | payer; certificate: register `Script(ballast)` |
| Open | seed, payer | Settings | `+1` position token | position: deposit + token, `PositionDatum` | owner |
| Fund | sponsor | | | one reward lock per position, at the vesting script | sponsor |
| Claim | reward lock | position | | the unvested remainder, same address and datum (none once fully vested) | owner; withdrawal: 0 ADA from `Script(ballast)` |
| Withdraw | position | | `-1` position token | deposit to the owner | owner |
| Recover | reward lock, after `recovery_time` | | | remainder to the sponsor | sponsor |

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
- **B7 (never the locker).** Ballast approves no transaction that spends a
  vesting UTxO naming it as `locker`, so it can never authorize a `Cancel`.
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
  `recovery_time`.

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
  validator. (devnet "sponsor's recovery refused before the grace period ends,
  by the library")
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
- **Ballast as a locker.** (B7; `refuses_to_act_as_the_locker`)
- **Trapped funds.** No pause, deadline or third party stands between an owner
  and their deposit, or between a depositor with an open position and a vested
  reward. (B6, B8; `withdraw_cannot_be_paused`, `claim_cannot_be_paused`;
  devnet "a paused protocol refuses new deposits")
- **Losing the stake credential.** The script refuses to deregister it, so
  nobody can make every claim fail by removing it.
  (`deregistration_refused`)
- **Malformed locks.** A lock that names no position, or two, is never
  approved; it stays for the sponsor to recover.
  (`claim_refused_when_the_lock_names_no_position`,
  `claim_refused_when_the_lock_names_two_positions`)

### Assumptions / out of scope

- **The sponsor's key creates the locks.** Nothing on-chain checks that a lock
  exists for a position, that it holds the promised reward, or that its
  schedule and grace period are the announced ones. A depositor reads the lock
  before relying on it. A pool-side handler that creates locks on deposit is
  not built.
- **Reward size is the sponsor's decision.** The validator does not compare a
  reward with the deposit it is tied to. A position cannot shrink (it can only
  be spent whole), so the deposit a sponsor saw is the deposit that stays.
- **Unclaimed rewards can be recovered** after the grace period (see *Rules*).
- **Withdrawing before claiming** gives up the vested, unclaimed part.
- **Fees are charged by the transaction builders, not by the validator.**
  `fund` adds an output of 0.5% of the reward tied to positions, and `recover`
  one of 10% of the ADA taken back, both to the operator's address (the key
  that owns the Settings instance). A sponsor who builds their own
  transactions can leave them out. Enforcing the return fee on-chain would
  mean making Ballast the lock's `locker`, which this version refuses (B7).
- **A lock tied to a position of another Ballast instance** (another Settings
  instance, hence another script hash) is a plain script-beneficiary lock of
  that other instance. This script ignores it.
- **Anyone can lock a reward for any position.** It is a gift: only the
  position's owner can claim it.
- **Position address.** `Open` fixes the payment credential, not the stake
  credential: an owner may attach their own stake key to their deposit.
- **Reference inputs and inputs are disjoint** under the current ledger rules.
  If a later protocol version allowed the same UTxO in both, a claim and the
  withdrawal could share one transaction; the claim would still be bounded by
  what had vested by then.
- **The contracts-library is pre-release and not audited.** Ballast inherits
  the vesting validator's own assumptions (its spec, section 7): the claimed
  amount is bounded by the validity range's lower bound, value beyond the
  datum's totals is not schedule-protected, and well-formedness of a lock at
  creation is an off-chain responsibility.
