//// The still-there check: what Ballast asks before a reward lock pays out.
////
//// A reward lock names its position in a bundle entry under the Ballast
//// policy with a total of 0, which the library accepts and carries through
//// every continuation (see `ballast/reward_lock`). A claim is approved only
//// while that position is open and its owner signs.

use aiken/collection/list
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use aiken/primitive/bytearray
use ballast/position.{PositionDatum}
use cardano/address.{Script}
use cardano/assets
use cardano/transaction.{InlineDatum, Input}
use contracts_library/vesting/types.{VestingDatum}

/// Length of a position token name: `token_name_from_ref` is a Blake2b-256
/// hash. The sponsor's entry is a 28-byte key hash, so the two never mix.
pub const position_name_length = 32

/// Is the position this lock names still open, and did its owner sign?
///
/// The position must be a **reference** input: a withdrawal spends it and
/// burns its token, after which no UTxO can carry that token again.
///
/// Fails the transaction unless the bundle names exactly one position.
pub fn position_is_live(
  lock: VestingDatum,
  own_hash: ScriptHash,
  reference_inputs: List<Input>,
  extra_signatories: List<VerificationKeyHash>,
) -> Bool {
  expect [entry] = list.filter(
    lock.vesting,
    fn(asset) {
      asset.policy == own_hash && bytearray.length(asset.name) == position_name_length
    },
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
