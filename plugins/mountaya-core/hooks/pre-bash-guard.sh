#!/usr/bin/env bash
# PreToolUse (Bash), mountaya-core. Deny the writes every Mountaya repository
# forbids, and nudge before an output large enough to cost the rest of the
# session.
#
# Only UNIVERSAL rules live here. A guard belongs in the narrowest plugin where
# its rule always holds: a rule that is true in one repository and false in the
# next becomes a lie the moment the plugin is enabled in the second one, and a
# guard that fires where its rule does not hold teaches the reader to ignore
# guards. A rule that only one toolchain implies belongs to the plugin, or the
# repository, that has that toolchain: the executable-artifact rule for Dart is
# in mountaya-dart.
#
# `deny` in settings.json is the first layer and applies before folder trust.
# This hook is the second, and it is the one that sees a compound command.
#
# Input:  the hook payload as JSON on stdin; the command is tool_input.command.
# Output: one PreToolUse hookSpecificOutput object, or nothing at all.
#   permissionDecision "deny" stops the call and shows the reason.
#   additionalContext with NO permissionDecision adds a line Claude reads and
#   leaves the permission flow exactly as it was. Never emit "allow" here: it
#   skips the user's permission prompt entirely.
set -eu

# A malformed payload, or no jq on PATH, must not fail the hook. Under `set -e`
# a bare jq would abort the script and every Bash call would report a hook
# error, so absorb the failure and fall through to "nothing to say".
COMMAND=$(jq -r '.tool_input.command // empty' 2>/dev/null || true)
if [ -z "$COMMAND" ]; then
  exit 0
fi

deny() {
  # shellcheck disable=SC2016
  jq -cn --arg reason "$1" \
    '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$reason}}'
  exit 0
}

nudge() {
  # Context, not a decision: no permissionDecision key, so permissions behave
  # exactly as they would without this hook and Claude reads the suggestion.
  # shellcheck disable=SC2016
  jq -cn --arg msg "$1" \
    '{hookSpecificOutput:{hookEventName:"PreToolUse",additionalContext:$msg}}'
  exit 0
}

