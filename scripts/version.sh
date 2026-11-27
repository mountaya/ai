#!/usr/bin/env bash
# USAGE-START
# Writes a release of ai into its files: VERSION, and every manifest scripts/sync.mjs stamps it into.
#
#   mise run version <X.Y.Z>
#
# It edits files alone, so an agent may run it. Commit what it wrote as "version: Release
# v<X.Y.Z>" and push main: `mise run release <X.Y.Z>` then tags that commit, once CI passed on it.
# The version follows the one online: one step past the newest `v*` tag on Entire.
# USAGE-END
set -euo pipefail

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
answer_help "$@"
require_pinned node

root="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$root"

version="${1:-}"
[ "$#" -le 1 ] || die "The version takes one argument, and was given $#." "mise run version <X.Y.Z>, such as: mise run version 1.6.0"
printf '%s\n' "$version" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' \
  || die "\`$version\` is no release version: a release is MAJOR.MINOR.PATCH, each a number with no leading zero." \
    "mise run version <X.Y.Z>, such as: mise run version 1.6.0"

printf '%s\n' "$version" >VERSION
node scripts/sync.mjs >/dev/null
ok "VERSION is $version, and every manifest names it."
echo "Commit it as \"version: Release v$version\", push main, then, once CI passed: mise run release $version"
