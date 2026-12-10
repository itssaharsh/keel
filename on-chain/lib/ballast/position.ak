//// Ballast positions: a depositor's open deposit, identified by a token.
////
//// A position is a UTxO at the Ballast script holding the deposit (ada, or any
//// other assets, such as a pool's LP tokens) and exactly one position token. The token's name is derived from an output reference
//// consumed when the position opens, so a name is used once and never again.
//// Leaving burns the token; a reward lock that names it can then never be
//// claimed (see `ballast/still_there`).

use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{InlineDatum, OutputReference, Transaction}
use contracts_library/dao/utils.{token_name_from_ref}

/// State of an open position. The owner is the only one who may claim
/// rewards against it or withdraw the deposit.
pub type PositionDatum {
  owner: VerificationKeyHash,
}

/// Actions on the position token.
pub type MintAction {
  /// Open a position: mint its token, named after the consumed `seed`.
  Open { seed: OutputReference }
  /// Burn position tokens. Minting under this action is refused.
  Close
}

/// Full validation of `Open`.
///
/// Fails the transaction unless exactly one token is minted under
/// `policy_id`, it is named after `seed`, `seed` is spent here, and the token
/// lands in a single output at the Ballast script that carries an inline
/// `PositionDatum`. Everything else in that output is the deposit. The owner
/// must sign.
pub fn validate_open(
  seed: OutputReference,
  policy_id: PolicyId,
  tx: Transaction,
) -> Bool {
  let Transaction { inputs, outputs, mint, extra_signatories, .. } = tx
  let name = token_name_from_ref(seed)

  // One token, named after the seed. The library helper only hashes the
  // reference, so the two checks it asks of its caller follow.
  expect [Pair(minted_name, minted_quantity)] = mint
    |> assets.tokens(policy_id)
    |> dict.to_pairs()
  expect minted_name == name
  expect minted_quantity == 1
  expect list.any(inputs, fn(input) { input.output_reference == seed })

  // The token sits in one output, and that output is a position.
  expect [position] = list.filter(
    outputs,
    fn(output) { assets.quantity_of(output.value, policy_id, name) > 0 },
  )
  expect position.address.payment_credential == Script(policy_id)
  expect position.reference_script == None
  expect InlineDatum(data) = position.datum
  expect datum: PositionDatum = data

  // What else the output holds is the deposit: ada, a pool's LP tokens, any
  // receipt token. Ballast does not value it; the sponsor who rewards it does.
  // Nobody can open a position in someone else's name.
  list.has(extra_signatories, datum.owner)
}

/// Full validation of `Close`: burn only.
pub fn validate_close(policy_id: PolicyId, tx: Transaction) -> Bool {
  tx.mint
    |> assets.tokens(policy_id)
    |> dict.to_pairs()
    |> list.all(
        fn(minted) {
          let Pair(_, quantity) = minted
          quantity < 0
        },
      )
}

/// Full validation of a withdrawal: the owner signs and every position token
/// held by the spent UTxO is burned in this transaction.
///
/// > [!CAUTION]
/// > `datum` must be the decoded datum of the input at `own_ref`; the
/// > validator passes it straight from the ledger.
pub fn validate_withdraw(
  datum: PositionDatum,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  let Transaction { inputs, mint, extra_signatories, .. } = tx

  expect list.has(extra_signatories, datum.owner)

  expect Some(own_input) = list.find(
    inputs,
    fn(input) { input.output_reference == own_ref },
  )
  expect Script(own_hash) = own_input.output.address.payment_credential

  // Leaving burns the token, so no later claim can point at this position.
  own_input.output.value
    |> assets.tokens(own_hash)
    |> dict.to_pairs()
    |> list.all(
        fn(held) {
          let Pair(name, quantity) = held
          assets.quantity_of(mint, own_hash, name) == -quantity
        },
      )
}
