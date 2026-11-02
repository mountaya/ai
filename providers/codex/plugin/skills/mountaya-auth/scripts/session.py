#!/usr/bin/env python3
"""
session.py: create a Mountaya session token.

Reads MOUNTAYA_SECRET_KEY and MOUNTAYA_PUBLISHABLE_KEY from the environment,
creates a session token (or reuses a cached one that is still valid), and
prints it to stdout.

Usage:
  python3 scripts/session.py
  python3 scripts/session.py --no-cache
  python3 scripts/session.py --help

Environment variables:
  MOUNTAYA_SECRET_KEY        Secret key (sk_...) for session token creation.
  MOUNTAYA_PUBLISHABLE_KEY   Publishable key (pk_...) to bind the token to.
  MOUNTAYA_SESSION_BASE_URL  Override session base URL (default: https://api.mountaya.com).
  MOUNTAYA_CACHE_DIR         Override cache directory (default: ~/.cache/mountaya).

Exit codes:
  0  Success
  1  Missing environment variables
  2  Session token creation failed
"""

import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _mountaya_http import cache_dir, log, require_env_keys, urlopen_with_retry, write_private_file  # noqa: E402

SESSION_BASE_URL = os.environ.get("MOUNTAYA_SESSION_BASE_URL", "https://api.mountaya.com")
SESSION_ENDPOINT = SESSION_BASE_URL.rstrip("/") + "/v1/sessions"
REQUEST_TIMEOUT = 30  # seconds
CACHE_SAFETY_MARGIN = 60  # re-mint if the cached token expires in less than this many seconds
FALLBACK_LIFETIME = 240  # seconds, used when the API returns no parseable expiry

HELP = """\
Usage: python3 scripts/session.py [--no-cache]

Create (or reuse) a Mountaya session token and print it to stdout.

The script exchanges your secret key and publishable key for a short-lived
session token (valid for at most 5 minutes). Tokens are cached on disk per
publishable key and reused until 1 minute before expiry. The token is printed
to stdout with no extra formatting, making it easy to capture in scripts or
subprocesses.

Options:
  --no-cache    Skip the cache and always ask the API for a token.
  --help, -h    Show this help.

Environment variables (required):
  MOUNTAYA_SECRET_KEY        Secret key (sk_...) for session token creation
  MOUNTAYA_PUBLISHABLE_KEY   Publishable key (pk_...) to bind the token to

Environment variables (optional):
  MOUNTAYA_SESSION_BASE_URL  Override session base URL (default: https://api.mountaya.com)
  MOUNTAYA_CACHE_DIR         Override cache directory (default: ~/.cache/mountaya)

Examples:
  # Print a session token (from cache when possible)
  python3 scripts/session.py

  # Capture in a variable
  TOKEN=$(python3 scripts/session.py)

  # Skip the cache
  python3 scripts/session.py --no-cache

Exit codes:
  0  Success
  1  Missing environment variables
  2  Session token creation failed"""


def cache_path(publishable_key):
    """Return the cache file path for this publishable key at the current base URL."""
    # Hash key + base URL so different environments do not collide, and the
    # publishable key is never written in plaintext as a filename.
    digest = hashlib.sha256(f"{SESSION_ENDPOINT}\0{publishable_key}".encode()).hexdigest()[:16]
    return os.path.join(cache_dir(), f"session-{digest}.json")


def read_cached_token(publishable_key):
    """Return a cached token if it's still valid, otherwise None."""
    path = cache_path(publishable_key)
    try:
        with open(path, "r") as f:
            entry = json.load(f)
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return None

    if not isinstance(entry, dict):
        return None

    token = entry.get("token")
    expires_at_epoch = entry.get("expires_at_epoch")
    if not token or not isinstance(expires_at_epoch, (int, float)):
        return None

    if time.time() >= expires_at_epoch - CACHE_SAFETY_MARGIN:
        return None

    return token


def write_cached_token(publishable_key, token, expires_at_iso):
    """Persist token + expiry. Silent on failure (cache is an optimization)."""
    try:
        # Normalize the API's ISO-8601 string into a Unix epoch for cheap comparisons.
        # Accept both "Z" and "+00:00" suffixes.
        iso = expires_at_iso.replace("Z", "+00:00") if expires_at_iso else ""
        expires_at_epoch = datetime.fromisoformat(iso).timestamp() if iso else time.time() + FALLBACK_LIFETIME
    except (AttributeError, TypeError, ValueError):
        expires_at_epoch = time.time() + FALLBACK_LIFETIME

    write_private_file(
        cache_path(publishable_key),
        json.dumps({"token": token, "expires_at_epoch": expires_at_epoch}),
    )


def create_session_token(secret_key, publishable_key):
    """Create and return a (token, expires_at_iso) tuple, or exit with code 2 on failure."""
    log("Creating session token...")
    body = json.dumps({"publishable_key": publishable_key}).encode()
    req = urllib.request.Request(
        SESSION_ENDPOINT,
        data=body,
        headers={
            "X-API-Key": secret_key,
            "Content-Type": "application/json",
        },
        method="POST",
    )

    try:
        with urlopen_with_retry(req, timeout=REQUEST_TIMEOUT) as resp:
            payload = json.loads(resp.read())
    except urllib.error.HTTPError as e:
        error_body = e.read().decode(errors="replace")
        log(f"Error: session token creation failed (HTTP {e.code}).")
        log(error_body)
        sys.exit(2)
    except urllib.error.URLError as e:
        log(f"Error: could not reach session endpoint: {e.reason}")
        sys.exit(2)
    except (TimeoutError, OSError) as e:
        log(f"Error: session endpoint timed out or unreachable: {e}")
        sys.exit(2)
    except json.JSONDecodeError as e:
        log(f"Error: session endpoint returned non-JSON payload: {e}")
        sys.exit(2)

    data = payload.get("data") if isinstance(payload, dict) else None
    token = data.get("token") if isinstance(data, dict) else None
    if not token:
        log("Error: session endpoint response missing data.token.")
        log(json.dumps(payload)[:500])
        sys.exit(2)

    log("Session token created.")
    return token, (data.get("expires_at") if isinstance(data, dict) else None)


def main():
    args = sys.argv[1:]
    if any(a in ("--help", "-h") for a in args):
        print(HELP)
        sys.exit(0)

    use_cache = "--no-cache" not in args

    secret_key, publishable_key = require_env_keys()

    if use_cache:
        cached = read_cached_token(publishable_key)
        if cached:
            log("Using cached session token.")
            print(cached)
            return

    token, expires_at_iso = create_session_token(secret_key, publishable_key)
    if use_cache:
        write_cached_token(publishable_key, token, expires_at_iso)
    print(token)


if __name__ == "__main__":
    main()
