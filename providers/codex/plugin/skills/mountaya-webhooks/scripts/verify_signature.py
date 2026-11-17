#!/usr/bin/env python3
"""
verify_signature.py: check the Mountaya-Signature header of one webhook delivery.

Reads the endpoint's signing secret from MOUNTAYA_WEBHOOK_SECRET, the request
body exactly as it arrived from a file (or stdin), and the header's value, then
prints whether the delivery verifies and, when it does not, why. It makes no
request and writes no file.

Usage:
  python3 scripts/verify_signature.py BODY_FILE HEADER [--now UNIX_SECONDS]
  python3 scripts/verify_signature.py - HEADER < body.json
  python3 scripts/verify_signature.py --help

Environment variables:
  MOUNTAYA_WEBHOOK_SECRET  The endpoint's signing secret (whsk_...), whole.

Exit codes:
  0  The delivery verifies
  1  Missing environment variable or argument, or a body that cannot be read
  2  The delivery does not verify
"""

import hashlib
import hmac
import os
import re
import sys
import time

# A delivery whose `t` is further than this from the receiver's clock, either way,
# is refused, so a captured delivery cannot be replayed later.
TOLERANCE_SECONDS = 300
SECRET_PREFIX = "whsk_"
SECRET_VARIABLE = "MOUNTAYA_WEBHOOK_SECRET"
HEADER_NAME = "mountaya-signature"
WHOLE_SECONDS = re.compile(r"[0-9]+")
HEX_SIGNATURE = re.compile(r"[0-9a-f]{64}")

HELP = f"""\
Usage: python3 scripts/verify_signature.py BODY_FILE HEADER [--now UNIX_SECONDS]

Check the Mountaya-Signature header of one webhook delivery and print
"valid: <detail>", or "invalid: <reason>: <detail>" where the reason is
header, signature or timestamp.

The signature is the lowercase hexadecimal HMAC-SHA256 of "<t>.<body>",
keyed by the endpoint's whole secret, its whsk_ prefix included, as UTF-8.
The header carries one v1 per secret in force, two during a rotation, and
the delivery verifies when one of them matches and t is within
{TOLERANCE_SECONDS} seconds of the clock.

Arguments:
  BODY_FILE     The request body exactly as it arrived, or - to read it from stdin.
                Never a body parsed and written again: its bytes differ.
  HEADER        The Mountaya-Signature value, t=<unix>,v1=<hex>[,v1=<hex>].

Options:
  --now UNIX_SECONDS  Check t against this instant instead of the clock, such
                      as the moment a captured delivery was received.
  --help, -h          Show this help.

Environment variables (required):
  {SECRET_VARIABLE}  The endpoint's signing secret (whsk_...), whole.
                           Set it in your shell; never paste it in a chat.

Examples:
  python3 scripts/verify_signature.py body.json "t=1763111564,v1=ad18de77..."
  python3 scripts/verify_signature.py - "$SIGNATURE" < body.json

Exit codes:
  0  The delivery verifies
  1  Missing environment variable or argument, or a body that cannot be read
  2  The delivery does not verify"""


def log(message):
    print(message, file=sys.stderr)


def parse_header(value):
    """Return (t, [v1, ...]) from a Mountaya-Signature value, or raise ValueError naming the fault.

    `t` stays the text the header carries, since the signature covers it as sent.
    A scheme other than `t` and `v1` is ignored, so one added later breaks nothing.
    """
    text = value.strip()
    # A header copied whole from a log, "Mountaya-Signature: t=...", is read as its value.
    name, colon, rest = text.partition(":")
    if colon and name.strip().lower() == HEADER_NAME:
        text = rest.strip()
    timestamps = []
    signatures = []
    for part in text.split(","):
        key, equals, item = part.strip().partition("=")
        if not equals:
            raise ValueError(f"{part.strip()!r} is not a key=value pair")
        if key == "t":
            timestamps.append(item)
        elif key == "v1":
            signatures.append(item)
    if len(timestamps) != 1:
        raise ValueError("it carries no t" if not timestamps else "it carries more than one t")
    if not WHOLE_SECONDS.fullmatch(timestamps[0]):
        raise ValueError(f"t is not whole seconds since the epoch: {timestamps[0]!r}")
    if not signatures:
        raise ValueError("it carries no v1")
    for position, signature in enumerate(signatures, start=1):
        if not HEX_SIGNATURE.fullmatch(signature):
            raise ValueError(f"v1 {position} is not 64 lowercase hexadecimal characters: was the header cut when it was copied?")
    return timestamps[0], signatures


