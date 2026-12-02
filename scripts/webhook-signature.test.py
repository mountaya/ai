#!/usr/bin/env python3
# Fixture tests for the webhook signature check, against the contract's signature vectors.
#
# The check is skills/mountaya-webhooks/scripts/verify_signature.py, and the vectors are the
# ones the public contract publishes (openapi/api/webhooks/signature-vectors.json in
# ../schemas). CI checks this repository out alone, so
# scripts/fixtures/webhook-signature-vectors.json is a copy of them, compared with the
# original wherever ../schemas sits beside this checkout.
#
# The assertions worth keeping in mind:
#   * every vector verifies, or fails for the reason it names, and every signature it
#     lists is recomputed from its secret, `whsk_` included, over `<t>.<body>`;
#   * the tolerance holds either way, and its bound itself is inside it;
#   * a header that does not parse, a secret missing its prefix and a body saved with a
#     stray line break are each reported as what they are;
#   * the command line exits 0, 1 or 2 as its help says, and never prints the secret.
#
# Usage: python3 -I -B scripts/webhook-signature.test.py

import importlib.util
import json
import os
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "skills", "mountaya-webhooks", "scripts", "verify_signature.py")
FIXTURE = os.path.join(ROOT, "scripts", "fixtures", "webhook-signature-vectors.json")
ORIGINAL = os.path.join(os.path.dirname(ROOT), "schemas", "openapi", "api", "webhooks", "signature-vectors.json")
SPEC = importlib.util.spec_from_file_location("verify_signature", SCRIPT)
vs = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(vs)

PASS = 0
FAIL = 0


def report(label, ok, got=None):
    global PASS, FAIL
    if ok:
        PASS += 1
        print(f"  ok   {label}")
    else:
        FAIL += 1
        print(f"  FAIL {label}")
        print(f"       got: {got!r}")


def run(args, secret=None, stdin=b""):
    """Run the script as a user would. Returns (exit code, stdout, stderr)."""
    env = {"PATH": os.environ.get("PATH", "")}
    if secret is not None:
        env[vs.SECRET_VARIABLE] = secret
    done = subprocess.run([sys.executable, "-I", "-B", SCRIPT, *args], input=stdin, capture_output=True, env=env, check=False)
    return done.returncode, done.stdout.decode(), done.stderr.decode()


with open(FIXTURE, "rb") as file:
    raw = file.read()
vectors = json.loads(raw)
cases = {case["name"]: case for case in vectors["cases"]}
VALID = cases["valid"]
T = int(VALID["header"].split(",")[0].removeprefix("t="))
BODY = VALID["body"].encode("utf-8")

print("the fixture")
if os.path.exists(ORIGINAL):
    with open(ORIGINAL, "rb") as file:
        same = file.read() == raw
    report("the copy matches ../schemas byte for byte (copy it again if not)", same, f"cp {ORIGINAL} {FIXTURE}")
else:
    print("  skip ../schemas is not beside this checkout, so the copy is not compared")
report("the vectors name the algorithm the script computes", vectors["algorithm"] == "hmac-sha256", vectors["algorithm"])
report("the vectors' tolerance is the script's", vectors["tolerance_seconds"] == vs.TOLERANCE_SECONDS, vectors["tolerance_seconds"])
report("the vectors cover a delivery that verifies and each reason one does not", {c["expect"].get("reason") for c in cases.values()} == {None, "signature", "timestamp"}, list(cases))

print()
print("sign")
for case in vectors["cases"]:
    t = case["header"].split(",")[0].removeprefix("t=")
    signed = case.get("signed_body", case["body"]).encode("utf-8")
    for entry in case["signatures"]:
        got = vs.sign(entry["secret"], t, signed)
        report(f"{case['name']}: the signature of {entry['secret'][:10]}... is recomputed", got == entry["signature"], got)

print()
print("verify: the vectors")
for case in vectors["cases"]:
    valid, reason, detail = vs.verify(case["secret"], case["header"], case["body"].encode("utf-8"), case["now"])
    expected = case["expect"]
    report(f"{case['name']}: {'verifies' if expected['valid'] else 'is refused for its ' + expected['reason']}", valid == expected["valid"] and reason == expected.get("reason"), (valid, reason, detail))

