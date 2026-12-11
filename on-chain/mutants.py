#!/usr/bin/env python3
"""Mutation check for the tests of the Ballast validator.

Each mutant removes or weakens one rule of the validator. It is caught when
the code still compiles and at least one test fails. A mutant that survives
is a rule no test depends on.

Run from on-chain/ with `just mutants` (a few minutes: one `aiken check` per
mutant, each in a scratch copy). Exits non-zero if a mutant survives, does
not compile, or names code that is no longer there.
"""

import pathlib
import shutil
import subprocess
import sys
import tempfile

LOCK = "lib/ballast/reward_lock.ak"
STILL = "lib/ballast/still_there.ak"
POSITION = "lib/ballast/position.ak"
VALIDATOR = "validators/ballast.ak"

# (the rule removed, file, the code as written, the code without the rule)
MUTANTS = [
    ("open: the pause flag", VALIDATOR,
     "!settings.pause_protocol && position.validate_open(", "position.validate_open("),
    ("open: the token is named after the seed", POSITION,
     "expect minted_name == name", "expect True"),
    ("open: one token", POSITION,
     "expect minted_quantity == 1", "expect True"),
    ("open: the seed is spent", POSITION,
     "expect list.any(inputs, fn(input) { input.output_reference == seed })", "expect True"),
    ("open: the token lands at the script", POSITION,
     "expect position.address.payment_credential == Script(policy_id)", "expect True"),
    ("open: no reference script", POSITION,
     "expect position.reference_script == None", "expect True"),
    ("open: the owner signs", POSITION,
     "list.has(extra_signatories, datum.owner)\n}\n\n/// Full validation of `Close`",
     "True\n}\n\n/// Full validation of `Close`"),
    ("close: burn only", POSITION,
     "quantity < 0", "True"),
    ("withdraw the deposit: the owner signs", POSITION,
     "expect list.has(extra_signatories, datum.owner)", "expect True"),
    ("withdraw the deposit: the token is burned", POSITION,
     "assets.quantity_of(mint, own_hash, name) == -quantity", "True"),
    ("lock: both roles or neither", LOCK,
     "expect lock.beneficiary == own && lock.locker == own", "expect True"),
    ("lock: a lock that names Ballast as locker only is judged", LOCK,
     "if lock.beneficiary == own || lock.locker == own {", "if lock.beneficiary == own {"),
    ("lock: a lock that names Ballast as beneficiary only is judged", LOCK,
     "if lock.beneficiary == own || lock.locker == own {", "if lock.locker == own {"),
    ("lock: only inputs at the vesting script are locks", LOCK,
     "if input.output.address.payment_credential == vesting {",
     "if input.output.address.payment_credential != own {"),
    ("claim: no naming entry hides a cliff", LOCK,
     "fn(asset) { asset.policy != own_hash || asset.total == 0 },", "fn(_asset) { True },"),
    ("claim: the position entry is the 32-byte one", STILL,
     "asset.policy == own_hash && bytearray.length(asset.name) == position_name_length",
     "asset.policy == own_hash"),
    ("claim: the position is at the script", STILL,
     "input.output.address.payment_credential == Script(own_hash) && assets.quantity_of(",
     "assets.quantity_of("),
    ("claim: the position holds its token", STILL,
     ") == 1", ") >= 0"),
    ("claim: the owner signs", STILL,
     "list.has(extra_signatories, datum.owner)", "True"),
    ("recovery: the sponsor signs", LOCK,
     "expect list.has(extra_signatories, sponsor_of(lock, own_hash))", "expect True"),
    ("recovery: the sponsor entry is the 28-byte one", LOCK,
     "asset.policy == own_hash && bytearray.length(asset.name) == key_hash_length",
     "asset.policy == own_hash"),
    ("recovery: the sponsor entry is under the Ballast policy", LOCK,
     "asset.policy == own_hash && bytearray.length(asset.name) == key_hash_length",
     "bytearray.length(asset.name) == key_hash_length"),
    ("fee: owed on what a cancelled lock holds", LOCK,
     "returned + assets.lovelace_of(input.output.value)", "returned"),
    ("fee: owed at all", LOCK,
     "paid_to(treasury, outputs) * return_fee_divisor * claim_fee_divisor >= returned * claim_fee_divisor + claimed * return_fee_divisor", "True"),
    ("fee: to the last lovelace", LOCK,
     "paid_to(treasury, outputs) * return_fee_divisor * claim_fee_divisor >=",
     "paid_to(treasury, outputs) * return_fee_divisor * claim_fee_divisor + 2000 >="),
    ("claim fee: owed at all", LOCK,
     "returned * claim_fee_divisor + claimed * return_fee_divisor", "returned * claim_fee_divisor"),
    ("claim fee: one part in two hundred, not less", LOCK,
     "pub const claim_fee_divisor = 200", "pub const claim_fee_divisor = 201"),
    ("claim fee: owed on what a claimed lock holds", LOCK,
     "(returned, claimed_in + assets.lovelace_of(input.output.value))", "(returned, claimed_in)"),
    ("claim fee: summed over every claimed lock", LOCK,
     "(returned, claimed_in + assets.lovelace_of(input.output.value))",
     "(returned, assets.lovelace_of(input.output.value))"),
    ("claim fee: only Ballast locks count as kept", LOCK,
     "if data is lock: VestingDatum {\n        lock.beneficiary == own && lock.locker == own\n      }",
     "if data is _lock: VestingDatum {\n        True\n      }"),
    ("claim fee: only locks that pay Ballast count as kept", LOCK,
     "lock.beneficiary == own && lock.locker == own", "lock.locker == own"),
    ("claim fee: only locks Ballast is the locker of count as kept", LOCK,
     "lock.beneficiary == own && lock.locker == own", "lock.beneficiary == own"),
    ("claim fee: only what stays at the vesting script is kept", LOCK,
     "if output.address.payment_credential == vesting && is_ballast_lock(",
     "if is_ballast_lock("),
    ("claim fee: never below zero", LOCK,
     "    if kept >= claimed_in {\n      0\n    } else {\n      claimed_in - kept\n    }",
     "    claimed_in - kept"),
    ("fee: a tenth, not less", LOCK,
     "pub const return_fee_divisor = 10", "pub const return_fee_divisor = 11"),
    ("fee: summed over every cancelled lock", LOCK,
     "returned + assets.lovelace_of(input.output.value)",
     "assets.lovelace_of(input.output.value)"),
    ("fee: paid to the treasury key", LOCK,
     "if output.address == address.from_verification_key(treasury) {", "if True {"),
    ("fee: paid to the bare key, no stake part", LOCK,
     "if output.address == address.from_verification_key(treasury) {",
     "if output.address.payment_credential == address.from_verification_key(treasury).payment_credential {"),
    ("publish: registration only", VALIDATOR,
     "withdraw_zero.accept_registration(certificate)", "True"),
]


def main() -> int:
    source = pathlib.Path(__file__).resolve().parent
    problems = []
    for rule, file, written, mutated in MUTANTS:
        with tempfile.TemporaryDirectory() as scratch:
            copy = pathlib.Path(scratch) / "on-chain"
            shutil.copytree(source, copy)
            code = (copy / file).read_text()
            if written not in code:
                print(f"GONE      {rule}")
                problems.append(rule)
                continue
            (copy / file).write_text(code.replace(written, mutated, 1))
            run = subprocess.run(["aiken", "check"], cwd=copy, capture_output=True, text=True)
            failing = (run.stdout + run.stderr).count('"status": "fail"')
        if failing > 0:
            print(f"caught    {rule} ({failing} failing)")
        else:
            print(f"{'SURVIVED' if run.returncode == 0 else 'NO BUILD'}  {rule}")
            problems.append(rule)
    print(f"{len(MUTANTS) - len(problems)} of {len(MUTANTS)} mutants caught")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
