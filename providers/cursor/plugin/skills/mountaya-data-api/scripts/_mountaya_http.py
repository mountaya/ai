"""
Shared helpers for the Mountaya skill scripts. Standard library only.

The source of truth is skills/_shared/mountaya_http.py. It is copied verbatim to
<skill>/scripts/_mountaya_http.py for every skill that ships scripts, so each
skill stays installable on its own. Edit the shared file, never a copy.

A script imports it as a sibling:

    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from _mountaya_http import log, require_env_keys, urlopen_with_retry

The explicit sys.path line is what keeps the import working under
`python3 -I`, which does not add the script's directory on its own.

The tests are scripts/http.test.py, run by `mise run ci`.
"""

import email.utils
import io
import json
import math
import os
import random
import re
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

# Retry policy for one call. Every wait comes out of one budget, and an answer's
# Retry-After replaces the drawn backoff. A wait that does not fit what the budget
# has left, its jitter included, is not taken: the call fails with that answer
# instead. A spent monthly allowance names a wait of days, so it always fails at once.
MAX_ATTEMPTS = 4  # the first attempt and three retries at most
RETRY_BUDGET = 60  # seconds, shared by every wait of one call
BACKOFF_BASE = 1  # seconds, doubled per retry, drawn with full jitter
BACKOFF_CAP = 30  # seconds, the longest one drawn wait can be
RETRY_AFTER_JITTER = 1  # seconds, the most added on top of a Retry-After

# Every POST, PATCH and DELETE on the Map Studio API takes an Idempotency-Key except
# these, each safe to repeat without one: postSession answers a repeat from the token
# it already minted, postOrganizationLookup writes nothing, the two collaboration
# signals (postItineraryCollab and postZoneCollab, each at .../collab) restate where
# their sender is, and the Data API's POST carries a query.
WRITE_METHODS = frozenset({"POST", "PATCH", "DELETE"})
UNKEYED_PATHS = ("/v1/sessions", "/v1/organizations/lookup", "/collab", "/graphql")

# The answers worth sending again. A 409 only where its entry is coded
# IDEMPOTENCY_KEY_IN_USE: the first request with that key is still running. A 409 coded
# IDEMPOTENCY_ANSWER_UNAVAILABLE never: the write was made and its answer cannot be
# given again, because it was too large to keep or was a 5xx answered after the write,
# so every repeat is refused alike, and the resource is to be read again. A 412 never:
# the write named a stale ETag, and what it should be now is the caller's to decide.
RETRYABLE_STATUSES = frozenset({429, 502, 503, 504})
IDEMPOTENCY_KEY_IN_USE = "IDEMPOTENCY_KEY_IN_USE"
IDEMPOTENCY_ANSWER_UNAVAILABLE = "IDEMPOTENCY_ANSWER_UNAVAILABLE"
LIMIT_REACHED = "LIMIT_REACHED"

KEYS_URL = "https://app.mountaya.com/organizations"

# Seams for the tests: scripts/http.test.py replaces them with fakes.
_urlopen = urllib.request.urlopen
_sleep = time.sleep
_random = random.SystemRandom()


def log(message):
    """Print a progress or error line to stderr, keeping stdout for the result."""
    print(message, file=sys.stderr)


def takes_idempotency_key(req):
    """Return True when req is a write that declares an Idempotency-Key.

    That is every POST, PATCH and DELETE but the ones UNKEYED_PATHS ends: minting a
    session token, the organization lookup, the two collaboration signals and the
    Data API, which takes no write.
    """
    if req.get_method().upper() not in WRITE_METHODS:
        return False
    path = urllib.parse.urlsplit(req.full_url).path.rstrip("/")
    return not path.endswith(UNKEYED_PATHS)


def parse_retry_after(value, now=None):
    """Return the whole seconds a Retry-After value names, or None.

    The value is read as whole seconds written in digits alone, or as an HTTP date,
    and ignored where it is neither: "1.5", "+30", "1e3" and an ISO 8601 timestamp
    are all None.
    """
    if value is None:
        return None
    value = value.strip()
    if re.fullmatch(r"[0-9]+", value):
        return int(value)
    try:
        when = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError, IndexError):
        return None
    if when is None or when.tzinfo is None:
        return None
    current = time.time() if now is None else now
    return max(0, math.ceil(when.timestamp() - current))


