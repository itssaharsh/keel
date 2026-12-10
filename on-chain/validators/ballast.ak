//// Ballast: reward campaigns whose rewards vest only while the depositor stays.
////
//// One script, four purposes, one hash:
////
//// - `mint`: the position token. `Open` mints one per position, `Close` burns.
//// - `spend`: a position UTxO. Its owner withdraws the deposit and the token
////   is burned.
//// - `withdraw`: the still-there check. Rewards sit in a `contracts_library`
////   linear vesting lock whose beneficiary is this script; the library's
////   `Claim` needs this withdrawal, and it is approved only while the position
////   the lock names is open.
//// - `publish`: registers the script's stake credential so the withdrawal is
////   legal, using the library's withdraw-0 policy.
////
//// The `contracts_library` Settings instance named by the parameters can pause
//// new deposits. Nothing can pause a withdrawal or a claim.
////
//// The logic lives in `lib/ballast`; this file is a thin wrapper and its
//// tests. See `spec/ballast.md`.

use aiken/collection/list
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use ballast/position.{Close, MintAction, Open, PositionDatum}
use ballast/still_there
use cardano/address.{Credential, Script, VerificationKey}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/dao/utils.{token_name_from_ref}
use contracts_library/vesting/types.{VestedAsset, VestingDatum}
use contracts_library/withdraw_zero
use helpers.{
  mock_output_reference, test_settings_policy, test_settings_token_name,
  with_settings,
}
use protocol_settings

