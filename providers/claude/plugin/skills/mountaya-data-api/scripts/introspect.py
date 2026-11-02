#!/usr/bin/env python3
"""
introspect.py: fetch and display the Mountaya Data API GraphQL schema.

Authenticates via the mountaya-auth session script, runs a GraphQL
introspection query, and prints a human-readable schema to stdout.
Caches the rendered schema on disk for 24 hours to minimize API usage.

Depends on the mountaya-auth skill being installed beside this one: the
session token comes from ../mountaya-auth/scripts/session.py, resolved from
this file's own location.

Usage:
  python3 scripts/introspect.py
  python3 scripts/introspect.py --no-cache
  python3 scripts/introspect.py --help

Environment variables:
  MOUNTAYA_SECRET_KEY        Secret key (sk_...) for session token creation.
  MOUNTAYA_PUBLISHABLE_KEY   Publishable key (pk_...) with the data scope.
  MOUNTAYA_SESSION_BASE_URL  Override session base URL (default: https://api.mountaya.com).
  MOUNTAYA_DATA_BASE_URL     Override Data API base URL (default: https://data.mountaya.com).
  MOUNTAYA_CACHE_DIR         Override cache directory (default: ~/.cache/mountaya).

Exit codes:
  0  Success
  1  Missing environment variables or session script
  2  Session token creation failed
  3  Introspection query failed
"""

import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _mountaya_http import (  # noqa: E402
    auth_session_script,
    cache_dir,
    get_session_token,
    log,
    require_env_keys,
    urlopen_with_retry,
    write_private_file,
)

DATA_BASE_URL = os.environ.get("MOUNTAYA_DATA_BASE_URL", "https://data.mountaya.com")
DATA_ENDPOINT = DATA_BASE_URL.rstrip("/") + "/graphql"
CACHE_TTL_SECONDS = 24 * 60 * 60  # 24 hours
REQUEST_TIMEOUT = 60  # introspection payloads can be large

SKILL_NAME = "mountaya-data-api"
SESSION_SCRIPT = auth_session_script(__file__)

_TYPE_REF = """
type {
  name
  kind
  ofType { name kind ofType { name kind ofType { name kind ofType { name kind ofType { name kind ofType { name kind ofType { name kind } } } } } } }
}
"""

INTROSPECTION_QUERY = """
{
  __schema {
    queryType { name }
    types {
      name
      kind
      description
      fields {
        name
        description
        %(type_ref)s
        args {
          name
          description
          %(type_ref)s
          defaultValue
        }
      }
      inputFields {
        name
        description
        %(type_ref)s
        defaultValue
      }
      enumValues {
        name
        description
      }
    }
  }
}
""" % {"type_ref": _TYPE_REF.strip()}

HELP = """\
Usage: python3 scripts/introspect.py [--no-cache]

Fetch and display the Mountaya Data API GraphQL schema via introspection.

Outputs a human-readable schema showing all query types, input types, enums,
fields, arguments, and descriptions. Use this to discover available fields
and types without relying on static documentation.

The rendered schema is cached on disk (keyed by Data API base URL) for 24
hours to minimize organization API usage. Pass --no-cache to force a refetch.
The mountaya-auth skill must be installed beside this one.

Options:
  --no-cache    Skip the cache and refetch the schema from the API.
  --help, -h    Show this help.

Environment variables (required):
  MOUNTAYA_SECRET_KEY        Secret key (sk_...) for session token creation
  MOUNTAYA_PUBLISHABLE_KEY   Publishable key (pk_...) with the data scope

Environment variables (optional):
  MOUNTAYA_SESSION_BASE_URL  Override session base URL (default: https://api.mountaya.com)
  MOUNTAYA_DATA_BASE_URL     Override Data API base URL (default: https://data.mountaya.com)
  MOUNTAYA_CACHE_DIR         Override cache directory (default: ~/.cache/mountaya)

Exit codes:
  0  Success
  1  Missing environment variables or session script
  2  Session token creation failed
  3  Introspection query failed"""


def cache_path():
    """Return the cache file path for the current Data API endpoint."""
    digest = hashlib.sha256(DATA_ENDPOINT.encode()).hexdigest()[:16]
    return os.path.join(cache_dir(), f"schema-{digest}.txt")


def read_cached_schema():
    """Return cached schema text if fresh, else None."""
    path = cache_path()
    try:
        mtime = os.path.getmtime(path)
    except OSError:
        return None

    if time.time() - mtime >= CACHE_TTL_SECONDS:
        return None

    try:
        with open(path, "r") as f:
            return f.read()
    except OSError:
        return None


def write_cached_schema(text):
    """Persist the rendered schema. Silent on failure (cache is an optimization)."""
    write_private_file(cache_path(), text)


def resolve_type(type_info):
    """Resolve a GraphQL type reference to a readable string."""
    if type_info is None:
        return "Unknown"

    kind = type_info.get("kind")
    name = type_info.get("name")

    if kind == "NON_NULL":
        inner = resolve_type(type_info.get("ofType"))
        return f"{inner}!"
    elif kind == "LIST":
        inner = resolve_type(type_info.get("ofType"))
        return f"[{inner}]"
    elif name:
        return name
    else:
        return "Unknown"