# One member of an RFC 9651 list: a String or a Token, then its parameters.
_SF_MEMBER = re.compile(r'(?:"((?:[^"\\]|\\.)*)"|[A-Za-z*][!#$%&\'*+.^_`|~0-9A-Za-z:/-]*)((?:\s*;\s*[a-z*][a-z0-9_.*-]*(?:=[^;]*)?)*)')
_SF_PARAM = re.compile(r";\s*([a-z*][a-z0-9_.*-]*)(?:=([^;]*))?")


def _structured_list(value):
    """Parse an RFC 9651 list into (name, params) pairs, or return None when it does not parse.

    A member that is a Token rather than a String names no policy, so its name is None.
    """
    members = []
    for raw in value.split(","):
        match = _SF_MEMBER.fullmatch(raw.strip())
        if not match:
            return None
        params = {name: param.strip() for name, param in _SF_PARAM.findall(match.group(2))}
        members.append((match.group(1), params))
    return members


def _whole(value):
    """Return value as an int when it is written in digits alone, and None otherwise."""
    return int(value) if value is not None and re.fullmatch(r"[0-9]+", value) else None


def parse_rate_limit(policy_header, limit_header):
    """Read the RateLimit-Policy and RateLimit fields of an answer.

    The Data API and the Tile API send them on every answer the limits weighed; the
    Map Studio API sends neither. Returns one dict per policy, in the order
    RateLimit-Policy lists them: name ("minute", "month", "address", "member",
    "studio-embedded" or "share"), quota and window
    from RateLimit-Policy, remaining and reset (seconds) from the RateLimit member of
    the same name, None for a figure the answer does not state. A policy whose quota is
    not a whole number is left out, and a field that does not parse is ignored whole.
    """
    if not policy_header:
        return []
    policies = _structured_list(policy_header)
    if policies is None:
        return []
    state = {}
    if limit_header:
        for name, params in _structured_list(limit_header) or []:
            state[name] = params
    result = []
    for name, params in policies:
        quota = _whole(params.get("q"))
        if name is None or quota is None:
            continue
        current = state.get(name, {})
        result.append(
            {
                "name": name,
                "quota": quota,
                "window": _whole(params.get("w")),
                "remaining": _whole(current.get("r")),
                "reset": _whole(current.get("t")),
            }
        )
    return result


def describe_answer(status, headers):
    """Return one line saying what an answer was: status, request id, replay, limits.

    X-Request-Id is on every answer of every surface; it is what to quote when
    reporting a problem.
    """
    request_id = headers.get("X-Request-Id")
    parts = [f"HTTP {status}", f"request id {request_id}" if request_id else "no request id"]
    if (headers.get("Idempotent-Replayed") or "").strip().lower() == "true":
        parts.append("replayed from the first answer to this Idempotency-Key")
    for policy in parse_rate_limit(headers.get("RateLimit-Policy"), headers.get("RateLimit")):
        left = "?" if policy["remaining"] is None else policy["remaining"]
        reset = "" if policy["reset"] is None else f", resets in {policy['reset']}s"
        parts.append(f"rate limit \"{policy['name']}\" {left} of {policy['quota']} left{reset}")
    return ", ".join(parts)


def error_codes(body):
    """Return the extensions.code of every entry of an error envelope, or []."""
    try:
        entries = json.loads(body).get("errors")
    except (AttributeError, TypeError, ValueError):
        return []
    codes = []
    for entry in entries if isinstance(entries, list) else []:
        extensions = entry.get("extensions") if isinstance(entry, dict) else None
        if isinstance(extensions, dict) and isinstance(extensions.get("code"), str):
            codes.append(extensions["code"])
    return codes


def _rereadable(error):
    """Return (an HTTPError equal to error whose body the caller can still read, the body)."""
    try:
        body = error.read() or b""
    except (AttributeError, OSError):
        body = b""
    return urllib.error.HTTPError(error.url, error.code, error.msg, error.headers, io.BytesIO(body)), body


