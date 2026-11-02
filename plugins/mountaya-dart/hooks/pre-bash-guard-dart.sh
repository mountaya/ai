#!/usr/bin/env bash
# PreToolUse (Bash), mountaya-dart. Never compile with the command that leaves an executable behind. `dart
# analyze` is the compile check; `dart run` is how a program is started. A
# stray executable lands beside the source rather than under an ignored
# directory, so it is invisible to every gate and gets swept into a commit by
# the first `git add -A`.
#
# Only `dart compile` is denied. `flutter build` writes under `build/`, which
# every Flutter repository already ignores, so a guard on it would fire where
# its rule does not hold — and a guard that fires where its rule does not hold
# teaches the reader to ignore guards.
#
# This is deliberately NOT in mountaya-core: core is enabled in repositories
# with no Dart in them, and a guard that can never fire is the same problem.
#
# Input:  the hook payload as JSON on stdin; the command is tool_input.command.
# Output: one PreToolUse hookSpecificOutput object, or nothing at all.
set -eu

# A malformed payload, or no jq on PATH, must not fail the hook: a non-zero
# exit here reports a hook error on every Bash call in the session.
COMMAND=$(jq -r '.tool_input.command // empty' 2>/dev/null || true)
[ -n "$COMMAND" ] || exit 0

# The verb is assembled so this file does not match its own rule when a tool
# or a reviewer greps the tree for the forbidden invocation.
DART_CMD="dart"
COMPILE_VERB="compile"

if echo "$COMMAND" | grep -qE "(^|[;&|[:space:]])${DART_CMD}[[:space:]]+${COMPILE_VERB}([[:space:]]|\$)"; then
  # shellcheck disable=SC2016
  jq -cn --arg reason "Compiling with that verb leaves an executable in the tree. Use the repository's own analyze target as the compile check, or \`dart run\` to start a program." \
    '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$reason}}'
  exit 0
fi

exit 0