valid, reason, detail = vs.verify(cases["rotation-previous-secret"]["secret"], cases["rotation-previous-secret"]["header"], BODY, T)
report("during a rotation the previous secret is said to match the second v1", valid and detail.startswith("v1 2 of 2 matches"), detail)
valid, reason, detail = vs.verify(VALID["secret"], VALID["header"], BODY, cases["outside-tolerance"]["now"])
report("a refusal for the timestamp says the signature itself matches", reason == "timestamp" and "signature itself matches" in detail, detail)

print()
print("verify: the tolerance")
for now, expected, label in [
    (T + vs.TOLERANCE_SECONDS, True, "t exactly the tolerance before the clock verifies"),
    (T - vs.TOLERANCE_SECONDS, True, "t exactly the tolerance after the clock verifies"),
    (T - vs.TOLERANCE_SECONDS - 1, False, "t past the tolerance after the clock is refused: the tolerance holds either way"),
    (T, True, "t at the clock verifies"),
]:
    valid, reason, detail = vs.verify(VALID["secret"], VALID["header"], BODY, now)
    report(label, valid == expected and reason == (None if expected else "timestamp"), (valid, reason, detail))

print()
print("verify: what goes wrong")
bare = VALID["secret"].removeprefix(vs.SECRET_PREFIX)
valid, reason, detail = vs.verify(bare, VALID["header"], BODY, VALID["now"])
report("a secret without its whsk_ prefix does not verify", not valid and reason == "signature", (valid, reason))
report("and is named as the likely cause", "does not start with whsk_" in detail, detail)

valid, reason, detail = vs.verify(f"sk_{bare}", VALID["header"], BODY, VALID["now"])
report("a secret key in place of the signing secret, though whsk_ ends the way sk_ begins, is named as the likely cause", not valid and reason == "signature" and "does not start with whsk_" in detail, (valid, reason, detail))

valid, reason, detail = vs.verify(VALID["secret"], VALID["header"], BODY + b"\n", VALID["now"])
report("a body saved with a trailing line break does not verify", not valid and reason == "signature", (valid, reason))
report("and the line break is named as the likely cause, and the prefix is not", "line break" in detail and "does not start with whsk_" not in detail, detail)

reformatted = json.dumps(json.loads(BODY), indent=2).encode("utf-8")
valid, reason, detail = vs.verify(VALID["secret"], VALID["header"], reformatted, VALID["now"])
report("the same event parsed and written again does not verify", not valid and reason == "signature" and "never JSON parsed and written again" in detail, (valid, reason, detail))

signature = VALID["header"].split("v1=")[1]
for header, fragment, label in [
    (f"v1={signature}", "no t", "a header without t"),
    (f"t={T}", "no v1", "a header without v1"),
    (f"t={T},t={T},v1={signature}", "more than one t", "a header with two t"),
    (f"t=2025-11-14T09:12:44Z,v1={signature}", "not whole seconds", "a t that is not whole seconds"),
    (f"t=-{T},v1={signature}", "not whole seconds", "a signed t"),
    (f"t={T},v1={signature[:40]}", "was the header cut", "a v1 cut short"),
    (f"t={T},v1={signature.upper()}", "64 lowercase hexadecimal", "a v1 in capitals"),
    (f"t={T};v1={signature}", "not whole seconds", "a header split by the wrong separator"),
    ("", "not a key=value pair", "an empty header"),
]:
    valid, reason, detail = vs.verify(VALID["secret"], header, BODY, VALID["now"])
    report(f"{label} is refused as a header that does not parse", not valid and reason == "header" and fragment in detail, (valid, reason, detail))

for header, label in [
    (f"Mountaya-Signature: {VALID['header']}", "a header copied whole, its name included, verifies"),
    (f"  {VALID['header']}\n", "a header with surrounding whitespace verifies"),
    (f"t={T}, v1={signature}", "a space after a comma is allowed"),
    (f"t={T},v0=deadbeef,v1={signature}", "a scheme other than v1 is ignored"),
    (f"v1={'0' * 64},t={T},v1={signature}", "t may come after a v1, and a v1 that does not match beside one that does is fine"),
]:
    valid, reason, detail = vs.verify(VALID["secret"], header, BODY, VALID["now"])
    report(label, valid, (valid, reason, detail))

