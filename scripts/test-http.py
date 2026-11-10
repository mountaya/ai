#!/usr/bin/env python3
# Fixture tests for skills/_shared/mountaya_http.py, the helper every skill script
# sends its requests through. Each case drives urlopen_with_retry against a scripted
# sequence of answers, with the clock and the jitter replaced, and asserts what was
# sent, what was waited and what was raised.
#
# The assertions worth keeping in mind:
#   * a write that declares an Idempotency-Key gets one, and every retry sends the
#     same one; postSession, the organization lookup, the collaboration signals and
#     the Data API get none;
#   * a 429, a 502, a 503, a 504 and a 409 coded IDEMPOTENCY_KEY_IN_USE are sent
#     again, a 412, a 500 and every other 4xx never are, a 409 coded
#     IDEMPOTENCY_ANSWER_UNAVAILABLE, whose write was made, least of all, and neither
#     is a 429 coded LIMIT_REACHED, a ceiling no wait lifts;
#   * a Retry-After is waited, plus up to a second of jitter, only while that whole
#     wait fits the call's 60 s budget, so no call waits past a minute and a spent
#     monthly allowance is raised at once;
#   * every answer is logged with its X-Request-Id, and never with its query string.
#
# Usage: python3 -I -B scripts/test-http.py

import contextlib
import email.message
import email.utils
import importlib.util
import io
import os
import sys
import time
import urllib.error
import urllib.request

sys.dont_write_bytecode = True

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPEC = importlib.util.spec_from_file_location("mountaya_http", os.path.join(ROOT, "skills", "_shared", "mountaya_http.py"))
mh = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mh)

PASS = 0
FAIL = 0
API = "https://api.mountaya.com"
REQUEST_ID = "0123456789abcdef0123456789abcdef"


def report(label, ok, got=None):
    global PASS, FAIL
    if ok:
        PASS += 1
        print(f"  ok   {label}")
    else:
        FAIL += 1
        print(f"  FAIL {label}")
        print(f"       got: {got!r}")


def headers(**fields):
    message = email.message.Message()
    message["X-Request-Id"] = REQUEST_ID
    for name, value in fields.items():
        message[name.replace("_", "-")] = value
    return message


def envelope(code):
    return f'{{"errors": [{{"message": "m", "extensions": {{"code": "{code}"}}}}]}}'.encode()


class Answer:
    """A successful answer, as urlopen returns one."""

    def __init__(self, status=200, fields=None, body=b'{"data": {}}'):
        self.status = status
        self.headers = fields if fields is not None else headers()
        self._body = body

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def refusal(status, fields=None, body=None):
    return ("http", status, fields if fields is not None else headers(), body if body is not None else envelope("X"))


class Server:
    """Plays a scripted list of outcomes, one per attempt, and records each request."""

    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.sent = []

    def __call__(self, req, timeout=None):
        self.sent.append({name.lower(): value for name, value in req.header_items()})
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, Answer):
            return outcome
        if outcome[0] == "net":
            raise urllib.error.URLError(outcome[1])
        _, status, fields, body = outcome
        raise urllib.error.HTTPError(req.full_url, status, "refused", fields, io.BytesIO(body))


class Jitter:
    """Stands in for SystemRandom: every draw lands at `fraction` of its range."""

    def __init__(self, fraction):
        self.fraction = fraction

    def uniform(self, low, high):
        return low + (high - low) * self.fraction


def call(outcomes, url=API + "/v1/itineraries", method="POST", fraction=1.0, request_headers=None):
    """Run one urlopen_with_retry call. Returns (server, sleeps, result or exception, log)."""
    server = Server(outcomes)
    sleeps = []
    mh._urlopen = server
    mh._sleep = sleeps.append
    mh._random = Jitter(fraction)
    req = urllib.request.Request(url, data=b"{}" if method != "GET" else None, headers=request_headers or {}, method=method)
    stderr = io.StringIO()
    with contextlib.redirect_stderr(stderr):
        try:
            result = mh.urlopen_with_retry(req, timeout=5)
        except Exception as error:  # noqa: BLE001 - the error is what the case asserts on
            result = error
    return server, sleeps, result, stderr.getvalue()