def sign(secret, timestamp, body):
    """The lowercase hexadecimal HMAC-SHA256 of `<t>.<body>`, keyed by the whole secret as UTF-8."""
    return hmac.new(secret.encode("utf-8"), timestamp.encode("ascii") + b"." + body, hashlib.sha256).hexdigest()


def mismatch_hints(secret, body):
    """What most often makes a correct delivery fail to verify, where this one shows it."""
    hints = []
    if not secret.startswith(SECRET_PREFIX):
        hints.append(f"the secret does not start with {SECRET_PREFIX}: the key is the whole secret, prefix included")
    if body.endswith(b"\n"):
        hints.append("the body ends with a line break: if the request's did not, save the body without one")
    hints.append("the body must be the bytes as they arrived, never JSON parsed and written again, and the secret this endpoint's")
    return hints


def verify(secret, header, body, now, tolerance=TOLERANCE_SECONDS):
    """Return (valid, reason, detail). reason is None, "header", "signature" or "timestamp".

    The signature is checked before the timestamp, so a "timestamp" refusal says the
    body and the secret are right and only the clock is not.
    """
    try:
        timestamp, signatures = parse_header(header)
    except ValueError as error:
        return False, "header", f"the header does not parse: {error}"

    expected = sign(secret, timestamp, body).encode("ascii")
    # Every v1 is compared, in constant time, whichever matches first.
    matches = [hmac.compare_digest(expected, signature.encode("ascii")) for signature in signatures]
    if not any(matches):
        count = "the v1" if len(signatures) == 1 else f"none of the {len(signatures)} v1"
        verb = "does not match" if len(signatures) == 1 else "matches"
        return False, "signature", f"{count} {verb} the body and the secret; " + "; ".join(mismatch_hints(secret, body))

    skew = now - int(timestamp)
    distance = f"{abs(skew)} s {'before' if skew >= 0 else 'after'} the clock"
    if abs(skew) > tolerance:
        return False, "timestamp", f"t is {distance}, past the {tolerance} s tolerance; the signature itself matches"
    return True, None, f"v1 {matches.index(True) + 1} of {len(signatures)} matches, and t is {distance}"


def parse_arguments(args):
    """Return (body_path, header, now), or exit with code 1 on a usage error."""
    now = None
    positional = []
    index = 0
    while index < len(args):
        arg = args[index]
        if arg == "--now" or arg.startswith("--now="):
            value = arg.partition("=")[2] if "=" in arg else (args[index + 1] if index + 1 < len(args) else "")
            index += 1 if "=" in arg else 2
            if not WHOLE_SECONDS.fullmatch(value):
                log(f"Error: --now takes whole seconds since the epoch, not {value!r}.")
                sys.exit(1)
            now = int(value)
            continue
        if arg.startswith("--"):
            log(f"Error: unknown option {arg}. Run with --help.")
            sys.exit(1)
        positional.append(arg)
        index += 1
    if len(positional) != 2:
        log("Error: give the body file (or -) and the Mountaya-Signature value. Run with --help.")
        sys.exit(1)
    return positional[0], positional[1], now


def read_body(path):
    """Return the body's bytes, unchanged, or exit with code 1."""
    try:
        if path == "-":
            return sys.stdin.buffer.read()
        with open(path, "rb") as file:
            return file.read()
    except OSError as error:
        log(f"Error: cannot read the body from {path}: {error.strerror or error}.")
        sys.exit(1)


def main():
    args = sys.argv[1:]
    if any(arg in ("--help", "-h") for arg in args):
        print(HELP)
        sys.exit(0)

    body_path, header, now = parse_arguments(args)
    # Surrounding whitespace is never part of a secret, and a value read from a file carries a line break.
    secret = os.environ.get(SECRET_VARIABLE, "").strip()
    if not secret:
        log(f"Error: {SECRET_VARIABLE} is not set. Set it to the endpoint's signing secret in your shell; never paste the secret in a chat.")
        sys.exit(1)
    body = read_body(body_path)

    valid, reason, detail = verify(secret, header, body, int(time.time()) if now is None else now)
    if valid:
        print(f"valid: {detail}")
        return
    print(f"invalid: {reason}: {detail}")
    sys.exit(2)


if __name__ == "__main__":
    main()