# Fast path: a single simple read skips the regex chain below. A command
# carrying a separator or a substitution never takes it, because `git diff &&
# git push` prefix-matches `git diff` and the push is the part that matters.
NEWLINE='
'
case "$COMMAND" in
  *[\;\&\|\`\$]* | *"$NEWLINE"*) : ;;
  "git diff"* | "git log"* | "git blame"* | "git show"* | "git status"* | "ls "* | "wc "*) exit 0 ;;
esac

# `git` followed by its global options, so `git -C ../x push` and
# `git --no-pager -c k=v commit` are read as the subcommand they run.
GIT='(^|[;&|[:space:]])git(([[:space:]]+(-C|-c)[[:space:]]+[^[:space:]]+)|([[:space:]]+--[a-z-]+(=[^[:space:]]+)?))*[[:space:]]+'

# git write commands: forbidden, the user manages the working tree and history.
# `config` and `remote` are handled separately below because they have a read
# mood too.
if echo "$COMMAND" | grep -qE "${GIT}(add|mv|rm|commit|stash|push|pull|fetch|checkout|switch|branch|merge|rebase|reset|restore|tag|cherry-pick|clean|apply|am|revert|worktree|update-ref)([[:space:]]|$)"; then
  deny "Git write commands are forbidden. Only read-only git is allowed (diff, log, blame, show, status, and the read forms of config and remote): the user manages the working tree and history."
fi

# `git config`: the flag-driven write forms, and the `key value` form, which is
# a write by virtue of its second positional argument. `git config --get x`,
# `git config --list` and a bare `git config key` read and are left alone.
if echo "$COMMAND" | grep -qE "${GIT}"'config([[:space:]]+--(global|local|system|worktree))*[[:space:]]+((set|unset|--add|--unset|--unset-all|--replace-all|--edit|-e|--rename-section|--remove-section)([[:space:]]|$)|[A-Za-z0-9_.-]+\.[A-Za-z0-9_.-]+[[:space:]]+[^-[:space:]])'; then
  deny "Writing git config is forbidden. The repository's and the machine's git configuration belong to the user; reading it (git config --get, --list) is allowed."
fi

# `git remote`: the subcommands that mutate. Bare `git remote`, `-v` and `show`
# read and are left alone.
if echo "$COMMAND" | grep -qE "${GIT}remote[[:space:]]+(add|rename|remove|rm|set-head|set-branches|set-url|prune|update)([[:space:]]|$)"; then
  deny "Changing git remotes is forbidden. Remotes are the user's to manage; git remote -v and git remote show are allowed."
fi

# Entire hosts every Mountaya repository. Its read side is the agent's (status,
# search, why, checkpoints, sessions, trails and their findings, Brain, Graph);
# what changes a repository, its access, a trail's outcome, the account or the
# machine's setup is the person's. `entire agent-help` marks the same line.
ENTIRE='(^|[;&|[:space:]])entire[[:space:]]+(--context[[:space:]=][^[:space:]]+[[:space:]]+)?'
ENTIRE_REASON="is the person's to run: describe what it would do and let them run it. An agent reads Entire (status, search, why, checkpoints, sessions, trails and their findings, Brain, Graph) and records facts with entire brain remember."

if echo "$COMMAND" | grep -qE "${ENTIRE}(agent|clean|configure|disable|enable|login|logout|org|plugin|project)([[:space:]]|$)"; then
  deny "Entire's setup and account commands are forbidden: this one $ENTIRE_REASON"
fi

# `entire auth status` and `auth contexts` only read; `auth token` prints a
# credential, and the rest change who the CLI acts as.
if echo "$COMMAND" | grep -qE "${ENTIRE}auth([[:space:]]|$)" && ! echo "$COMMAND" | grep -qE "${ENTIRE}auth[[:space:]]+(status|contexts)([[:space:]]|$)"; then
  deny "Entire's account commands are forbidden: this one $ENTIRE_REASON entire auth status is allowed."
fi

# A clone's setup logs in, installs and turns Entire on: the person's. With
# --check it changes nothing and only reports, which is the agent's.
if echo "$COMMAND" | grep -qE '(^|[;&|][[:space:]]*)((ba)?sh[[:space:]]+)?(\./)?\.agents/setup([[:space:]]|$)|node[[:space:]]+[^;&|]*scripts/setup\.mjs' \
  && ! echo "$COMMAND" | grep -qE '(\.agents/setup|scripts/setup\.mjs)[^;&|]*[[:space:]]--check([[:space:]]|$)'; then
  deny "Running a clone's setup is the person's: it logs in, installs and turns Entire on. Run it with --check to report what is missing, and suggest the rest."
fi

if echo "$COMMAND" | grep -qE "${ENTIRE}repo[[:space:]]+(clone|create|delete|edit|grant|mirror|protection|remote)([[:space:]]|$)"; then
  deny "Changing an Entire repository, its access or a clone is forbidden: this command $ENTIRE_REASON"
fi

if echo "$COMMAND" | grep -qE "${ENTIRE}trail[[:space:]]+(approve|checkout|comment|create|link|merge|resume|unlink|update)([[:space:]]|$)"; then
  deny "Opening, approving, merging or commenting on a trail is forbidden: this command $ENTIRE_REASON Answer a trail's findings with entire trail finding instead."
fi

if echo "$COMMAND" | grep -qE "${ENTIRE}session[[:space:]]+(adopt|attach|resume|stop)([[:space:]]|$)"; then
  deny "Changing a recorded session is forbidden: this command $ENTIRE_REASON"
fi

if echo "$COMMAND" | grep -qE "${ENTIRE}(brain[[:space:]]+(connect|disconnect|gc|privacy|publish|reset|setup)|graph[[:space:]]+setup)([[:space:]]|$)"; then
  deny "Setting up, publishing or resetting Brain or Graph is forbidden: this command $ENTIRE_REASON"
fi

if echo "$COMMAND" | grep -qE "${ENTIRE}checkpoint[[:space:]]+explain([[:space:]].*)?[[:space:]]--generate"; then
  deny "Generating a checkpoint summary is forbidden: it writes to the checkpoint and spends tokens, so this command $ENTIRE_REASON"
fi

# gh write commands: forbidden, describe the change and let the user run it. The
# open-source libraries stay on GitHub, so gh still reaches somewhere.
if echo "$COMMAND" | grep -qE '(^|[;&|[:space:]])gh[[:space:]]+(pr|issue|release)[[:space:]]+(create|merge|close|comment|edit|review|delete)'; then
  deny "gh write commands are forbidden. Describe the change and let the user create/merge/close it."
fi

if echo "$COMMAND" | grep -qE '(^|[;&|[:space:]])gh[[:space:]]+api[[:space:]]+-X[[:space:]]+(POST|PATCH|PUT|DELETE)'; then
  deny "gh api write methods are forbidden. Describe the API mutation and let the user run it."
fi

# Depot CI: reading runs is an agent's, and so is running the gate on local changes
# (`depot ci run --workflow .depot/workflows/ci.yml`). Dispatching, re-running or retrying a
# workflow can ship, and Depot's secrets and variables are credentials, so those are the person's,
# and so is a local run of any other workflow.
if echo "$COMMAND" | grep -qE '(^|[;&|[:space:]])depot[[:space:]]+ci[[:space:]]+(dispatch|rerun|retry|cancel|secrets|vars|migrate)'; then
  deny "Dispatching, re-running or cancelling a CI workflow, and Depot's secrets and variables, are the person's: suggest the command. depot ci run --workflow .depot/workflows/ci.yml tests local changes."
fi
if echo "$COMMAND" | grep -qE '(^|[;&|[:space:]])depot[[:space:]]+ci[[:space:]]+run([[:space:]]|$)' \
  && ! echo "$COMMAND" | grep -qE 'depot[[:space:]]+ci[[:space:]]+run[[:space:]]+(list|show|view|status|logs)([[:space:]]|$)' \
  && ! echo "$COMMAND" | grep -qE 'depot[[:space:]]+ci[[:space:]]+run[[:space:]].*--workflow[= ]+\.depot/workflows/ci\.yml'; then
  deny "Only the gate runs from here: depot ci run --workflow .depot/workflows/ci.yml. Any other workflow may ship."
fi

# Large-output nudge: cat/head/tail/grep on a file likely to exceed ~200 lines
# wastes session tokens. Suggest ctx_execute_file (sandboxed analysis, only
# what the script console.logs enters the conversation).
#
# Heuristics:
#   cat / tail (no -n) on a single file path   nudge
#   head -n N with N > 200                     nudge
#   grep recursive across a tree (-r/-R)       suggest ctx_batch_execute
LARGE_PATH=""
if echo "$COMMAND" | grep -qE '^cat[[:space:]]+[^|&;]+$'; then
  LARGE_PATH=$(echo "$COMMAND" | awk '{print $2}')
elif echo "$COMMAND" | grep -qE '^tail[[:space:]]+[^-][^|&;]*$'; then
  LARGE_PATH=$(echo "$COMMAND" | awk '{print $2}')
fi

if [ -n "$LARGE_PATH" ] && [ -f "$LARGE_PATH" ]; then
  LINES=$(wc -l < "$LARGE_PATH" 2>/dev/null || echo 0)
  if [ "${LINES:-0}" -gt 200 ]; then
    nudge "Large file ($LINES lines). Prefer ctx_execute_file(path, language, code): only what your script console.logs enters the conversation. Use Read with offset/limit if you need exact bytes."
  fi
fi

if echo "$COMMAND" | grep -qE '^head[[:space:]]+-n[[:space:]]+[0-9]+'; then
  N=$(echo "$COMMAND" | sed -nE 's/^head[[:space:]]+-n[[:space:]]+([0-9]+).*/\1/p')
  if [ "${N:-0}" -gt 200 ]; then
    nudge "head -n $N is large output. Prefer ctx_execute_file, or a Read with offset/limit."
  fi
fi

if echo "$COMMAND" | grep -qE '^(grep|rg)[[:space:]]+-[rR]'; then
  nudge "Use ctx_batch_execute or the Grep tool for recursive content searches: both keep raw bytes out of the conversation."
fi

exit 0
