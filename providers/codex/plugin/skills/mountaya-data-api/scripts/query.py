#!/usr/bin/env python3
"""
query.py: authenticated query to the Mountaya Data API.

Authenticates via the mountaya-auth session script, then sends a GraphQL
query to the Data API.

Depends on the mountaya-auth skill being installed beside this one: the
session token comes from ../mountaya-auth/scripts/session.py, resolved from
this file's own location.

Usage:
  python3 scripts/query.py '<graphql-query>'
  python3 scripts/query.py --file path/to/query.graphql
  cat query.graphql | python3 scripts/query.py -
  python3 scripts/query.py --help

Environment variables:
  MOUNTAYA_SECRET_KEY        Secret key (sk_...) for session token creation.
  MOUNTAYA_PUBLISHABLE_KEY   Publishable key (pk_...) with the data scope.
  MOUNTAYA_SESSION_BASE_URL  Override session base URL (default: https://api.mountaya.com).
  MOUNTAYA_DATA_BASE_URL     Override Data API base URL (default: https://data.mountaya.com).

Exit codes:
  0  Success
  1  Missing environment variables, query argument, session script, or file read error
  2  Session token creation failed
  3  GraphQL query failed (HTTP error, network error, or top-level errors in response)
"""

import json
import os
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _mountaya_http import (  # noqa: E402
    auth_session_script,
    get_session_token,
    log,
    require_env_keys,
    urlopen_with_retry,
)

DATA_BASE_URL = os.environ.get("MOUNTAYA_DATA_BASE_URL", "https://data.mountaya.com")
DATA_ENDPOINT = DATA_BASE_URL.rstrip("/") + "/graphql"
# The API answers every operation within 30 seconds, a 504 at the latest, so an attempt waits
# a little longer than that and never gives up on an answer that was coming.
REQUEST_TIMEOUT = 35  # seconds

SKILL_NAME = "mountaya-data-api"
SESSION_SCRIPT = auth_session_script(__file__)

HELP = """\
Usage: python3 scripts/query.py '<graphql-query>'
       python3 scripts/query.py --file path/to/query.graphql
       cat query.graphql | python3 scripts/query.py -

Authenticate and query the Mountaya Data API (GraphQL).

The script gets a session token from the mountaya-auth skill (reusing a cached
token when possible), then sends the GraphQL query with both authentication
headers. The mountaya-auth skill must be installed beside this one.

Input modes:
  '<graphql-query>'         Inline query as the first argument.
  --file <path>             Read the query from a file (recommended for long queries).
  -                         Read the query from stdin.

Environment variables (required):
  MOUNTAYA_SECRET_KEY        Secret key (sk_...) for session token creation
  MOUNTAYA_PUBLISHABLE_KEY   Publishable key (pk_...) with the data scope

Environment variables (optional):
  MOUNTAYA_SESSION_BASE_URL  Override session base URL (default: https://api.mountaya.com)
  MOUNTAYA_DATA_BASE_URL     Override Data API base URL (default: https://data.mountaya.com)

Examples:
  python3 scripts/query.py '{ directions(input: { activity: HIKING_AND_TRAIL, waypoints: [[6.8712, 45.9231], [6.9271, 45.9822]] }) { routes { distance duration summary } } }'

  python3 scripts/query.py --file queries/hike.graphql

  echo '{ directions(input: ...) { routes { distance } } }' | python3 scripts/query.py -

Exit codes:
  0  Success
  1  Missing environment variables, query argument, session script, or file read error
  2  Session token creation failed
  3  GraphQL query failed (HTTP error, network error, or top-level errors in response)"""


def read_query(argv):
    """Resolve the GraphQL query from argv (inline, --file, or stdin). Exit 1 on error."""
    if len(argv) < 2:
        log("Error: missing GraphQL query argument.")
        log("Usage: python3 scripts/query.py '<graphql-query>'")
        log("       python3 scripts/query.py --file path/to/query.graphql")
        log("       cat query.graphql | python3 scripts/query.py -")
        log("Run with --help for examples.")
        sys.exit(1)

    first = argv[1]

    if first == "--file":
        if len(argv) < 3:
            log("Error: --file requires a path argument.")
            sys.exit(1)
        try:
            with open(argv[2], "r") as f:
                return f.read()
        except OSError as e:
            log(f"Error: could not read query file {argv[2]}: {e}")
            sys.exit(1)

    if first == "-":
        return sys.stdin.read()

    return first


def main():
    if len(sys.argv) > 1 and sys.argv[1] in ("--help", "-h"):
        print(HELP)
        sys.exit(0)

    _, publishable_key = require_env_keys()

    query = read_query(sys.argv)
    if not query.strip():
        log("Error: query is empty.")
        sys.exit(1)

    session_token = get_session_token(SESSION_SCRIPT, SKILL_NAME)

    log("Querying Data API...")
    query_body = json.dumps({"query": query}).encode()
    query_req = urllib.request.Request(
        DATA_ENDPOINT,
        data=query_body,
        headers={
            "X-API-Key": publishable_key,
            "X-Session-Token": session_token,
            "Content-Type": "application/json",
        },
        method="POST",
    )

    try:
        with urlopen_with_retry(query_req, timeout=REQUEST_TIMEOUT) as resp:
            result = resp.read().decode()
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")
        log(f"Error: Data API query failed (HTTP {e.code}).")
        log(body)
        sys.exit(3)
    except urllib.error.URLError as e:
        log(f"Error: could not reach Data API: {e.reason}")
        sys.exit(3)
    except (TimeoutError, OSError) as e:
        log(f"Error: Data API timed out or unreachable: {e}")
        sys.exit(3)

    print(result)

    # A GraphQL failure arrives as HTTP 200 with an `errors` array. The raw
    # response is already on stdout; the exit code is what lets a caller rely on
    # $? for transport and GraphQL failures alike.
    try:
        parsed = json.loads(result)
    except (json.JSONDecodeError, ValueError):
        return
    if isinstance(parsed, dict) and parsed.get("errors"):
        log("Error: GraphQL response contains errors (see stdout).")
        sys.exit(3)


if __name__ == "__main__":
    main()
