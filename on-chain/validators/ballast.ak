//// Ballast: reward campaigns whose rewards vest only while the depositor stays.
////
//// One script, four purposes, one hash:
////
//// - `mint`: the position token. `Open` mints one per position, `Close` burns.
//// - `spend`: a position UTxO. Its owner withdraws the deposit and the token
////   is burned.
//// - `withdraw`: the approval a reward lock asks for. Rewards sit in a
////   `contracts_library` linear vesting lock whose beneficiary and locker are
////   both this script. The library's `Claim` needs this withdrawal, and it is
////   approved only while the position the lock names is open (the still-there
////   check). The library's `Cancel` needs it too, and it is approved only for
////   the sponsor the lock names. Either way the treasury is paid: a tenth of
////   the ada that comes back, and a two-hundredth of what claims take out.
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
use aiken/interval
use aiken/primitive/bytearray
use ballast/position.{Close, MintAction, Open, PositionDatum}
use ballast/reward_lock
use cardano/address.{Credential, Script, VerificationKey}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{
  Certificate, DelegateBlockProduction, DelegateCredential,
  RegisterAndDelegateCredential, RegisterCredential, UnregisterCredential,
}
use cardano/transaction.{
  DatumHash, InlineDatum, Input, NoDatum, Output, OutputReference, Redeemer,
  ScriptPurpose, Spend, Transaction, placeholder,
}
use contracts_library/dao/utils.{token_name_from_ref}
use contracts_library/vesting/linear
use contracts_library/vesting/types.{
  Cancel, Claim, VestedAsset, VestingDatum, VestingRedeemer,
}
use contracts_library/withdraw_zero
use helpers.{
  mock_output_reference, test_settings_policy, test_settings_token_name,
  with_settings,
}
use protocol_settings

/// `vesting_hash` is the script hash of the library's linear vesting
/// validator, whose locks this script is the beneficiary and the locker of.
/// `treasury` is the key both fees are paid to. The settings parameters
/// name the Settings NFT whose `pause_protocol` flag gates `Open`.
validator ballast(
  vesting_hash: ScriptHash,
  treasury: VerificationKeyHash,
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
    reward_lock.validate(own_hash, vesting_hash, treasury, self)
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    withdraw_zero.accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// Every refusal below is an accepted transaction with one thing changed, so a
// test that passes is refusing for the reason its name gives.

const vesting_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const own_hash = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const owner = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const stranger = #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

const sponsor = #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

const treasury = #"ffffffffffffffffffffffffffffffffffffffffffffffffffffffff"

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
    treasury,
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
      mint: assets.from_asset(own_hash, position_name(1), 1),
    },
  )
}