def urlopen_with_retry(req, timeout):
    """urlopen that logs every answer and repeats only what is safe to repeat.

    Every answer is logged on stderr with its X-Request-Id and, where the answer
    carries them, the RateLimit fields; the request's query string is never logged,
    since a credential can ride it. A write that declares an Idempotency-Key gets one
    here, drawn once and sent unchanged on every attempt, so a write whose answer was
    lost is answered from the answer the API stored rather than run again. A 5xx
    answered before the write was made releases the key, so a repeat runs the write;
    one answered after the write was made keeps it, and the repeat is the 409 coded
    IDEMPOTENCY_ANSWER_UNAVAILABLE. Either way the write is made once.

    Repeated: a 429 but a ceiling's; a 502, 503 or 504, or a dropped connection; and a
    409 coded IDEMPOTENCY_KEY_IN_USE on a keyed write. Every request this helper sends
    is a read, a POST that is safe to repeat, or a keyed write, so each of those may be
    sent again. Any other answer is raised at once: a 412, a 500, and a 409 coded
    IDEMPOTENCY_ANSWER_UNAVAILABLE, whose write was made, included. That 409 is logged
    as a write that was made, so the caller reads the resource rather than sending the
    write again under a new key. A 429 coded LIMIT_REACHED is a ceiling of the Map
    Studio API, a count of something held that no wait lifts: it names no Retry-After
    and is raised at once, never waited on, logged with what frees a place.

    A Retry-After on the answer replaces the drawn backoff: the wait is the seconds it
    names plus up to a second of jitter, taken only when that whole wait fits what is
    left of the call's RETRY_BUDGET, so no call waits past it. A longer one is raised
    as it came: on a 429 naming more than the whole budget, that is a spent daily bound
    or, on the Data API and the Tile API, a spent monthly allowance, which lifts at the
    start of the organization's next billing period.

    A 429 from POST /v1/sessions counts refused requests: one that survives the
    schedule means the key pair keeps failing, so read it as a credential problem.

    The HTTPError raised still has its body to read.
    """
    keyed = takes_idempotency_key(req)
    if keyed and not req.has_header("Idempotency-key"):
        req.add_header("Idempotency-Key", str(uuid.uuid4()))
    label = f"{req.get_method()} {urllib.parse.urlsplit(req.full_url).path or '/'}"
    waited = 0.0

    for attempt in range(1, MAX_ATTEMPTS + 1):
        left = MAX_ATTEMPTS - attempt
        try:
            resp = _urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            error, body = _rereadable(e)
            codes = error_codes(body)
            log(f"{label}: {describe_answer(error.code, error.headers)}" + (f", {', '.join(codes)}" if codes else ""))
            in_use = error.code == 409 and keyed and IDEMPOTENCY_KEY_IN_USE in codes
            if error.code == 409 and IDEMPOTENCY_ANSWER_UNAVAILABLE in codes:
                log("Not retrying: the write was made and its answer cannot be given again. Read the resource rather than sending the write again; extensions.metadata names the status it was answered with.")
            ceiling = error.code == 429 and LIMIT_REACHED in codes
            if ceiling:
                log("Not retrying: a ceiling is reached, and no wait lifts it. extensions.metadata names it with what it allows and what is held: free a place, or change the agreement, then send the request again.")
            if (error.code not in RETRYABLE_STATUSES and not in_use) or ceiling:
                raise error from None
            if left == 0:
                log(f"Giving up after {MAX_ATTEMPTS} attempts.")
                raise error from None
            named = parse_retry_after(error.headers.get("Retry-After"))
            if named is not None:
                delay = named + _random.uniform(0, RETRY_AFTER_JITTER)
            else:
                delay = _random.uniform(0, min(BACKOFF_CAP, BACKOFF_BASE * 2 ** (attempt - 1)))
            # The wait is judged whole, its jitter included, so no call waits past its
            # budget: a Retry-After of 60 s with any jitter on top does not fit a minute.
            if delay > RETRY_BUDGET - waited:
                if named is not None and error.code == 429 and named > RETRY_BUDGET:
                    log(f"Not retrying: Retry-After is {named}s, longer than any call waits. That is a spent daily bound, which lifts when the next day begins in UTC, or, on the Data API and the Tile API, a spent monthly allowance, which lifts when the organization's next billing period begins.")
                elif named is not None:
                    log(f"Not retrying: Retry-After is {named}s, a wait of {delay:.1f}s with its jitter, more than the {max(0, RETRY_BUDGET - waited):.1f}s left of this call's {RETRY_BUDGET}s budget.")
                else:
                    log(f"Not retrying: this call's {RETRY_BUDGET}s budget is spent.")
                raise error from None
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            reason = getattr(e, "reason", e)
            log(f"{label}: no answer ({reason}).")
            if left == 0:
                log(f"Giving up after {MAX_ATTEMPTS} attempts.")
                raise
            delay = _random.uniform(0, min(BACKOFF_CAP, BACKOFF_BASE * 2 ** (attempt - 1)))
            if delay > RETRY_BUDGET - waited:
                log(f"Not retrying: this call's {RETRY_BUDGET}s budget is spent.")
                raise
        else:
            log(f"{label}: {describe_answer(resp.status, resp.headers)}")
            return resp
        log(f"Retrying in {delay:.1f}s ({left} attempt(s) left)...")
        _sleep(delay)
        waited += delay

    raise RuntimeError("urlopen_with_retry exhausted without result")