def key_of(sent):
    return sent.get("idempotency-key")


print("parse_retry_after")
now = time.time()
in_30s = email.utils.formatdate(now + 30, usegmt=True)
for value, expected, label in [
    ("17", 17, "whole seconds are read"),
    ("030", 30, "leading zeros are read as decimal"),
    (in_30s, 30, "an HTTP date is read as the seconds until it"),
    (None, None, "no header is no wait"),
    ("", None, "a blank value is ignored"),
    ("1.5", None, "a fraction is ignored"),
    ("+30", None, "a signed value is ignored"),
    ("1e3", None, "an exponent is ignored"),
    ("0x10", None, "a hexadecimal value is ignored"),
    ("2026-10-23T12:00:00Z", None, "an ISO 8601 timestamp is ignored"),
]:
    got = mh.parse_retry_after(value, now=now)
    report(label, got == expected, got)

print()
print("parse_rate_limit")
got = mh.parse_rate_limit('"minute";q=60;w=60, "month";q=100000;w=2678400', '"minute";r=59;t=42, "month";r=99000;t=86400')
report(
    "the Data API's two policies are read in order",
    got
    == [
        {"name": "minute", "quota": 60, "window": 60, "remaining": 59, "reset": 42},
        {"name": "month", "quota": 100000, "window": 2678400, "remaining": 99000, "reset": 86400},
    ],
    got,
)
got = mh.parse_rate_limit('"share";q=600;w=60', '"share";r=0;t=17')
report("a share-token request reads the share policy", got == [{"name": "share", "quota": 600, "window": 60, "remaining": 0, "reset": 17}], got)
got = mh.parse_rate_limit('"minute";q=60;w=60', '"month";r=1;t=2')
report("a RateLimit member naming no listed policy is left out", got == [{"name": "minute", "quota": 60, "window": 60, "remaining": None, "reset": None}], got)
got = mh.parse_rate_limit('"minute";q=abc;w=60, "month";q=-1;w=60, minute;q=60', None)
report("a policy whose quota is not a whole number, or that is not a String, is left out", got == [], got)
got = mh.parse_rate_limit("minute=60", '"minute";r=1;t=2')
report("a RateLimit-Policy that does not parse is ignored whole", got == [], got)
report("an answer without RateLimit-Policy has no policy", mh.parse_rate_limit(None, '"minute";r=1;t=2') == [])

print()
print("takes_idempotency_key")
for method, url, expected, label in [
    ("POST", API + "/v1/itineraries", True, "a POST that creates takes one"),
    ("PATCH", API + "/v1/itineraries/abc", True, "a PATCH takes one"),
    ("DELETE", API + "/v1/zones/abc", True, "a DELETE takes one"),
    ("GET", API + "/v1/itineraries", False, "a read takes none"),
    ("POST", API + "/v1/sessions", False, "postSession takes none"),
    ("POST", API + "/v1/organizations/lookup", False, "postOrganizationLookup takes none"),
    ("POST", API + "/v1/itineraries/abc/collab", False, "an itinerary's collaboration signal takes none"),
    ("POST", API + "/v1/zones/abc/collab", False, "a zone's collaboration signal takes none"),
    ("POST", API + "/v1/organizations/abc/collaborators", True, "a path that only starts like a signal still takes one"),
    ("POST", "https://data.mountaya.com/graphql", False, "a Data API query takes none"),
]:
    req = urllib.request.Request(url, method=method)
    report(label, mh.takes_idempotency_key(req) == expected)

