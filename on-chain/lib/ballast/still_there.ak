//// The still-there check: Ballast as the script beneficiary of a library
//// vesting lock.
////
//// A reward lock is a `contracts_library` linear vesting UTxO whose
//// `beneficiary` is the Ballast script. The library's `Claim` asks only that
//// a withdrawal for that script is present; what the withdrawal approves is
//// decided here. A lock names its position in a bundle entry under the
//// Ballast policy with a total of 0, which the library accepts and carries
//// through every continuation.

use aiken/collection/list
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use ballast/position.{PositionDatum}
use cardano/address.{Script}
use cardano/assets
use cardano/transaction.{InlineDatum, Input, Transaction}
use contracts_library/vesting/types.{VestingDatum}

/// Approve every vesting input of this transaction that relies on Ballast.
///
/// The library warns that one withdrawal satisfies every check for its
/// credential in a transaction, so this walks **all** inputs at the vesting
/// script: each lock with Ballast as beneficiary needs its own live position
/// and that position owner's signature.
///
/// Fails the transaction when a vesting input has no inline `VestingDatum`,
/// or names Ballast as its `locker`: Ballast never approves a recovery.
pub fn validate_claims(
  own_hash: ScriptHash,
  vesting_hash: ScriptHash,
  tx: Transaction,
) -> Bool {
  let Transaction { inputs, reference_inputs, extra_signatories, .. } = tx
  let own = Script(own_hash)
  let vesting = Script(vesting_hash)

  list.all(
    inputs,
    fn(input) {
      if input.output.address.payment_credential == vesting {
        expect InlineDatum(data) = input.output.datum
        expect lock: VestingDatum = data
        expect lock.locker != own
        if lock.beneficiary == own {
          position_is_live(lock, own_hash, reference_inputs, extra_signatories)
        } else {
          True
        }
      } else {
        True
      }
    },
  )
}

/// Is the position this lock names still open, and did its owner sign?
///
/// The position must be a **reference** input: a withdrawal spends it and
/// burns its token, after which no UTxO can carry that token again.
fn position_is_live(
  lock: VestingDatum,
  own_hash: ScriptHash,
  reference_inputs: List<Input>,
  extra_signatories: List<VerificationKeyHash>,
) -> Bool {
  expect [entry] = list.filter(
    lock.vesting,
    fn(asset) { asset.policy == own_hash },
  )

  expect Some(position) = list.find(
    reference_inputs,
    fn(input) {
      input.output.address.payment_credential == Script(own_hash) && assets.quantity_of(
        input.output.value,
        own_hash,
        entry.name,
      ) == 1
    },
  )
  expect InlineDatum(data) = position.output.datum
  expect datum: PositionDatum = data

  list.has(extra_signatories, datum.owner)
}