def require_env_keys():
    """Return (secret_key, publishable_key) or exit with code 1."""
    secret_key = os.environ.get("MOUNTAYA_SECRET_KEY", "")
    publishable_key = os.environ.get("MOUNTAYA_PUBLISHABLE_KEY", "")

    missing = []
    if not secret_key:
        missing.append("MOUNTAYA_SECRET_KEY")
    if not publishable_key:
        missing.append("MOUNTAYA_PUBLISHABLE_KEY")

    if missing:
        log(f"Error: missing environment variable(s): {' '.join(missing)}")
        log("Set them with:")
        log('  export MOUNTAYA_SECRET_KEY="sk_..."')
        log('  export MOUNTAYA_PUBLISHABLE_KEY="pk_..."')
        log(f"Create keys at {KEYS_URL} (open your organization, then API keys)")
        sys.exit(1)

    return secret_key, publishable_key


def cache_dir():
    """Return the cache directory (MOUNTAYA_CACHE_DIR, or ~/.cache/mountaya)."""
    return os.environ.get("MOUNTAYA_CACHE_DIR", os.path.join(os.path.expanduser("~"), ".cache", "mountaya"))


def write_private_file(path, text):
    """Write text to path atomically, readable by the owner alone.

    Returns True on success. A cache is an optimization, so a failure is silent.
    """
    directory = os.path.dirname(path)
    try:
        os.makedirs(directory, exist_ok=True)
        os.chmod(directory, stat.S_IRWXU)  # 0o700
    except OSError:
        return False

    try:
        tmp_path = path + ".tmp"
        with open(tmp_path, "w") as f:
            f.write(text)
        os.chmod(tmp_path, stat.S_IRUSR | stat.S_IWUSR)  # 0o600
        os.replace(tmp_path, path)
    except OSError:
        return False

    return True


def auth_session_script(script_file):
    """Return the path of the mountaya-auth session script for a script in another skill.

    Skills are installed side by side, so from <skills>/<skill>/scripts/x.py the
    session script is <skills>/mountaya-auth/scripts/session.py.
    """
    scripts_dir = os.path.dirname(os.path.abspath(script_file))
    skills_dir = os.path.dirname(os.path.dirname(scripts_dir))
    return os.path.join(skills_dir, "mountaya-auth", "scripts", "session.py")


def get_session_token(session_script, skill_name):
    """Return a session token by running the mountaya-auth session script.

    Exits with code 1 when the script is not installed, with the script's own
    exit code when it fails, and with code 2 when it prints no token.
    """
    if not os.path.exists(session_script):
        log(f"Error: session script not found at {session_script}")
        log(f"Ensure the mountaya-auth skill is installed alongside {skill_name}.")
        sys.exit(1)

    try:
        result = subprocess.run(
            [sys.executable, session_script],
            capture_output=True,
            text=True,
        )
    except OSError as e:
        log(f"Error: could not run session script: {e}")
        sys.exit(2)

    if result.returncode != 0:
        if result.stderr:
            sys.stderr.write(result.stderr)
        sys.exit(result.returncode)

    token = result.stdout.strip()
    if not token:
        log("Error: session script returned an empty token.")
        sys.exit(2)

    return token