print()
print("urlopen_with_retry: what is sent")
answer = Answer(fields=headers(RateLimit_Policy='"minute";q=60;w=60', RateLimit='"minute";r=59;t=42'))
server, sleeps, result, logged = call([answer], url="https://data.mountaya.com/graphql?publishable_key=pk_secret")
report("a success is returned as it came", result is answer, result)
report("a success is logged with its request id", REQUEST_ID in logged, logged)
report("a success is logged with its rate-limit state", 'rate limit "minute" 59 of 60 left, resets in 42s' in logged, logged)
report("the query string is never logged", "pk_secret" not in logged and "POST /graphql" in logged, logged)
report("a Data API query carries no Idempotency-Key", key_of(server.sent[0]) is None, server.sent)

server, sleeps, result, logged = call([Answer()], url=API + "/v1/sessions")
report("postSession carries no Idempotency-Key", key_of(server.sent[0]) is None, server.sent)

server, sleeps, result, logged = call([Answer()], url=API + "/v1/zones/abc/collab")
report("a collaboration signal carries no Idempotency-Key", key_of(server.sent[0]) is None, server.sent)

server, sleeps, result, logged = call([Answer(status=201)])
key = key_of(server.sent[0])
report("a write carries an Idempotency-Key", isinstance(key, str) and len(key) == 36, server.sent)

server, sleeps, result, logged = call([Answer(status=200, fields=headers(Idempotent_Replayed="true"))])
report("a replayed answer is logged as one", "replayed" in logged, logged)

server, sleeps, result, logged = call([refusal(502), Answer(status=201)], request_headers={"Idempotency-Key": "caller-key"})
report("a key the caller set is kept on every attempt", [key_of(s) for s in server.sent] == ["caller-key", "caller-key"], server.sent)

print()
print("urlopen_with_retry: what is repeated")
server, sleeps, result, logged = call([refusal(502), refusal(504), Answer(status=201)])
keys = [key_of(s) for s in server.sent]
report("a keyed write is repeated on 502 and 504", isinstance(result, Answer) and len(server.sent) == 3, result)
report("every attempt of a write sends the same Idempotency-Key", keys[0] is not None and len(set(keys)) == 1, keys)
report("an error answer is logged with its request id", logged.count(REQUEST_ID) == 3, logged)

server, sleeps, result, logged = call([refusal(409, body=envelope("IDEMPOTENCY_KEY_IN_USE"), fields=headers(Retry_After="1")), Answer(status=201)])
report("a 409 coded IDEMPOTENCY_KEY_IN_USE is repeated after its Retry-After", isinstance(result, Answer) and sleeps == [2.0], (result, sleeps))
report("the repeat carries the same Idempotency-Key", len({key_of(s) for s in server.sent}) == 1, server.sent)

server, sleeps, result, logged = call([("net", "connection reset"), Answer(status=201)])
report("a dropped connection on a keyed write is repeated", isinstance(result, Answer) and len({key_of(s) for s in server.sent}) == 1, (result, server.sent))

server, sleeps, result, logged = call([refusal(504), Answer()], method="GET", url=API + "/v1/itineraries", fraction=0.5)
report("a 504 on a read is repeated after a drawn backoff", isinstance(result, Answer) and sleeps == [0.5], (result, sleeps))

server, sleeps, result, logged = call([refusal(429, fields=headers(Retry_After="17")), Answer()], url="https://data.mountaya.com/graphql", fraction=0.25)
report("a 429 is repeated after Retry-After plus jitter", isinstance(result, Answer) and sleeps == [17.25], (result, sleeps))

server, sleeps, result, logged = call([refusal(429, fields=headers(Retry_After="60")), Answer()], url="https://data.mountaya.com/graphql", fraction=0.0)
report("a Retry-After of 60 s is waited when its jitter draws nothing", isinstance(result, Answer) and sleeps == [60.0], (result, sleeps))