def format_schema(schema):
    """Format the introspection result into a human-readable string."""
    types = schema["data"]["__schema"]["types"]
    lines = []

    query_types = []
    input_types = []
    enum_types = []
    object_types = []
    scalar_types = []

    builtin_scalars = {"String", "Int", "Float", "Boolean", "ID"}

    for t in types:
        name = t["name"]
        if name.startswith("__"):
            continue

        kind = t["kind"]
        if kind == "ENUM":
            enum_types.append(t)
        elif kind == "INPUT_OBJECT":
            input_types.append(t)
        elif kind == "SCALAR":
            if name not in builtin_scalars:
                scalar_types.append(t)
        elif kind == "OBJECT":
            if name == "Query":
                query_types.append(t)
            else:
                object_types.append(t)

    for t in query_types:
        lines.append("=" * 60)
        lines.append("QUERIES (root operations)")
        lines.append("=" * 60)
        for field in (t.get("fields") or []):
            return_type = resolve_type(field["type"])
            desc = field.get("description") or ""
            lines.append(f"\n  {field['name']} -> {return_type}")
            if desc:
                lines.append(f"    {desc}")
            for arg in (field.get("args") or []):
                arg_type = resolve_type(arg["type"])
                arg_desc = arg.get("description") or ""
                default = arg.get("defaultValue")
                default_str = f" = {default}" if default else ""
                lines.append(f"    arg {arg['name']}: {arg_type}{default_str}")
                if arg_desc:
                    lines.append(f"      {arg_desc}")

    if scalar_types:
        lines.append(f"\n{'=' * 60}")
        lines.append("SCALARS (custom)")
        lines.append("=" * 60)
        for t in sorted(scalar_types, key=lambda x: x["name"]):
            desc = t.get("description") or ""
            lines.append(f"\n  {t['name']}")
            if desc:
                for line in desc.splitlines():
                    lines.append(f"    {line}")

    if enum_types:
        lines.append(f"\n{'=' * 60}")
        lines.append("ENUMS")
        lines.append("=" * 60)
        for t in sorted(enum_types, key=lambda x: x["name"]):
            desc = t.get("description") or ""
            lines.append(f"\n  {t['name']}")
            if desc:
                lines.append(f"    {desc}")
            for val in (t.get("enumValues") or []):
                val_desc = val.get("description") or ""
                if val_desc:
                    lines.append(f"    - {val['name']}: {val_desc}")
                else:
                    lines.append(f"    - {val['name']}")

    if input_types:
        lines.append(f"\n{'=' * 60}")
        lines.append("INPUT TYPES")
        lines.append("=" * 60)
        for t in sorted(input_types, key=lambda x: x["name"]):
            desc = t.get("description") or ""
            lines.append(f"\n  {t['name']}")
            if desc:
                lines.append(f"    {desc}")
            for field in (t.get("inputFields") or []):
                field_type = resolve_type(field["type"])
                field_desc = field.get("description") or ""
                default = field.get("defaultValue")
                default_str = f" = {default}" if default else ""
                lines.append(f"    {field['name']}: {field_type}{default_str}")
                if field_desc:
                    lines.append(f"      {field_desc}")

    if object_types:
        lines.append(f"\n{'=' * 60}")
        lines.append("OBJECT TYPES (response shapes)")
        lines.append("=" * 60)
        for t in sorted(object_types, key=lambda x: x["name"]):
            desc = t.get("description") or ""
            lines.append(f"\n  {t['name']}")
            if desc:
                lines.append(f"    {desc}")
            for field in (t.get("fields") or []):
                field_type = resolve_type(field["type"])
                field_desc = field.get("description") or ""
                lines.append(f"    {field['name']}: {field_type}")
                if field_desc:
                    lines.append(f"      {field_desc}")

    return "\n".join(lines)


def fetch_schema(publishable_key):
    """Run the introspection query and return the rendered schema text."""
    session_token = get_session_token(SESSION_SCRIPT, SKILL_NAME)

    log("Running introspection query...")
    body = json.dumps({"query": INTROSPECTION_QUERY}).encode()
    req = urllib.request.Request(
        DATA_ENDPOINT,
        data=body,
        headers={
            "X-API-Key": publishable_key,
            "X-Session-Token": session_token,
            "Content-Type": "application/json",
        },
        method="POST",
    )

    try:
        with urlopen_with_retry(req, timeout=REQUEST_TIMEOUT) as resp:
            payload = json.loads(resp.read())
    except urllib.error.HTTPError as e:
        error_body = e.read().decode(errors="replace")
        log(f"Error: introspection query failed (HTTP {e.code}).")
        log(error_body)
        sys.exit(3)
    except urllib.error.URLError as e:
        log(f"Error: could not reach Data API: {e.reason}")
        sys.exit(3)
    except (TimeoutError, OSError) as e:
        log(f"Error: Data API timed out or unreachable: {e}")
        sys.exit(3)
    except json.JSONDecodeError as e:
        log(f"Error: Data API returned non-JSON payload: {e}")
        sys.exit(3)

    if "errors" in payload:
        log("Error: introspection query returned errors.")
        log(json.dumps(payload["errors"], indent=2))
        sys.exit(3)

    if not (isinstance(payload.get("data"), dict) and isinstance(payload["data"].get("__schema"), dict)):
        log("Error: introspection payload missing data.__schema.")
        log(json.dumps(payload)[:500])
        sys.exit(3)

    return format_schema(payload)


def main():
    args = sys.argv[1:]
    if any(a in ("--help", "-h") for a in args):
        print(HELP)
        sys.exit(0)

    use_cache = "--no-cache" not in args

    if use_cache:
        cached = read_cached_schema()
        if cached:
            log("Using cached schema (pass --no-cache to refetch).")
            print(cached)
            return

    _, publishable_key = require_env_keys()
    text = fetch_schema(publishable_key)
    if use_cache:
        write_cached_schema(text)
    print(text)


if __name__ == "__main__":
    main()