valid, reason, detail = vs.verify(VALID["secret"], f"t=0{T},v1={signature}", BODY, VALID["now"])
report("t is signed as the header carries it, so a leading zero breaks the signature", not valid and reason == "signature", (valid, reason, detail))

print()
print("the command line")
with tempfile.TemporaryDirectory() as scratch:
    body_file = os.path.join(scratch, "body.json")
    with open(body_file, "wb") as file:
        file.write(BODY)
    secret = VALID["secret"]

    code, out, err = run([body_file, VALID["header"], "--now", str(VALID["now"])], secret=secret)
    report("a delivery that verifies exits 0 and prints valid", code == 0 and out.startswith("valid: v1 1 of 1 matches"), (code, out, err))

    code, out, err = run(["-", VALID["header"], f"--now={VALID['now']}"], secret=secret, stdin=BODY)
    report("the body is read from stdin with -, and --now= is read", code == 0 and out.startswith("valid"), (code, out, err))

    tampered = cases["tampered-body"]
    code, out, err = run(["-", tampered["header"], "--now", str(tampered["now"])], secret=secret, stdin=tampered["body"].encode("utf-8"))
    report("a tampered body exits 2 and prints invalid: signature", code == 2 and out.startswith("invalid: signature:"), (code, out, err))

    code, out, err = run([body_file, VALID["header"]], secret=secret)
    report("without --now t is checked against the clock, and a delivery from 2025 is past it", code == 2 and out.startswith("invalid: timestamp:"), (code, out, err))

    code, out, err = run([body_file, "t=abc"], secret=secret)
    report("a header that does not parse exits 2 and prints invalid: header", code == 2 and out.startswith("invalid: header:"), (code, out, err))

    code, out, err = run([body_file, VALID["header"], "--now", str(VALID["now"])], secret=f"  {secret}\n")
    report("a secret read from a file, its line break included, still verifies", code == 0 and out.startswith("valid"), (code, out, err))

    code, out, err = run([body_file, VALID["header"], "--now", str(VALID["now"])])
    report("a missing secret exits 1, names the variable and asks for no secret in the chat", code == 1 and vs.SECRET_VARIABLE in err and "never paste" in err and out == "", (code, out, err))

    code, out, err = run([body_file, VALID["header"], "--now", str(VALID["now"])], secret="")
    report("an empty secret is a missing one", code == 1 and vs.SECRET_VARIABLE in err, (code, out, err))

    code, out, err = run([body_file], secret=secret)
    report("a missing header exits 1", code == 1 and "Run with --help" in err, (code, out, err))

    code, out, err = run([os.path.join(scratch, "missing.json"), VALID["header"]], secret=secret)
    report("a body file that cannot be read exits 1", code == 1 and "cannot read the body" in err, (code, out, err))

    code, out, err = run([body_file, VALID["header"], "--now", "yesterday"], secret=secret)
    report("a --now that is not whole seconds exits 1", code == 1 and "--now" in err, (code, out, err))

    code, out, err = run([body_file, VALID["header"], "--tolerance", "600"], secret=secret)
    report("an unknown option exits 1", code == 1 and "unknown option" in err, (code, out, err))

    code, out, err = run(["--help"])
    report("--help exits 0 and names the variable it reads", code == 0 and vs.SECRET_VARIABLE in out and "Exit codes" in out, (code, out, err))

    leaked = []
    for args, stdin in [
        ([body_file, VALID["header"], "--now", str(VALID["now"])], b""),
        (["-", VALID["header"], "--now", str(VALID["now"])], BODY + b"\n"),
        ([body_file, VALID["header"]], b""),
        ([body_file, "t=1"], b""),
    ]:
        code, out, err = run(args, secret=secret, stdin=stdin)
        if secret in out + err or secret.removeprefix(vs.SECRET_PREFIX) in out + err:
            leaked.append(args)
    report("no outcome prints the secret", leaked == [], leaked)

print()
print(f"{PASS} passed, {FAIL} failed")
sys.exit(0 if FAIL == 0 else 1)