server, sleeps, result, logged = call([refusal(429, fields=headers(Retry_After="59")), Answer()], url="https://data.mountaya.com/graphql")
report("a Retry-After of 59 s is waited with its whole second of jitter", isinstance(result, Answer) and sleeps == [60.0], (result, sleeps))

server, sleeps, result, logged = call([refusal(503, fields=headers(Retry_After="5")), Answer()], method="GET", url=API + "/v1/itineraries")
report("a 503 is repeated after its Retry-After", isinstance(result, Answer) and sleeps == [6.0], (result, sleeps))

print()
print("urlopen_with_retry: what is raised")
server, sleeps, result, logged = call([refusal(429, fields=headers(Retry_After="61"))], url="https://data.mountaya.com/graphql")
report("a 429 naming 61 s is raised without waiting", isinstance(result, urllib.error.HTTPError) and result.code == 429 and sleeps == [], (result, sleeps))
report("a long 429 is reported as a spent monthly allowance", "monthly allowance" in logged, logged)
report("a spent monthly allowance is said to lift with the next billing period", "next billing period" in logged and "next month" not in logged, logged)

server, sleeps, result, logged = call([refusal(429, fields=headers(Retry_After="2592000"))], url="https://data.mountaya.com/graphql")
report("a spent monthly allowance is raised at once", isinstance(result, urllib.error.HTTPError) and len(server.sent) == 1 and sleeps == [], (result, sleeps))

server, sleeps, result, logged = call([refusal(503, fields=headers(Retry_After="61"))], method="GET", url=API + "/v1/itineraries")
report("a 503 naming 61 s is raised without waiting", isinstance(result, urllib.error.HTTPError) and result.code == 503 and sleeps == [], (result, sleeps))

server, sleeps, result, logged = call([refusal(429, fields=headers(Retry_After="40")), refusal(429, fields=headers(Retry_After="30"))], url="https://data.mountaya.com/graphql", fraction=0.0)
report("a wait that does not fit what the budget has left is not taken", isinstance(result, urllib.error.HTTPError) and sleeps == [40.0] and len(server.sent) == 2, (result, sleeps))

server, sleeps, result, logged = call([refusal(429, fields=headers(Retry_After="60"))], url="https://data.mountaya.com/graphql", fraction=0.5)
report("a Retry-After of 60 s is not waited once its jitter takes the wait past the budget", isinstance(result, urllib.error.HTTPError) and result.code == 429 and sleeps == [] and len(server.sent) == 1, (result, sleeps))
report("a wait refused for its jitter is reported with the whole wait", "60.5s" in logged and "monthly allowance" not in logged, logged)

server, sleeps, result, logged = call([refusal(503, fields=headers(Retry_After="40")), refusal(503, fields=headers(Retry_After="19")), Answer()], method="GET", url=API + "/v1/itineraries", fraction=0.5)
report("waits whose jitter fills the budget exactly are taken", isinstance(result, Answer) and sleeps == [40.5, 19.5] and sum(sleeps) == mh.RETRY_BUDGET, (result, sleeps))

server, sleeps, result, logged = call([refusal(503, fields=headers(Retry_After="40")), refusal(503, fields=headers(Retry_After="20"))], method="GET", url=API + "/v1/itineraries", fraction=0.5)
report("the jitter already waited counts against what the budget has left", isinstance(result, urllib.error.HTTPError) and sleeps == [40.5] and len(server.sent) == 2, (result, sleeps))

for status, code, label in [
    (412, "PRECONDITION_FAILED", "a 412 is never repeated"),
    (409, "CONFLICT", "a 409 for any other conflict is not repeated"),
    (409, "IDEMPOTENCY_ANSWER_UNAVAILABLE", "a 409 coded IDEMPOTENCY_ANSWER_UNAVAILABLE, whose write was made, is not repeated"),
    (400, "VALIDATION_FAILED", "a 400 is not repeated"),
    (401, "UNAUTHORIZED", "a 401 is not repeated"),
    (500, "INTERNAL_ERROR", "a 500 is not repeated"),
]:
    server, sleeps, result, logged = call([refusal(status, body=envelope(code))])
    report(label, isinstance(result, urllib.error.HTTPError) and result.code == status and len(server.sent) == 1 and sleeps == [], (result, len(server.sent)))

