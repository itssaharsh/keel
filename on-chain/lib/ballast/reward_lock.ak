//// Reward locks: what Ballast's withdrawal approves.
////
//// A reward lock is a `contracts_library` linear vesting UTxO that names the
//// Ballast script as both its `beneficiary` and its `locker`. The library
//// asks only that a withdrawal for that script is present, on `Claim` and on
//// `Cancel` alike; what the withdrawal approves is decided here, lock by
//// lock, from the redeemer each lock is spent with:
////
//// - `Claim`: the position the lock names is still open and its owner signs
////   (`ballast/still_there`).
//// - `Cancel`: the sponsor the lock names signs, and a tenth of the ada that
////   comes back is paid to the treasury's key address, with no stake part.
////
//// A lock names both parties in bundle entries under the Ballast policy with
//// a total of 0, which the library accepts and carries through every
//// continuation: the position's token name (32 bytes) and the sponsor's key
//// hash (28 bytes).

use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use aiken/primitive/bytearray
use ballast/still_there
use cardano/address.{Script}
use cardano/assets
use cardano/transaction.{InlineDatum, Output, Spend, Transaction}
use contracts_library/vesting/types.{
  Cancel, Claim, VestingDatum, VestingRedeemer,
}

/// The treasury's share of the ada a sponsor takes back: one part in ten.
pub const return_fee_divisor = 10

/// Length of a verification key hash (Blake2b-224).
const key_hash_length = 28

/// Approve every vesting input of this transaction that relies on Ballast.
///
/// The library warns that one withdrawal satisfies every check for its
/// credential in a transaction, so this walks **all** inputs at the vesting
/// script and the fee is owed on the sum of what they return, not per lock.
///
/// Fails the transaction when a vesting input has no inline `VestingDatum`,
/// or names Ballast in only one of its two roles: such a lock could pay out
/// without the still-there check, or come back without the fee.
pub fn validate(
  own_hash: ScriptHash,
  vesting_hash: ScriptHash,
  treasury: VerificationKeyHash,
  tx: Transaction,
) -> Bool {
  let  
      Transaction {
        inputs,
        reference_inputs,
        outputs,
        redeemers,
        extra_signatories,
        ..
      }
    = tx
  let own = Script(own_hash)
  let vesting = Script(vesting_hash)

  // Ada going back to sponsors, over every lock this transaction cancels.
  let returned = list.foldl(
    inputs,
    0,
    fn(input, returned) {
      if input.output.address.payment_credential == vesting {
        expect InlineDatum(data) = input.output.datum
        expect lock: VestingDatum = data
        if lock.beneficiary == own || lock.locker == own {
          expect lock.beneficiary == own && lock.locker == own
          expect Some(redeemer) = pairs.get_first(
            redeemers,
            Spend(input.output_reference),
          )
          expect action: VestingRedeemer = redeemer
          when action is {
            Claim -> {
              // No token of this policy can sit in a lock, so an entry
              // with a total above 0 would turn the schedule into a cliff.
              expect
                list.all(
                  lock.vesting,
                  fn(asset) { asset.policy != own_hash || asset.total == 0 },
                )
              expect
                still_there.position_is_live(
                  lock,
                  own_hash,
                  reference_inputs,
                  extra_signatories,
                )
              returned
            }
            Cancel -> {
              expect list.has(extra_signatories, sponsor_of(lock, own_hash))
              returned + assets.lovelace_of(input.output.value)
            }
          }
        } else {
          returned
        }
      } else {
        returned
      }
    },
  )

  paid_to(treasury, outputs) * return_fee_divisor >= returned
}

/// The key that funded this lock and may take back what is left of it.
///
/// Fails the transaction unless the bundle names exactly one sponsor.
fn sponsor_of(lock: VestingDatum, own_hash: ScriptHash) -> VerificationKeyHash {
  expect [entry] = list.filter(
    lock.vesting,
    fn(asset) {
      asset.policy == own_hash && bytearray.length(asset.name) == key_hash_length
    },
  )
  entry.name
}

/// Lovelace this transaction pays to the treasury key, over all its outputs.
fn paid_to(treasury: VerificationKeyHash, outputs: List<Output>) -> Int {
  list.foldl(
    outputs,
    0,
    fn(output, paid) {
      // The whole address: a stake part would hand the staking rights of the
      // fee to whoever chose it.
      if output.address == address.from_verification_key(treasury) {
        paid + assets.lovelace_of(output.value)
      } else {
        paid
      }
    },
  )
}