/// `vesting_hash` is the script hash of the library's linear vesting
/// validator, whose locks this script is the beneficiary of. The settings
/// parameters name the Settings NFT whose `pause_protocol` flag gates `Open`.
validator ballast(
  vesting_hash: ScriptHash,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
  mint(redeemer: MintAction, policy_id: PolicyId, self: Transaction) {
    when redeemer is {
      Open { seed } -> {
        let settings = protocol_settings.read(
          self,
          settings_policy,
          settings_token_name,
        )
        !settings.pause_protocol && position.validate_open(
          seed,
          policy_id,
          self,
        )
      }
      Close -> position.validate_close(policy_id, self)
    }
  }

  spend(
    datum: Option<PositionDatum>,
    _redeemer: Data,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(opened) = datum
    position.validate_withdraw(opened, own_ref, self)
  }

  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    still_there.validate_claims(own_hash, vesting_hash, self)
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    withdraw_zero.accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// Every refusal below differs from an accepted transaction in one field, so a
// test that passes is refusing for the reason its name gives.

const vesting_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const own_hash = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const owner = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const stranger = #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

const sponsor = #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

/// The token name of the position opened by spending output `seed`.
fn position_name(seed: Int) -> AssetName {
  token_name_from_ref(mock_output_reference(seed))
}

fn wallet_input(index: Int) -> Input {
  Input {
    output_reference: mock_output_reference(index),
    output: Output {
      address: address.from_verification_key(owner),
      value: assets.from_lovelace(5_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

/// A position: 100 ADA and the position token at this script, owned by `holder`.
fn position_output(seed: Int, holder: VerificationKeyHash) -> Output {
  Output {
    address: address.from_script(own_hash),
    value: assets.from_lovelace(100_000_000)
      |> assets.add(own_hash, position_name(seed), 1),
    datum: InlineDatum(PositionDatum { owner: holder }),
    reference_script: None,
  }
}

fn position_input(index: Int, seed: Int, holder: VerificationKeyHash) -> Input {
  Input {
    output_reference: mock_output_reference(index),
    output: position_output(seed, holder),
  }
}

// ---- mint: Open

fn open_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [wallet_input(0)],
    outputs: [position_output(0, owner)],
    mint: assets.from_asset(own_hash, position_name(0), 1),
    extra_signatories: [owner],
  }
    |> with_settings(False)
}

fn run_open(tx: Transaction) -> Bool {
  ballast.mint(
    vesting_hash,
    test_settings_policy,
    test_settings_token_name,
    Open { seed: mock_output_reference(0) },
    own_hash,
    tx,
  )
}

test open_mints_one_token_into_a_position() {
  run_open(open_tx())
}

test open_refused_without_spending_the_seed() fail {
  run_open(Transaction { ..open_tx(), inputs: [wallet_input(1)] })
}

test open_refused_with_another_token_name() fail {
  run_open(
    Transaction {
      ..open_tx(),
      outputs: [position_output(1, owner)],
      mint: assets.from_asset(own_hash, position_name(1), 1),
    },
  )
}

test open_refused_minting_two_tokens() fail {
  let doubled = Output {
    ..position_output(0, owner),
    value: assets.from_lovelace(100_000_000)
      |> assets.add(own_hash, position_name(0), 2),
  }
  run_open(
    Transaction {
      ..open_tx(),
      outputs: [doubled],
      mint: assets.from_asset(own_hash, position_name(0), 2),
    },
  )
}

test open_refused_minting_a_second_name() fail {
  run_open(
    Transaction {
      ..open_tx(),
      mint: assets.from_asset(own_hash, position_name(0), 1)
        |> assets.add(own_hash, position_name(1), 1),
    },
  )
}

test open_refused_when_the_token_leaves_the_script() fail {
  let escaped = Output {
    ..position_output(0, owner),
    address: address.from_verification_key(owner),
  }
  run_open(Transaction { ..open_tx(), outputs: [escaped] })
}

test open_refused_without_the_owner_signature() fail {
  run_open(Transaction { ..open_tx(), extra_signatories: [stranger] })
}

test open_accepts_a_deposit_of_another_asset() {
  let with_lp_tokens = Output {
    ..position_output(0, owner),
    value: position_output(0, owner).value
      |> assets.add(vesting_hash, "lp", 5_000),
  }
  run_open(Transaction { ..open_tx(), outputs: [with_lp_tokens] })
}

test open_refused_without_an_inline_datum() fail {
  let bare = Output { ..position_output(0, owner), datum: NoDatum }
  run_open(Transaction { ..open_tx(), outputs: [bare] })
}

test open_refused_while_paused() fail {
  run_open(open_tx() |> with_settings(True))
}

test open_refused_without_the_settings_reference() fail {
  run_open(Transaction { ..open_tx(), reference_inputs: [] })
}

// ---- mint: Close

fn run_close(quantity: Int) -> Bool {
  ballast.mint(
    vesting_hash,
    test_settings_policy,
    test_settings_token_name,
    Close,
    own_hash,
    Transaction {
      ..placeholder,
      mint: assets.from_asset(own_hash, position_name(0), quantity),
    },
  )
}

test close_allows_a_burn() {
  run_close(-1)
}

test close_refuses_a_mint() fail {
  run_close(1)
}

// ---- spend: withdraw the deposit

fn withdraw_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [position_input(5, 0, owner)],
    mint: assets.from_asset(own_hash, position_name(0), -1),
    extra_signatories: [owner],
  }
}

fn run_withdraw(datum: Option<PositionDatum>, tx: Transaction) -> Bool {
  ballast.spend(
    vesting_hash,
    test_settings_policy,
    test_settings_token_name,
    datum,
    "",
    mock_output_reference(5),
    tx,
  )
}

test withdraw_returns_the_deposit_and_burns_the_token() {
  run_withdraw(Some(PositionDatum { owner }), withdraw_tx())
}

test withdraw_cannot_be_paused() {
  run_withdraw(
    Some(PositionDatum { owner }),
    withdraw_tx() |> with_settings(True),
  )
}

test withdraw_refused_for_a_stranger() fail {
  run_withdraw(
    Some(PositionDatum { owner }),
    Transaction { ..withdraw_tx(), extra_signatories: [stranger] },
  )
}

test withdraw_refused_without_the_burn() fail {
  run_withdraw(
    Some(PositionDatum { owner }),
    Transaction { ..withdraw_tx(), mint: assets.zero },
  )
}

test withdraw_refused_without_a_datum() fail {
  run_withdraw(None, withdraw_tx())
}

// ---- withdraw: the still-there check

const reward = VestedAsset { policy: "", name: "", total: 1_000_000_000 }

fn lock_input(
  index: Int,
  beneficiary: Credential,
  locker: Credential,
  vesting: List<VestedAsset>,
) -> Input {
  Input {
    output_reference: mock_output_reference(index),
    output: Output {
      address: address.from_script(vesting_hash),
      value: assets.from_lovelace(1_000_000_000),
      datum: InlineDatum(
        VestingDatum {
          beneficiary,
          locker,
          vesting,
          start_time: 0,
          end_time: 100,
          recovery_time: 200,
        },
      ),
      reference_script: None,
    },
  }
}

fn position_entry(seed: Int) -> VestedAsset {
  VestedAsset { policy: own_hash, name: position_name(seed), total: 0 }
}

/// A reward lock the sponsor created for the position opened from `seed`.
fn reward_lock(index: Int, seed: Int) -> Input {
  lock_input(
    index,
    Script(own_hash),
    VerificationKey(sponsor),
    [reward, position_entry(seed)],
  )
}

fn claim_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [reward_lock(10, 0)],
    reference_inputs: [position_input(5, 0, owner)],
    extra_signatories: [owner],
  }
}