server, sleeps, result, logged = call([refusal(429, body=envelope("LIMIT_REACHED")), Answer(status=201)])
report("a 429 coded LIMIT_REACHED, a ceiling, is raised at once and never waited on", isinstance(result, urllib.error.HTTPError) and result.code == 429 and len(server.sent) == 1 and sleeps == [], (result, len(server.sent), sleeps))
report("a ceiling is logged as one no wait lifts", "no wait lifts it" in logged and "Retrying" not in logged, logged)

server, sleeps, result, logged = call([refusal(429, body=envelope("LIMIT_REACHED"), fields=headers(Retry_After="1")), Answer(status=201)], method="GET", url=API + "/v1/itineraries")
report("a ceiling is not repeated even where a Retry-After rides it", isinstance(result, urllib.error.HTTPError) and result.code == 429 and len(server.sent) == 1 and sleeps == [], (result, len(server.sent), sleeps))

server, sleeps, result, logged = call([refusal(429, body=envelope("TOO_MANY_REQUESTS"), fields=headers(Retry_After="3")), Answer(status=201)], fraction=0.0)
report("a 429 coded anything but LIMIT_REACHED is still repeated", isinstance(result, Answer) and sleeps == [3.0] and len(server.sent) == 2, (result, sleeps))

server, sleeps, result, logged = call([refusal(409, body=envelope("IDEMPOTENCY_ANSWER_UNAVAILABLE"))])
report("a 409 coded IDEMPOTENCY_ANSWER_UNAVAILABLE is logged as a write that was made", "the write was made" in logged and "Read the resource" in logged, logged)

server, sleeps, result, logged = call([refusal(409, body=envelope("CONFLICT"))])
report("any other 409 is not logged as a write that was made", "the write was made" not in logged, logged)

server, sleeps, result, logged = call([refusal(502), refusal(409, body=envelope("IDEMPOTENCY_ANSWER_UNAVAILABLE"))])
keys = [key_of(s) for s in server.sent]
report(
    "a 502 after the write was made is repeated once, and its 409 raised at once",
    isinstance(result, urllib.error.HTTPError) and result.code == 409 and len(server.sent) == 2 and len(sleeps) == 1,
    (result, server.sent, sleeps),
)
report("that repeat carries the first attempt's Idempotency-Key", keys[0] is not None and len(set(keys)) == 1, keys)

server, sleeps, result, logged = call([refusal(409, body=envelope("IDEMPOTENCY_KEY_IN_USE"))], url=API + "/v1/sessions")
report("IDEMPOTENCY_KEY_IN_USE is not repeated on a request that sent no key", isinstance(result, urllib.error.HTTPError) and len(server.sent) == 1, result)

server, sleeps, result, logged = call([refusal(502)] * mh.MAX_ATTEMPTS)
report("the call gives up after MAX_ATTEMPTS", isinstance(result, urllib.error.HTTPError) and len(server.sent) == mh.MAX_ATTEMPTS and len(sleeps) == mh.MAX_ATTEMPTS - 1, (result, sleeps))

server, sleeps, result, logged = call([refusal(400, body=envelope("VALIDATION_FAILED"))])
body = result.read() if isinstance(result, urllib.error.HTTPError) else b""
report("the raised error's body can still be read", b"VALIDATION_FAILED" in body, body)
report("the raised error's code is logged beside its request id", "VALIDATION_FAILED" in logged and REQUEST_ID in logged, logged)

print()
print(f"{PASS} passed, {FAIL} failed")
sys.exit(0 if FAIL == 0 else 1)
