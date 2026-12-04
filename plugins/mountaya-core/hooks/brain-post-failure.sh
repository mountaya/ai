#!/usr/bin/env bash
# PostToolUseFailure: when a tool call fails, ask Brain whether the failure is a known dead end
# (`entire brain hook post-failure`: the gotchas and the "tried and failed" facts it matches), and
# hand what it answers to Claude, so the agent learns of it at the moment it steps into one.
#
# Brain reads the failure as text on stdin and answers in text, while Claude Code hands the hook
# JSON and reads back only `hookSpecificOutput.additionalContext` for this event: plain stdout
# never reaches the agent. This script is the adapter between the two.
#
# Silent, and exit 0, whenever there is nothing to say: no Entire CLI, no Brain in this
# repository, no matching memory, a malformed payload, an interrupt. A failing hook here would
# report an error on every failed command of the session.
#
# Input:  the hook payload as JSON on stdin (.error, .tool_name, .tool_input, .is_interrupt).
# Output: one PostToolUseFailure hookSpecificOutput object, or nothing at all.
set -u

command -v jq >/dev/null 2>&1 || exit 0
INPUT=$(cat 2>/dev/null || true)
[ -n "$INPUT" ] || exit 0
[ "$(printf '%s' "$INPUT" | jq -r '.is_interrupt // false' 2>/dev/null)" = "true" ] && exit 0
ERROR=$(printf '%s' "$INPUT" | jq -r '.error // empty' 2>/dev/null || true)
[ -n "$ERROR" ] || exit 0
# What failed: a shell command as typed, any other tool by its name.
WHAT=$(printf '%s' "$INPUT" | jq -r '.tool_input.command // .tool_name // empty' 2>/dev/null | head -c 300)

# The plugin installed alone answers as `entire-brain`, the CLI as `entire brain`.
if command -v entire-brain >/dev/null 2>&1; then
  BRAIN="entire-brain"
elif command -v entire >/dev/null 2>&1; then
  BRAIN="entire brain"
else
  exit 0
fi

# The tail of the error carries the message; Brain matches on it within its own token budget.
# shellcheck disable=SC2086
ANSWER=$(printf '%s\n' "$ERROR" | tail -n 40 | $BRAIN hook post-failure --command "$WHAT" 2>/dev/null || true)
[ -n "$(printf '%s' "$ANSWER" | tr -d '[:space:]')" ] || exit 0

jq -cn --arg context "Entire Brain recognises this failure:
$ANSWER" '{hookSpecificOutput:{hookEventName:"PostToolUseFailure",additionalContext:$context}}'
exit 0