test open_refused_minting_two_tokens() fail {
  run_open(
    Transaction {
      ..open_tx(),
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

test open_refused_with_a_reference_script() fail {
  let carrier = Output {
    ..position_output(0, owner),
    reference_script: Some(vesting_hash),
  }
  run_open(Transaction { ..open_tx(), outputs: [carrier] })
}

test open_refused_with_a_datum_of_another_shape() fail {
  let misshapen = Output {
    ..position_output(0, owner),
    datum: InlineDatum((owner, owner)),
  }
  run_open(Transaction { ..open_tx(), outputs: [misshapen] })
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
    treasury,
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
    treasury,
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

// ---- withdraw: reward locks (the still-there check and the return fee)

const reward = VestedAsset { policy: "", name: "", total: 1_000_000_000 }

/// A vesting lock holding 1,000 ADA.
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

fn sponsor_entry(key: VerificationKeyHash) -> VestedAsset {
  VestedAsset { policy: own_hash, name: key, total: 0 }
}

/// The bundle of a reward lock `sponsor` funded for the position opened from
/// `seed`, in the ascending key order the library asks for.
fn reward_bundle(seed: Int) -> List<VestedAsset> {
  if bytearray.compare(position_name(seed), sponsor) == Less {
    [reward, position_entry(seed), sponsor_entry(sponsor)]
  } else {
    [reward, sponsor_entry(sponsor), position_entry(seed)]
  }
}

/// A reward lock `sponsor` funded for the position opened from `seed`.
fn reward_lock(index: Int, seed: Int) -> Input {
  lock_input(index, Script(own_hash), Script(own_hash), reward_bundle(seed))
}

fn datum_of(lock: Input) -> VestingDatum {
  expect InlineDatum(data) = lock.output.datum
  expect datum: VestingDatum = data
  datum
}

/// The redeemer the vesting validator is given for the lock at `index`.
fn spent_with(
  index: Int,
  action: VestingRedeemer,
) -> Pair<ScriptPurpose, Redeemer> {
  let redeemer: Data = action
  Pair(Spend(mock_output_reference(index)), redeemer)
}

fn run_approval(tx: Transaction) -> Bool {
  ballast.withdraw(
    vesting_hash,
    treasury,
    test_settings_policy,
    test_settings_token_name,
    "",
    Script(own_hash),
    tx,
  )
}

// ---- withdraw, a lock spent with Claim: the still-there check

/// The owner claims a whole 1,000 ADA lock and pays the treasury 5 ADA.
fn claim_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [wallet_input(0), reward_lock(10, 0)],
    reference_inputs: [position_input(5, 0, owner)],
    outputs: [fee_output(5_000_000)],
    redeemers: [spent_with(10, Claim)],
    extra_signatories: [owner],
  }
}

test claim_approved_while_the_position_is_open() {
  run_approval(claim_tx())
}

test claim_cannot_be_paused() {
  let paused = with_settings(placeholder, True).reference_inputs
  run_approval(
    Transaction {
      ..claim_tx(),
      reference_inputs: list.concat(paused, claim_tx().reference_inputs),
    },
  )
}

test claim_refused_after_withdrawing() fail {
  run_approval(Transaction { ..claim_tx(), reference_inputs: [] })
}

test claim_refused_with_another_position() fail {
  run_approval(
    Transaction {
      ..claim_tx(),
      reference_inputs: [position_input(6, 1, owner)],
    },
  )
}

test claim_refused_without_the_owner_signature() fail {
  run_approval(Transaction { ..claim_tx(), extra_signatories: [stranger] })
}

test claim_refused_for_the_sponsor() fail {
  run_approval(Transaction { ..claim_tx(), extra_signatories: [sponsor] })
}

/// A sponsor that owns the position a lock names is a depositor of its own
/// campaign: it claims what vested like anyone else, and nothing is owed,
/// because the return fee is the price of a `Cancel`.
test claim_approved_for_a_sponsor_that_owns_the_position() {
  let lock = reward_lock(10, 0)
  let tx = Transaction {
    ..full_claim_tx(),
    reference_inputs: [position_input(5, 0, sponsor)],
    extra_signatories: [sponsor],
  }
  and {
    linear.validate_claim(datum_of(lock), lock.output, tx),
    run_approval(tx),
  }
}

test claim_refused_when_the_position_is_spent_not_referenced() fail {
  run_approval(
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
  run_approval(Transaction { ..claim_tx(), reference_inputs: [forged] })
}

test claim_refused_with_the_token_outside_the_script() fail {
  let outside = Input {
    output_reference: mock_output_reference(5),
    output: Output {
      ..position_output(0, owner),
      address: address.from_verification_key(owner),
    },
  }
  run_approval(Transaction { ..claim_tx(), reference_inputs: [outside] })
}

test claim_refused_when_a_second_lock_is_not_covered() fail {
  run_approval(
    Transaction {
      ..claim_tx(),
      inputs: [reward_lock(10, 0), reward_lock(11, 1)],
      redeemers: [spent_with(10, Claim), spent_with(11, Claim)],
      outputs: [fee_output(10_000_000)],
    },
  )
}

fn two_claims_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [reward_lock(10, 0), reward_lock(11, 1)],
    reference_inputs: [
      position_input(5, 0, owner),
      position_input(6, 1, stranger),
    ],
    outputs: [fee_output(10_000_000)],
    redeemers: [spent_with(10, Claim), spent_with(11, Claim)],
    extra_signatories: [owner, stranger],
  }
}

test two_locks_claimed_with_both_positions() {
  run_approval(two_claims_tx())
}

test two_locks_refused_when_one_owner_has_not_signed() fail {
  run_approval(Transaction { ..two_claims_tx(), extra_signatories: [owner] })
}

test claim_refused_when_the_lock_names_no_position() fail {
  let unnamed = lock_input(
    10,
    Script(own_hash),
    Script(own_hash),
    [reward, sponsor_entry(sponsor)],
  )
  run_approval(Transaction { ..claim_tx(), inputs: [unnamed] })
}

test claim_refused_when_the_lock_names_two_positions() fail {
  let doubled = lock_input(
    10,
    Script(own_hash),
    Script(own_hash),
    [reward, position_entry(0), position_entry(1), sponsor_entry(sponsor)],
  )
  run_approval(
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

// A sponsor who stays the locker could take the reward back without the fee,
// so such a lock never pays out.
test claim_refused_when_the_sponsor_kept_the_locker_role() fail {
  let fee_free = lock_input(
    10,
    Script(own_hash),
    VerificationKey(sponsor),
    [reward, position_entry(0), sponsor_entry(sponsor)],
  )
  run_approval(Transaction { ..claim_tx(), inputs: [fee_free] })
}

// No token of the Ballast policy can sit in a lock, so the library would hold
// every claim back until the end: a cliff that reads like linear vesting.
test claim_refused_when_a_named_entry_hides_a_cliff() fail {
  let cliff = lock_input(
    10,
    Script(own_hash),
    Script(own_hash),
    [
      reward,
      VestedAsset { ..position_entry(0), total: 1 },
      sponsor_entry(sponsor),
    ],
  )
  run_approval(Transaction { ..claim_tx(), inputs: [cliff] })
}

test refused_when_a_vesting_input_carries_a_datum_hash() fail {
  let lock = reward_lock(10, 0)
  let hashed = Input {
    ..lock,
    output: Output {
      ..lock.output,
      datum: DatumHash(
        #"0000000000000000000000000000000000000000000000000000000000000000",
      ),
    },
  }
  run_approval(Transaction { ..claim_tx(), inputs: [hashed] })
}

test claim_refused_without_a_redeemer_for_the_lock() fail {
  run_approval(Transaction { ..claim_tx(), redeemers: [] })
}

test ignores_locks_that_do_not_name_ballast() {
  let theirs = lock_input(
    10,
    VerificationKey(stranger),
    VerificationKey(sponsor),
    [reward],
  )
  run_approval(Transaction { ..placeholder, inputs: [theirs] })
}

// ---- withdraw, a lock spent with Cancel: the sponsor and the return fee

fn fee_output(lovelace: Int) -> Output {
  Output {
    address: address.from_verification_key(treasury),
    value: assets.from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

/// The sponsor takes back a 1,000 ADA lock and pays the treasury 100 ADA.
fn recovery_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [reward_lock(10, 0)],
    outputs: [fee_output(100_000_000)],
    redeemers: [spent_with(10, Cancel)],
    extra_signatories: [sponsor],
  }
}

test recovery_approved_with_the_sponsor_signature_and_the_fee() {
  run_approval(recovery_tx())
}

test recovery_refused_without_the_fee() fail {
  run_approval(Transaction { ..recovery_tx(), outputs: [] })
}

test recovery_refused_one_lovelace_short() fail {
  run_approval(
    Transaction { ..recovery_tx(), outputs: [fee_output(99_999_999)] },
  )
}

test recovery_approved_with_the_fee_in_two_outputs() {
  run_approval(
    Transaction {
      ..recovery_tx(),
      outputs: [fee_output(60_000_000), fee_output(40_000_000)],
    },
  )
}

test recovery_refused_when_the_fee_goes_elsewhere() fail {
  let elsewhere = Output {
    ..fee_output(100_000_000),
    address: address.from_verification_key(sponsor),
  }
  run_approval(Transaction { ..recovery_tx(), outputs: [elsewhere] })
}

test recovery_refused_when_the_fee_goes_to_a_script_with_the_treasury_hash() fail {
  let lookalike = Output {
    ..fee_output(100_000_000),
    address: address.from_script(treasury),
  }
  run_approval(Transaction { ..recovery_tx(), outputs: [lookalike] })
}

test recovery_refused_when_the_fee_output_carries_a_stake_credential() fail {
  let staked = Output {
    ..fee_output(100_000_000),
    address: address.from_verification_key(treasury)
      |> address.with_delegation_key(sponsor),
  }
  run_approval(Transaction { ..recovery_tx(), outputs: [staked] })
}

test recovery_refused_for_a_stranger() fail {
  run_approval(Transaction { ..recovery_tx(), extra_signatories: [stranger] })
}

test recovery_refused_for_the_position_owner() fail {
  run_approval(Transaction { ..recovery_tx(), extra_signatories: [owner] })
}

test recovery_refused_when_the_lock_names_no_sponsor() fail {
  let unnamed = lock_input(
    10,
    Script(own_hash),
    Script(own_hash),
    [reward, position_entry(0)],
  )
  run_approval(Transaction { ..recovery_tx(), inputs: [unnamed] })
}

test recovery_refused_when_the_sponsor_is_named_under_another_policy() fail {
  let foreign = lock_input(
    10,
    Script(own_hash),
    Script(own_hash),
    [
      reward,
      position_entry(0),
      VestedAsset { policy: vesting_hash, name: sponsor, total: 0 },
    ],
  )
  run_approval(Transaction { ..recovery_tx(), inputs: [foreign] })
}

test recovery_refused_when_the_lock_names_two_sponsors() fail {
  let doubled = lock_input(
    10,
    Script(own_hash),
    Script(own_hash),
    [reward, position_entry(0), sponsor_entry(sponsor), sponsor_entry(stranger)],
  )
  run_approval(
    Transaction {
      ..recovery_tx(),
      inputs: [doubled],
      extra_signatories: [sponsor, stranger],
    },
  )
}

// One fee output must not settle two recoveries.
test two_recoveries_refused_with_the_fee_of_one() fail {
  run_approval(
    Transaction {
      ..recovery_tx(),
      inputs: [reward_lock(10, 0), reward_lock(11, 1)],
      redeemers: [spent_with(10, Cancel), spent_with(11, Cancel)],
    },
  )
}

test two_recoveries_approved_with_the_fee_on_both() {
  run_approval(
    Transaction {
      ..recovery_tx(),
      inputs: [reward_lock(10, 0), reward_lock(11, 1)],
      outputs: [fee_output(200_000_000)],
      redeemers: [spent_with(10, Cancel), spent_with(11, Cancel)],
    },
  )
}

fn claim_and_recovery_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [reward_lock(10, 0), reward_lock(11, 1)],
    reference_inputs: [position_input(5, 0, owner)],
    outputs: [fee_output(105_000_000)],
    redeemers: [spent_with(10, Claim), spent_with(11, Cancel)],
    extra_signatories: [owner, sponsor],
  }
}

test claim_and_recovery_approved_in_one_transaction() {
  run_approval(claim_and_recovery_tx())
}

test claim_and_recovery_refused_when_the_recovery_skips_the_fee() fail {
  // The claim fee alone: 5 of the 105 ADA owed.
  run_approval(
    Transaction { ..claim_and_recovery_tx(), outputs: [fee_output(5_000_000)] },
  )
}

test claim_and_recovery_refused_with_the_return_fee_alone() fail {
  run_approval(
    Transaction {
      ..claim_and_recovery_tx(),
      outputs: [fee_output(100_000_000)],
    },
  )
}

// Ballast holds both roles of a lock or neither: as the locker alone it would
// be asked to return a reward it never guarded.
test recovery_refused_when_ballast_is_only_the_locker() fail {
  let half = lock_input(
    10,
    VerificationKey(stranger),
    Script(own_hash),
    [reward, sponsor_entry(sponsor)],
  )
  run_approval(Transaction { ..recovery_tx(), inputs: [half] })
}

// ---- the library's vesting validator and Ballast on one transaction

/// A claim at half time, as the ledger hands it to both scripts: the
/// library's withdrawal for Ballast, a validity range, and the half that has
/// not vested yet going back to the lock.
fn full_claim_tx() -> Transaction {
  let lock = reward_lock(10, 0)
  Transaction {
    ..claim_tx(),
    outputs: [
      Output { ..lock.output, value: assets.from_lovelace(500_000_000) },
      fee_output(2_500_000),
    ],
    withdrawals: [Pair(Script(own_hash), 0)],
    validity_range: interval.after(50),
  }
}

test claim_passes_the_library_and_ballast_together() {
  let lock = reward_lock(10, 0)
  and {
    linear.validate_claim(datum_of(lock), lock.output, full_claim_tx()),
    run_approval(full_claim_tx()),
  }
}

// ---- withdraw, the claim fee: one part in two hundred of what a claim takes out

test claim_refused_without_the_claim_fee() fail {
  run_approval(Transaction { ..claim_tx(), outputs: [] })
}

test claim_refused_one_lovelace_short_of_the_claim_fee() fail {
  run_approval(Transaction { ..claim_tx(), outputs: [fee_output(4_999_999)] })
}

test claim_refused_when_the_claim_fee_goes_elsewhere() fail {
  let elsewhere = Output {
    ..fee_output(5_000_000),
    address: address.from_verification_key(stranger),
  }
  run_approval(Transaction { ..claim_tx(), outputs: [elsewhere] })
}

test two_claims_refused_with_the_claim_fee_of_one() fail {
  run_approval(
    Transaction { ..two_claims_tx(), outputs: [fee_output(5_000_000)] },
  )
}

// Only what stays at the vesting script is kept; the same datum elsewhere is
// money the claim took out.
test claim_refused_when_the_rest_is_kept_outside_the_vesting_script() fail {
  let lock = reward_lock(10, 0)
  run_approval(
    Transaction {
      ..full_claim_tx(),
      outputs: [
        Output {
          ..lock.output,
          address: address.from_verification_key(stranger),
          value: assets.from_lovelace(500_000_000),
        },
        fee_output(2_500_000),
      ],
    },
  )
}

test claim_fee_owed_only_on_what_leaves_the_lock() {
  // 500 ADA goes back to the lock, so the fee is owed on the other 500.
  run_approval(full_claim_tx())
}

test claim_refused_one_lovelace_short_on_a_partial_claim() fail {
  let lock = reward_lock(10, 0)
  run_approval(
    Transaction {
      ..full_claim_tx(),
      outputs: [
        Output { ..lock.output, value: assets.from_lovelace(500_000_000) },
        fee_output(2_499_999),
      ],
    },
  )
}

// What goes to a lock that names another locker is not kept: that locker
// could take it back with no fee at all.
test claim_refused_when_the_rest_goes_to_a_lock_ballast_does_not_hold() fail {
  let lock = reward_lock(10, 0)
  let theirs = VestingDatum {
    ..datum_of(lock),
    locker: VerificationKey(stranger),
  }
  run_approval(
    Transaction {
      ..full_claim_tx(),
      outputs: [
        Output {
          ..lock.output,
          value: assets.from_lovelace(500_000_000),
          datum: InlineDatum(theirs),
        },
        fee_output(2_500_000),
      ],
    },
  )
}

// Nor is what goes to a lock that pays someone else: they could claim it with
// no Ballast withdrawal and no fee.
test claim_refused_when_the_rest_goes_to_a_lock_that_pays_someone_else() fail {
  let lock = reward_lock(10, 0)
  let theirs = VestingDatum {
    ..datum_of(lock),
    beneficiary: VerificationKey(stranger),
  }
  run_approval(
    Transaction {
      ..full_claim_tx(),
      outputs: [
        Output {
          ..lock.output,
          value: assets.from_lovelace(500_000_000),
          datum: InlineDatum(theirs),
        },
        fee_output(2_500_000),
      ],
    },
  )
}

// A claim of 1,000 and a recovery of 1,000 owe 5 + 100 ADA, with or without
// a new Ballast lock among the outputs.
fn beside_a_new_lock(fee: Int) -> Transaction {
  let lock = reward_lock(10, 0)
  Transaction {
    ..claim_and_recovery_tx(),
    outputs: [
      Output { ..lock.output, value: assets.from_lovelace(2_000_000_000) },
      fee_output(fee),
    ],
  }
}

test claim_and_recovery_approved_beside_a_new_lock() {
  run_approval(beside_a_new_lock(105_000_000))
}

// The new lock cannot stand in for the return fee: the claim fee is never
// negative. A negative claim of 1,000 - 2,000 would cut the 105 to 95.
test recovery_refused_when_a_new_lock_offsets_the_fee() fail {
  run_approval(beside_a_new_lock(95_000_000))
}

test claim_refused_by_the_library_without_the_ballast_withdrawal() fail {
  let lock = reward_lock(10, 0)
  linear.validate_claim(
    datum_of(lock),
    lock.output,
    Transaction { ..full_claim_tx(), withdrawals: [] },
  )
}

// The library lets the claim through after the depositor has left; Ballast is
// what refuses it.
test claim_after_withdrawing_passes_the_library_and_is_refused_by_ballast() {
  let lock = reward_lock(10, 0)
  let left = Transaction { ..full_claim_tx(), reference_inputs: [] }
  linear.validate_claim(datum_of(lock), lock.output, left)
}

test claim_after_withdrawing_refused_by_ballast() fail {
  run_approval(Transaction { ..full_claim_tx(), reference_inputs: [] })
}

/// The sponsor's recovery from `now` on, as the ledger hands it to both.
fn full_recovery_tx(now: Int) -> Transaction {
  Transaction {
    ..recovery_tx(),
    withdrawals: [Pair(Script(own_hash), 0)],
    validity_range: interval.after(now),
  }
}

test recovery_passes_the_library_and_ballast_together() {
  and {
    linear.validate_cancel(datum_of(reward_lock(10, 0)), full_recovery_tx(201)),
    run_approval(full_recovery_tx(201)),
  }
}

test recovery_refused_by_the_library_until_the_grace_period_is_over() fail {
  linear.validate_cancel(datum_of(reward_lock(10, 0)), full_recovery_tx(200))
}

// ---- publish: the stake credential

test registration_accepted() {
  ballast.publish(
    vesting_hash,
    treasury,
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
    treasury,
    test_settings_policy,
    test_settings_token_name,
    "",
    UnregisterCredential { credential: Script(own_hash), refund: Never },
    placeholder,
  )
}

test delegation_refused() fail {
  ballast.publish(
    vesting_hash,
    treasury,
    test_settings_policy,
    test_settings_token_name,
    "",
    DelegateCredential {
      credential: Script(own_hash),
      delegate: DelegateBlockProduction { stake_pool: stranger },
    },
    placeholder,
  )
}

test registration_with_delegation_refused() fail {
  ballast.publish(
    vesting_hash,
    treasury,
    test_settings_policy,
    test_settings_token_name,
    "",
    RegisterAndDelegateCredential {
      credential: Script(own_hash),
      delegate: DelegateBlockProduction { stake_pool: stranger },
      deposit: 2_000_000,
    },
    placeholder,
  )
}