fn run_claim(tx: Transaction) -> Bool {
  ballast.withdraw(
    vesting_hash,
    test_settings_policy,
    test_settings_token_name,
    "",
    Script(own_hash),
    tx,
  )
}

test claim_approved_while_the_position_is_open() {
  run_claim(claim_tx())
}

test claim_cannot_be_paused() {
  let paused = with_settings(placeholder, True).reference_inputs
  run_claim(
    Transaction {
      ..claim_tx(),
      reference_inputs: list.concat(paused, claim_tx().reference_inputs),
    },
  )
}

test claim_refused_after_withdrawing() fail {
  run_claim(Transaction { ..claim_tx(), reference_inputs: [] })
}

test claim_refused_with_another_position() fail {
  run_claim(
    Transaction {
      ..claim_tx(),
      reference_inputs: [position_input(6, 1, owner)],
    },
  )
}

test claim_refused_without_the_owner_signature() fail {
  run_claim(Transaction { ..claim_tx(), extra_signatories: [stranger] })
}

test claim_refused_when_the_position_is_spent_not_referenced() fail {
  run_claim(
    Transaction {
      ..claim_tx(),
      inputs: [reward_lock(10, 0), position_input(5, 0, owner)],
      reference_inputs: [],
    },
  )
}

test claim_refused_with_a_position_that_holds_no_token() fail {
  let forged = Input {
    output_reference: mock_output_reference(5),
    output: Output {
      ..position_output(0, owner),
      value: assets.from_lovelace(100_000_000),
    },
  }
  run_claim(Transaction { ..claim_tx(), reference_inputs: [forged] })
}

test claim_refused_with_the_token_outside_the_script() fail {
  let outside = Input {
    output_reference: mock_output_reference(5),
    output: Output {
      ..position_output(0, owner),
      address: address.from_verification_key(owner),
    },
  }
  run_claim(Transaction { ..claim_tx(), reference_inputs: [outside] })
}

test claim_refused_when_a_second_lock_is_not_covered() fail {
  run_claim(
    Transaction {
      ..claim_tx(),
      inputs: [reward_lock(10, 0), reward_lock(11, 1)],
    },
  )
}

test two_locks_claimed_with_both_positions() {
  run_claim(
    Transaction {
      ..placeholder,
      inputs: [reward_lock(10, 0), reward_lock(11, 1)],
      reference_inputs: [
        position_input(5, 0, owner),
        position_input(6, 1, stranger),
      ],
      extra_signatories: [owner, stranger],
    },
  )
}

test two_locks_refused_when_one_owner_has_not_signed() fail {
  run_claim(
    Transaction {
      ..placeholder,
      inputs: [reward_lock(10, 0), reward_lock(11, 1)],
      reference_inputs: [
        position_input(5, 0, owner),
        position_input(6, 1, stranger),
      ],
      extra_signatories: [owner],
    },
  )
}

test claim_refused_when_the_lock_names_no_position() fail {
  let unnamed = lock_input(
    10,
    Script(own_hash),
    VerificationKey(sponsor),
    [reward],
  )
  run_claim(Transaction { ..claim_tx(), inputs: [unnamed] })
}

test claim_refused_when_the_lock_names_two_positions() fail {
  let doubled = lock_input(
    10,
    Script(own_hash),
    VerificationKey(sponsor),
    [reward, position_entry(0), position_entry(1)],
  )
  run_claim(
    Transaction {
      ..claim_tx(),
      inputs: [doubled],
      reference_inputs: [
        position_input(5, 0, owner),
        position_input(6, 1, owner),
      ],
    },
  )
}

test refuses_to_act_as_the_locker() fail {
  let ours = lock_input(
    10,
    VerificationKey(stranger),
    Script(own_hash),
    [reward],
  )
  run_claim(Transaction { ..claim_tx(), inputs: [ours] })
}

test ignores_locks_of_other_beneficiaries() {
  let theirs = lock_input(
    10,
    VerificationKey(stranger),
    VerificationKey(sponsor),
    [reward],
  )
  run_claim(Transaction { ..placeholder, inputs: [theirs] })
}

// ---- publish: the stake credential

test registration_accepted() {
  ballast.publish(
    vesting_hash,
    test_settings_policy,
    test_settings_token_name,
    "",
    RegisterCredential { credential: Script(own_hash), deposit: Never },
    placeholder,
  )
}

test deregistration_refused() fail {
  ballast.publish(
    vesting_hash,
    test_settings_policy,
    test_settings_token_name,
    "",
    UnregisterCredential { credential: Script(own_hash), refund: Never },
    placeholder,
  )
}
