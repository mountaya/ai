#!/usr/bin/env bash
# Fixture tests for the agent hooks and for what scripts/apply.mjs renders and checks.
# A guard case pipes a hook payload into a guard and asserts the JSON it writes on
# stdout; the rest drive apply.mjs in scratch repositories: the git hooks, CI, the
# siblings script, the mirror, the release helpers, the scripts layout and its catalog,
# the files every repository shares, and the upkeep helpers (the disk check, the clean
# and the prune of the toolchains).
#
# The assertions worth keeping in mind for the guards:
#   * a denial carries hookSpecificOutput.permissionDecision == "deny";
#   * a nudge carries additionalContext and NO permissionDecision key, because
#     any decision value (including "allow") replaces the user's permission
#     prompt, and a size hint must never do that;
#   * a read-only command produces no output at all.
#
# Usage: bash scripts/hooks.test.sh
# No set -e: a failing case is reported and counted, and the exit status says whether any did.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# The mise every repository's mise.toml sets as min_version (ai/workspace/baseline.json `toolchain`).
MISE_MIN=$(jq -r .toolchain.mise "$ROOT/workspace/baseline.json")
# shellcheck source=lib/common.sh
. "$ROOT/scripts/lib/common.sh"
answer_help "$@"
require_pinned node
require_pinned npm
require_pinned jq
# The mirror workflow's push reads GitHub's host keys with it.
require_pinned python3
CORE="$ROOT/plugins/mountaya-core/hooks/pre-bash-guard.sh"
DART="$ROOT/plugins/mountaya-dart/hooks/pre-bash-guard-dart.sh"
BANNER="$ROOT/plugins/mountaya-core/hooks/session-start.sh"

PASS=0
FAIL=0

command -v jq >/dev/null 2>&1 || { echo "jq is required to run these tests"; exit 2; }

# run <guard> <command> -> the guard's stdout
run() {
  jq -cn --arg c "$2" '{tool_input:{command:$c}}' | bash "$1" 2>/dev/null
}

# ok <label> <condition-result>
report() {
  if [ "$2" = "yes" ]; then
    PASS=$((PASS + 1))
    printf '  ok   %s\n' "$1"
  else
    FAIL=$((FAIL + 1))
    printf '  FAIL %s\n' "$1"
    printf '       got: %s\n' "${3:-<empty>}"
  fi
}

# expect_deny <guard> <command> <label>
expect_deny() {
  out=$(run "$1" "$2")
  got=$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecision // "none"' 2>/dev/null || echo "unparseable")
  reason=$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecisionReason // ""' 2>/dev/null || echo "")
  if [ "$got" = "deny" ] && [ -n "$reason" ]; then
    report "$3" yes
  else
    report "$3" no "$out"
  fi
}

# expect_silent <guard> <command> <label>
expect_silent() {
  out=$(run "$1" "$2")
  if [ -z "$out" ]; then
    report "$3" yes
  else
    report "$3" no "$out"
  fi
}

# expect_nudge <guard> <command> <label>
# A nudge must carry context and must NOT carry a decision of any kind.
expect_nudge() {
  out=$(run "$1" "$2")
  ctx=$(printf '%s' "$out" | jq -r '.hookSpecificOutput.additionalContext // ""' 2>/dev/null || echo "")
  hasdec=$(printf '%s' "$out" | jq -r 'if (.hookSpecificOutput | has("permissionDecision")) or has("decision") then "yes" else "no" end' 2>/dev/null || echo "yes")
  if [ -n "$ctx" ] && [ "$hasdec" = "no" ]; then
    report "$3" yes
  else
    report "$3" no "$out"
  fi
}

echo "mountaya-core: pre-bash-guard.sh"
expect_deny   "$CORE" 'git commit -m "x"'                        'git commit is denied'
expect_deny   "$CORE" 'git push origin main'                     'git push is denied'
expect_deny   "$CORE" 'git diff && git push'                     'a write hidden behind a read is denied'
expect_deny   "$CORE" 'git config user.email me@example.com'     'git config write is denied'
expect_deny   "$CORE" 'git remote add origin git@host:x/y.git'   'git remote write is denied'
expect_deny   "$CORE" 'gh pr create --title x'                   'gh pr create is denied'
expect_deny   "$CORE" 'gh api -X POST /repos/x/y/issues'         'gh api write is denied'
expect_silent "$CORE" 'git diff'                                 'git diff is allowed'
expect_silent "$CORE" 'git log --oneline -5'                     'git log is allowed'
expect_silent "$CORE" 'git config --get user.email'              'git config --get is allowed'
expect_silent "$CORE" 'git remote -v'                            'git remote -v is allowed'
expect_silent "$CORE" 'ls -la'                                   'ls is allowed'
expect_silent "$CORE" 'head README.md'                           'a default head is allowed'
expect_nudge  "$CORE" 'head -n 500 README.md'                    'head -n 500 nudges without a decision'
expect_nudge  "$CORE" 'grep -r foo .'                            'recursive grep nudges without a decision'
expect_deny   "$CORE" 'git -C ../platform push origin main'      'a write behind git -C is denied'
expect_deny   "$CORE" 'git --no-pager -c user.name=x commit -m y' 'a write behind global options is denied'
expect_deny   "$CORE" 'git -C ../x remote set-url origin y'      'a remote write behind git -C is denied'
expect_silent "$CORE" 'git -C ../platform log --oneline -5'      'a read behind git -C is allowed'

echo
echo "mountaya-core: pre-bash-guard.sh, Depot CI"
expect_deny   "$CORE" 'depot ci dispatch --repo et/mountaya/web --workflow ship.yml' 'dispatching a workflow is denied'
expect_deny   "$CORE" 'depot ci rerun 123'                       'a re-run is denied'
expect_deny   "$CORE" 'depot ci secrets add NAME'                'Depot secrets are denied'
expect_deny   "$CORE" 'depot ci vars add NAME --value x'         'Depot variables are denied'
expect_deny   "$CORE" 'depot ci run --workflow .depot/workflows/ship.yml' 'a local run of another workflow is denied'
expect_deny   "$CORE" 'depot ci run'                             'a local run naming no workflow is denied'
expect_silent "$CORE" 'depot ci run --workflow .depot/workflows/ci.yml' 'a local run of the gate is allowed'
expect_silent "$CORE" 'depot ci run list'                        'listing runs is allowed'
expect_silent "$CORE" 'depot ci logs 123'                        'reading a run is allowed'
echo
echo "mountaya-core: pre-bash-guard.sh, Entire"
expect_deny   "$CORE" 'entire enable --agent claude-code'        'entire enable is denied'
expect_deny   "$CORE" 'entire login'                             'entire login is denied'
expect_deny   "$CORE" 'entire --context work plugin install brain' 'a setup command behind --context is denied'
expect_deny   "$CORE" 'entire repo create web --project mountaya' 'entire repo create is denied'
expect_deny   "$CORE" 'entire repo clone /et/mountaya/schemas'   'entire repo clone is denied'
expect_deny   "$CORE" 'entire repo protection add /et/mountaya/ai main' 'entire repo protection is denied'
expect_deny   "$CORE" 'entire trail merge 12 --yes'              'entire trail merge is denied'
expect_deny   "$CORE" 'entire trail comment add 12 --body x'     'entire trail comment is denied'
expect_deny   "$CORE" 'entire session stop'                      'entire session stop is denied'
expect_deny   "$CORE" 'entire brain setup --no-backfill --no-daemon' 'entire brain setup is denied'
expect_deny   "$CORE" 'entire graph setup --repo .'              'entire graph setup is denied'
expect_deny   "$CORE" 'entire checkpoint explain 01JX --generate' 'a generated checkpoint summary is denied'
expect_deny   "$CORE" 'entire status && entire configure --force' 'a setup command hidden behind a read is denied'
expect_silent "$CORE" 'entire status'                            'entire status is allowed'
expect_silent "$CORE" 'entire search "retry backoff" --compact'  'entire search is allowed'
expect_silent "$CORE" 'entire why internal/cli/root.go:181'      'entire why is allowed'
expect_silent "$CORE" 'entire checkpoint explain 01JX --short'   'entire checkpoint explain is allowed'
expect_silent "$CORE" 'entire trail show 12'                     'entire trail show is allowed'
expect_silent "$CORE" 'entire trail finding resolve 12 F1'       'answering a trail finding is allowed'
expect_silent "$CORE" 'entire brain remember "x" --kind decision --path a.go' 'entire brain remember is allowed'
expect_silent "$CORE" 'entire graph query --profile full "where tokens are minted"' 'entire graph query is allowed'
expect_silent "$CORE" 'entire repo view /et/mountaya/ai'         'entire repo view is allowed'
expect_silent "$CORE" 'entire auth status'                       'entire auth status is allowed'
expect_deny   "$CORE" 'entire auth token'                        'entire auth token is denied'
expect_deny   "$CORE" 'entire auth switch work'                  'entire auth switch is denied'
expect_deny   "$CORE" 'sh .agents/setup'                         'running the setup is denied'
expect_deny   "$CORE" 'sh .agents/setup --yes'                   'running the setup with --yes is denied'
expect_deny   "$CORE" 'cd ../platform && sh .agents/setup'       'running the setup behind a cd is denied'
expect_deny   "$CORE" 'node ../ai/scripts/setup.mjs .'           'running setup.mjs is denied'
expect_silent "$CORE" 'sh .agents/setup --check'                 'the setup with --check is allowed'
expect_silent "$CORE" 'node ../ai/scripts/setup.mjs . --check'   'setup.mjs with --check is allowed'
expect_silent "$CORE" 'cat .agents/setup'                        'reading the setup is allowed'

# A malformed payload must not fail the hook: a non-zero exit reports a hook
# error on every Bash call for the rest of the session.
printf 'not json' | bash "$CORE" >/dev/null 2>&1
rc=$?
report 'malformed stdin exits 0' "$([ $rc -eq 0 ] && echo yes || echo no)"
printf '' | bash "$CORE" >/dev/null 2>&1
rc=$?
report 'empty stdin exits 0' "$([ $rc -eq 0 ] && echo yes || echo no)"

echo
echo "mountaya-dart: pre-bash-guard-dart.sh"
expect_deny   "$DART" 'dart compile exe bin/main.dart'            'the executable-producing compile verb is denied'
expect_deny   "$DART" 'cd tool && dart compile kernel main.dart'  'the compile verb is denied mid-command'
expect_silent "$DART" 'dart analyze'                              'dart analyze is allowed'
expect_silent "$DART" 'dart run bin/main.dart'                    'dart run is allowed'
expect_silent "$DART" 'flutter build apk'                         'flutter build is allowed'
printf 'not json' | bash "$DART" >/dev/null 2>&1
rc=$?
report 'malformed stdin exits 0' "$([ $rc -eq 0 ] && echo yes || echo no)"

echo
echo "mountaya-core: brain-post-failure.sh"
PF="$ROOT/plugins/mountaya-core/hooks/brain-post-failure.sh"
PFBIN=$(mktemp -d)
# A stand-in for Brain: it answers a failure it knows, says nothing otherwise, and records the
# command it was handed.
cat >"$PFBIN/entire-brain" <<FAKE
#!/bin/sh
for arg in "\$@"; do case "\$prev" in --command) printf '%s' "\$arg" >"$PFBIN/command" ;; esac; prev="\$arg"; done
if grep -q 'known dead end'; then echo '[gotcha] this was tried and failed'; fi
FAKE
chmod +x "$PFBIN/entire-brain"
pf() { PATH="$PFBIN:$PATH" bash "$PF" 2>/dev/null; }
out=$(jq -cn '{tool_name:"Bash", tool_input:{command:"go test ./..."}, error:"line one\nknown dead end"}' | pf)
report 'a failure Brain knows reaches Claude as PostToolUseFailure context' "$(printf '%s' "$out" | jq -e '.hookSpecificOutput.hookEventName == "PostToolUseFailure" and (.hookSpecificOutput.additionalContext | contains("[gotcha] this was tried and failed"))' >/dev/null 2>&1 && echo yes || echo no)" "$out"
report 'and carries no decision' "$(printf '%s' "$out" | jq -e '.hookSpecificOutput | has("permissionDecision") | not' >/dev/null 2>&1 && [ "$(printf '%s' "$out" | jq -r '.decision // "none"')" = none ] && echo yes || echo no)" "$out"
report 'Brain is handed the command that failed' "$([ "$(cat "$PFBIN/command" 2>/dev/null)" = 'go test ./...' ] && echo yes || echo no)" "$(cat "$PFBIN/command" 2>/dev/null)"
out=$(jq -cn '{tool_name:"Read", tool_input:{file_path:"x"}, error:"no such file"}' | pf)
report 'a failure Brain does not know says nothing' "$([ -z "$out" ] && echo yes || echo no)" "$out"
out=$(jq -cn '{tool_name:"Bash", tool_input:{command:"x"}, error:"known dead end", is_interrupt:true}' | pf)
report 'an interrupt says nothing' "$([ -z "$out" ] && echo yes || echo no)" "$out"
out=$(jq -cn '{tool_name:"Bash", tool_input:{command:"x"}, error:"known dead end"}' | PATH=/usr/bin:/bin bash "$PF" 2>/dev/null)
rc=$?
report 'without the Entire CLI it says nothing and exits 0' "$([ -z "$out" ] && [ $rc -eq 0 ] && echo yes || echo no)" "$out"
printf 'not json' | pf >/dev/null
rc=$?
report 'malformed stdin exits 0' "$([ $rc -eq 0 ] && echo yes || echo no)"
rm -rf "$PFBIN"

# The banner writes to stderr only: anything on stdout would be injected into
# the conversation as context on every session start.
echo
echo "mountaya-core: session-start.sh"
for source in startup resume compact clear; do
  out=$(cd "$ROOT" && jq -cn --arg s "$source" '{source:$s,permission_mode:"plan"}' | bash "$BANNER" 2>"$ROOT/.banner.err")
  rc=$?
  err=$(cat "$ROOT/.banner.err"); rm -f "$ROOT/.banner.err"
  report "source=$source exits 0" "$([ $rc -eq 0 ] && echo yes || echo no)" "exit $rc"
  report "source=$source prints the banner on stderr" "$(printf '%s' "$err" | grep -q '\[mountaya\]' && echo yes || echo no)" "$err"
  if [ "$source" = startup ]; then
    report "source=startup names Entire's state" "$(printf '%s' "$err" | grep -qE '\[mountaya\] entire( [0-9]| not installed)' && echo yes || echo no)" "$err"
  fi
done
out=$(cd "$ROOT" && jq -cn '{source:"startup"}' | PATH=/usr/bin:/bin bash "$BANNER" 2>&1 >/dev/null)
report 'without the Entire CLI the banner says so' "$(printf '%s' "$out" | grep -q 'entire not installed' && echo yes || echo no)" "$out"
printf 'not json' | (cd "$ROOT" && bash "$BANNER") >/dev/null 2>&1
rc=$?
report 'malformed stdin exits 0' "$([ $rc -eq 0 ] && echo yes || echo no)"

# The hooks and the CI apply.mjs renders from mise.toml's `ci` and `ci:quick` tasks,
# driven end to end in a scratch repository with a bare remote and one sibling. A fake
# mise stands in for the real one: it logs its arguments, and `mise run ci:quick`
# passes while `ok` exists (a file git ignores, so a test can fail the check without
# dirtying the tree).
echo
echo "apply.mjs: .githooks/, .depot/ and .agents/siblings"
SCRATCH=$(mktemp -d)
REPO="$SCRATCH/repo"
REMOTES="$SCRATCH/remotes"
# Named as a repository whose CI publishes its bundles (baseline `siblings.published`).
SIBLING="$SCRATCH/schemas"
REMOTE="$REMOTES/repo.git"
mkdir -p "$REMOTES" "$SCRATCH/bin"
# Their HEAD is main whatever git's default branch is where this runs: a clone checks main out.
git init -q --bare -b main "$REMOTE"
git init -q --bare -b main "$REMOTES/schemas"
git init -q -b main "$REPO"
git init -q -b main "$SIBLING"
mkdir -p "$REPO/.agents"
cat >"$REPO/.agents/manifest.json" <<'JSON'
{
  "plugins": [],
  "mcp": [],
  "permissions": { "deny": [], "allow": [] },
  "siblings": ["schemas"]
}
JSON
cat >"$REPO/mise.toml" <<TOML
min_version = "$MISE_MIN"

[tasks.ci]
run = "true"

[tasks."ci:quick"]
run = "test -f ok"

[tasks.lint]
run = "true"
TOML
printf '# scratch\n' >"$REPO/AGENTS.md"
printf 'ok\n' >>"$REPO/.git/info/exclude"
cat >"$SCRATCH/bin/mise" <<FAKE
#!/bin/sh
printf 'mise %s\n' "\$*" >>"$SCRATCH/mise.log"
case "\$1 \${2:-}" in
  "run ci:quick") exec test -f ok ;;
esac
exit 0
FAKE
# The sibling's CI ran on every commit: this flow is about the hooks, and the runs are driven in
# the section on siblings.lock.
cat >"$SCRATCH/bin/depot" <<'FAKE'
#!/bin/sh
case "$1 $2" in
  "ci status") echo '{"run_id": "run_ok", "status": "finished", "workflows": [{"status": "finished", "workflow_path": "ci.yml", "jobs": []}]}' ;;
  *) echo '[{"run_id": "run_ok", "status": "finished", "trigger": "push", "ref": "refs/heads/main"}]' ;;
esac
FAKE
chmod +x "$SCRATCH/bin/mise" "$SCRATCH/bin/depot"
manifest() { jq "$1" "$REPO/.agents/manifest.json" >"$SCRATCH/manifest.json" && mv "$SCRATCH/manifest.json" "$REPO/.agents/manifest.json"; }
# apply.mjs reports problems here (no Entire, hooks not yet installed): only the files matter.
render() { node "$ROOT/scripts/apply.mjs" "$REPO" >/dev/null 2>&1; }
render
# The sibling moves only by hand in this flow, so its commits leave the pin where it is. Pre-commit's
# own pinning is driven in the section after this one.
G() { PATH="$SCRATCH/bin:$PATH" SIBLINGS_ALLOW_DRIFT=schemas git -C "$REPO" -c user.name=test -c user.email=test@example.com "$@"; }
S() { git -C "$SIBLING" -c user.name=test -c user.email=test@example.com "$@"; }
gates() { grep -c '^mise run ci$' "$SCRATCH/mise.log" 2>/dev/null || true; }
printf 'sibling\n' >"$SIBLING/file"
# The sibling is a repository of its own, which the generator renders the step that publishes it.
mkdir -p "$SIBLING/.agents"
# schemas is mirrored too (baseline \`forge.mirrors\`), so its manifest names the tags its mirror receives.
printf '{ "plugins": [], "mcp": [], "permissions": { "deny": [], "allow": [] }, "mirror": { "tags": ["v*"] } }\n' >"$SIBLING/.agents/manifest.json"
printf 'min_version = "'"$MISE_MIN"'"\n\n[tools]\noras = "%s"\n\n[tasks.ci]\nrun = "true"\n' "$(jq -r .toolchain.oras "$ROOT/workspace/baseline.json")" >"$SIBLING/mise.toml"
printf '# sibling\n' >"$SIBLING/AGENTS.md"
node "$ROOT/scripts/apply.mjs" "$SIBLING" >/dev/null 2>&1
S add -A && S commit -q -m sibling
# Pre-commit stops while a sibling is uncommitted or unpushed, so the sibling starts pushed. Its
# origin names it on Entire, as a clone's does, which is where pre-push looks its CI runs up.
S remote add origin "entire://forge.example/et/acme/schemas"
S remote set-url --push origin "$REMOTES/schemas"
S push -q origin main
S0=$(S rev-parse HEAD)
# A repository with siblings carries a lock from its first commit, which CI's checkout and pre-push
# both stop without.
(cd "$REPO" && sh .agents/siblings pin) >/dev/null 2>&1

# What an earlier version installed, as a clone that had it still holds it.
mkdir -p "$REPO/.git/hooks" "$REPO/.git/mountaya/ci" "$REPO/.git/mountaya/setup"
printf '#!/bin/sh\n# mountaya-ai git hook: installed by .githooks/install, runs .githooks/reference-transaction\n' >"$REPO/.git/hooks/reference-transaction"
printf 'kept\n' >"$REPO/.git/mountaya/setup/toolchain"
printf 'stale\n' >"$REPO/.git/mountaya/ci/stamp"
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report '--check reports a hook nothing renders any more' "$(printf '%s' "$out" | grep -q 'still runs a hook nothing renders any more (reference-transaction)' && echo yes || echo no)" "$out"
(cd "$REPO" && sh .githooks/install) >/dev/null 2>&1
report 'install wires pre-commit and pre-push' "$(grep -qs 'mountaya-ai git hook' "$REPO/.git/hooks/pre-commit" && grep -qs 'mountaya-ai git hook' "$REPO/.git/hooks/pre-push" && echo yes || echo no)"
report 'install removes the old reference-transaction hook' "$([ ! -e "$REPO/.git/hooks/reference-transaction" ] && echo yes || echo no)"
report 'install removes the old stamps and keeps the setup state' "$([ ! -e "$REPO/.git/mountaya/ci" ] && [ "$(cat "$REPO/.git/mountaya/setup/toolchain" 2>/dev/null)" = kept ] && echo yes || echo no)"
report 'nothing renders a post-push any more' "$([ ! -e "$REPO/.githooks/post-push" ] && [ ! -e "$REPO/.githooks/reference-transaction" ] && echo yes || echo no)"
# A file the generator wrote before the organisation was renamed carries the former marker, and is
# still its own: it is removed where nothing renders it any more. One it did not write stays.
FORMER_MARK="# Generated by mountaya""app/ai (scripts/apply.mjs). Edit .agents/manifest.json instead."
printf '#!/bin/sh\n%s\n' "$FORMER_MARK" >"$REPO/.githooks/post-push"
mkdir -p "$REPO/.depot/workflows"
printf '%s\nname: mirror\n' "$FORMER_MARK" >"$REPO/.depot/workflows/mirror.yml"
printf '# Written by hand.\nname: release\n' >"$REPO/.depot/workflows/release.yml"
render
report 'a file under the former marker that nothing renders any more is removed, and a hand-written one stays' "$([ ! -e "$REPO/.githooks/post-push" ] && [ ! -e "$REPO/.depot/workflows/mirror.yml" ] && [ -e "$REPO/.depot/workflows/release.yml" ] && echo yes || echo no)" "$(ls "$REPO/.githooks" "$REPO/.depot/workflows")"
rm -f "$REPO/.depot/workflows/release.yml"
printf '#!/bin/sh\n%s\n' "$FORMER_MARK" >"$REPO/.githooks/pre-commit"
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
render
report 'a rendered file still under the former marker reads as drift, and rendering writes the new one' "$(printf '%s' "$out" | grep -q 'drift: repo/.githooks/pre-commit' && grep -qF 'Generated by mountaya/ai (scripts/apply.mjs)' "$REPO/.githooks/pre-commit" && echo yes || echo no)" "$out"
printf '#!/bin/sh\necho not ours\n' >"$REPO/.git/hooks/reference-transaction"
(cd "$REPO" && sh .githooks/install) >/dev/null 2>&1
report 'install leaves a reference-transaction hook it did not write' "$(grep -qs 'not ours' "$REPO/.git/hooks/reference-transaction" && echo yes || echo no)"
rm -f "$REPO/.git/hooks/reference-transaction"

# Entire and its Brain plugin chain pre-push, each moving aside what it finds, in whichever
# order they ran: this hook goes at the end of their chain.
H="$REPO/.git/hooks"
CHAIN="$SCRATCH/chain.log"
entire_hook() {
  cat >"$1" <<EOF
#!/bin/sh
# Entire CLI hooks
printf 'entire\n' >>"$CHAIN"
if [ -x "\$(dirname "\$0")/pre-push.pre-entire" ]; then "\$(dirname "\$0")/pre-push.pre-entire" "\$@"; fi
EOF
  chmod +x "$1"
}
entire_unchained() { printf '#!/bin/sh\n# Entire CLI hooks\nentire hooks git pre-push "$1"\n' >"$1"; chmod +x "$1"; }
brain_hook() {
  cat >"$1" <<EOF
#!/bin/sh
# entire-brain push hook
printf 'brain\n' >>"$CHAIN"
if [ -x "\$0.pre-entire-brain" ]; then exec "\$0.pre-entire-brain" "\$@"; fi
EOF
  chmod +x "$1"
}
ours_at() { grep -qs 'mountaya-ai git hook' "$H/$1"; }
rm -f "$H"/pre-push*
brain_hook "$H/pre-push"
entire_hook "$H/pre-push.pre-entire-brain"
out=$( (cd "$REPO" && sh .githooks/install) 2>&1)
report 'Brain'"'"'s hook first, then Entire'"'"'s: it goes where Entire'"'"'s chains' "$(ours_at pre-push.pre-entire && grep -q 'entire-brain push hook' "$H/pre-push" && grep -q '# Entire CLI hooks' "$H/pre-push.pre-entire-brain" && echo yes || echo no)" "$out"
rm -f "$H"/pre-push*
brain_hook "$H/pre-push"
entire_unchained "$H/pre-push.pre-entire-brain"
out=$( (cd "$REPO" && sh .githooks/install) 2>&1)
report 'an Entire hook chaining nothing, past pre-push, is refused with the command that rewrites it' "$(printf '%s' "$out" | grep -q 'chaining nothing after it. Run `entire enable`' && ! ours_at pre-push.pre-entire && echo yes || echo no)" "$out"
rm -f "$H"/pre-push*
entire_hook "$H/pre-push"
printf '#!/bin/sh\necho not ours\n' >"$H/pre-push.pre-entire"
out=$( (cd "$REPO" && sh .githooks/install) 2>&1)
report 'a hook it did not write, in the chain, is refused' "$(printf '%s' "$out" | grep -q 'pre-push.pre-entire holds a hook this script did not write' && grep -q 'not ours' "$H/pre-push.pre-entire" && echo yes || echo no)" "$out"
# As a clone had it: Entire's hook, then Brain's at pre-push.pre-entire, Entire's older copy that
# nothing runs, and this hook set aside under a date. It stays installed: the pushes below run
# through this chain, so their warnings prove this hook runs at its end.
rm -f "$H"/pre-push*
entire_hook "$H/pre-push"
brain_hook "$H/pre-push.pre-entire"
entire_unchained "$H/pre-push.pre-entire-brain"
printf '#!/bin/sh\n# mountaya-ai git hook: installed by .githooks/install, runs .githooks/pre-push\n' >"$H/pre-push.pre-entire.20261102T140018Z"
out=$( (cd "$REPO" && sh .githooks/install) 2>&1)
report 'Entire'"'"'s hook first, then Brain'"'"'s: it goes where Brain'"'"'s chains, and its stale copy goes' "$(ours_at pre-push.pre-entire.pre-entire-brain && [ ! -e "$H/pre-push.pre-entire.20261102T140018Z" ] && grep -q '# Entire CLI hooks' "$H/pre-push" && grep -q 'entire-brain push hook' "$H/pre-push.pre-entire" && echo yes || echo no)" "$out"
report 'and so does the copy of Entire'"'"'s hook nothing chains any more' "$([ ! -e "$H/pre-push.pre-entire-brain" ] && printf '%s' "$out" | grep -q 'removed .*/pre-push.pre-entire-brain$' && echo yes || echo no)" "$out"
out=$( (cd "$REPO" && sh .githooks/install) 2>&1)
report 'run again, it changes nothing' "$(ours_at pre-push.pre-entire.pre-entire-brain && [ "$(ls "$H" | grep -c '^pre-push')" = 3 ] && ! printf '%s' "$out" | grep -q '^removed' && echo yes || echo no)" "$(ls "$H"; printf '%s' "$out")"
# Brain's hook nothing chains goes too; a hook none of them wrote stays, wherever it sits.
brain_hook "$H/pre-push.pre-entire.orphan"
printf '#!/bin/sh\necho not ours\n' >"$H/pre-push.local"
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report '--check reports a hook of the chain nothing runs, and only that one' "$(printf '%s' "$out" | grep -q 'keeps pre-push hooks nothing runs any more (pre-push.pre-entire.orphan)' && echo yes || echo no)" "$out"
render
report 'rendering removes it, and keeps the hook it did not write' "$([ ! -e "$H/pre-push.pre-entire.orphan" ] && grep -qs 'not ours' "$H/pre-push.local" && ours_at pre-push.pre-entire.pre-entire-brain && echo yes || echo no)" "$(ls "$H")"
rm -f "$H/pre-push.local"
: >"$CHAIN"
(cd "$REPO" && "$H/pre-push" origin "$REMOTE" </dev/null) >/dev/null 2>&1
report 'git runs Entire'"'"'s step, then Brain'"'"'s' "$([ "$(tr '\n' ' ' <"$CHAIN")" = 'entire brain ' ] && echo yes || echo no)" "$(cat "$CHAIN")"
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'and the setup check finds this hook at the end of the chain' "$(printf '%s' "$out" | grep -q 'git hooks are not installed' && echo no || echo yes)" "$out"

G add -A >/dev/null 2>&1
G commit -q -m first >/dev/null 2>&1
report 'a failing pre-commit check stops the commit' "$(G rev-parse -q --verify HEAD >/dev/null 2>&1 && echo no || echo yes)"
touch "$REPO/ok"
G commit -q -m first >/dev/null 2>&1
report 'a passing pre-commit check lets the commit through' "$(G rev-parse -q --verify HEAD >/dev/null 2>&1 && echo yes || echo no)"
report 'pre-commit runs mise run ci:quick' "$(grep -qx 'mise run ci:quick' "$SCRATCH/mise.log" && echo yes || echo no)" "$(cat "$SCRATCH/mise.log" 2>/dev/null)"
G remote add origin "$REMOTE"
out=$(G push origin main 2>&1)
report 'a push lands' "$([ "$(git --git-dir="$REMOTE" rev-parse -q --verify refs/heads/main)" = "$(G rev-parse HEAD)" ] && echo yes || echo no)" "$out"
report 'a push runs no gate on this machine' "$([ "$(gates)" = 0 ] && echo yes || echo no)" "$(cat "$SCRATCH/mise.log")"
report 'without pushWarnings a push prints nothing of ours' "$(printf '%s' "$out" | grep -q '^!' && echo no || echo yes)" "$out"

# The gate runs in CI.
WF="$REPO/.depot/workflows/ci.yml"
report 'ci.yml runs the gate with CI set, on every push' "$(grep -q 'run: mise run ci$' "$WF" && grep -q 'CI: "true"' "$WF" && grep -q 'branches: \["\*\*"\]' "$WF" && echo yes || echo no)" "$(cat "$WF" 2>/dev/null)"
report 'ci.yml fetches the siblings at their pins, with the token Depot CI injects and the registry'"'"'s address' "$(grep -A4 'run: sh .agents/siblings checkout' "$WF" | grep -q 'DEPOT_TOKEN: ${{ secrets.DEPOT_TOKEN }}' && grep -A4 'run: sh .agents/siblings checkout' "$WF" | grep -q 'SIBLINGS_REGISTRY: ${{ vars.SIBLINGS_REGISTRY }}' && ! grep -q 'ENTIRE_' "$WF" && echo yes || echo no)" "$(cat "$WF")"
report 'a repository nobody reads publishes nothing' "$(! grep -q 'siblings publish' "$WF" && ! grep -q 'publish)' "$REPO/.agents/siblings" && echo yes || echo no)" "$(cat "$WF")"
SWF="$SIBLING/.depot/workflows/ci.yml"
report 'a repository another one reads publishes every pushed commit, before its gate' "$(grep -A4 'run: sh .agents/siblings publish' "$SWF" | grep -q 'DEPOT_TOKEN: ${{ secrets.DEPOT_TOKEN }}' && [ "$(grep -n 'siblings publish' "$SWF" | cut -d: -f1)" -lt "$(grep -n 'run: mise run ci$' "$SWF" | cut -d: -f1)" ] && grep -q '^  publish) publish ;;' "$SIBLING/.agents/siblings" && ! grep -q 'checkout)' "$SIBLING/.agents/siblings" && echo yes || echo no)" "$(cat "$SWF" 2>/dev/null)"
report 'ci.yml gives mise a GitHub token CI holds, never the job'"'"'s, which GitHub refuses' "$(grep -A3 'uses: jdx/mise-action@v2' "$WF" | grep -q 'github_token: ${{ secrets.MISE_GITHUB_TOKEN }}' && ! grep -qF 'github.token' "$WF" && echo yes || echo no)" "$(cat "$WF")"
report 'and installs the mise the baseline pins, never the latest' "$([ "$(grep -c 'uses: jdx/mise-action@v2' "$WF")" = "$(grep -cxF "          version: $MISE_MIN" "$WF")" ] && grep -qxF "          version: $MISE_MIN" "$WF" && echo yes || echo no)" "$(cat "$WF")"
report 'ci.yml carries the generated marker' "$(grep -qF 'Generated by mountaya/ai (scripts/apply.mjs)' "$WF" && echo yes || echo no)"
# A workflow written by hand installs the baseline's mise too, and a repository whose CI runs pins jq,
# which reads depot's answers.
printf 'name: ship\njobs:\n  ship:\n    steps:\n      - uses: jdx/mise-action@v2\n        with:\n          github_token: token\n' >"$REPO/.depot/workflows/ship.yml"
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'a workflow written by hand whose mise step names no version is flagged, by file and line' "$(printf '%s' "$out" | grep -qF ".depot/workflows/ship.yml:5 installs mise with no \`version: $MISE_MIN\`" && echo yes || echo no)" "$out"
printf 'name: ship\njobs:\n  ship:\n    steps:\n      - uses: jdx/mise-action@v2\n        with:\n          version: %s\n          github_token: token\n' "$MISE_MIN" >"$REPO/.depot/workflows/ship.yml"
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'and one that names the baseline'"'"'s is not' "$(! printf '%s' "$out" | grep -qF 'installs mise with no' && echo yes || echo no)" "$out"
mv "$REPO/.depot/workflows/ship.yml" "$SCRATCH/ship.yml"
report 'a repository whose CI runs and that pins no jq is told to pin the baseline'"'"'s' "$(printf '%s' "$out" | grep -qF "mise.toml pins no jq, and the scripts reading this repository's CI runs read depot's answers with it: pin jq = \"$(jq -r .toolchain.jq "$ROOT/workspace/baseline.json")\"" && echo yes || echo no)" "$out"
manifest '. + {runner: "depot-ubuntu-24.04-8", setup: ["make setup"], ciSetup: ["docker compose up -d --wait"], ciSecrets: ["LICENSE_KEY"]}'
render
report 'ci.yml takes the runner, the setup and the secrets from the manifest' "$(grep -q 'runs-on: depot-ubuntu-24.04-8' "$WF" && grep -q '^          make setup$' "$WF" && grep -q '^          docker compose up -d --wait$' "$WF" && [ "$(grep -c 'LICENSE_KEY: ${{ secrets.LICENSE_KEY }}' "$WF")" = 2 ] && echo yes || echo no)" "$(cat "$WF")"

# ciJobs splits the gate into jobs Depot CI runs in parallel. Without it, ci.yml is the one job above.
# ci_jobs <workflow> -> its job ids, in order; ci_job <workflow> <id> -> that job's lines.
ci_jobs() { awk '/^jobs:$/ { on = 1; next } on && /^  [a-z][a-z0-9-]*:$/ { sub(/^  /, ""); sub(/:$/, ""); printf "%s ", $0 }' "$1"; }
ci_job() { awk -v id="  $2:" '/^  [a-z][a-z0-9-]*:$/ { on = ($0 == id) } on' "$1"; }
cp "$WF" "$SCRATCH/ci.default.yml"
cp "$REPO/.agents/manifest.json" "$SCRATCH/manifest.default.json"
report 'without ciJobs, ci.yml is one job, gate, running mise run ci' "$([ "$(ci_jobs "$WF")" = 'gate ' ] && [ "$(grep -c '^        run: mise run ci$' "$WF")" = 1 ] && echo yes || echo no)" "$(cat "$WF")"
manifest '. + {ciJobs: [{name: "lint", run: "mise run lint", setup: []}, {name: "test", run: "mise run test", runner: "depot-ubuntu-24.04-16"}, {name: "build", run: "echo \"target: all\" && mise run build", setup: ["make deps"]}]}'
render
cp "$WF" "$SCRATCH/ci.jobs.yml"
report 'ciJobs renders one job per entry, in order, none waiting on another' "$([ "$(ci_jobs "$WF")" = 'lint test build ' ] && ! grep -q 'needs:' "$WF" && ! grep -q 'run: mise run ci$' "$WF" && echo yes || echo no)" "$(cat "$WF")"
shaped=yes
for id in lint test build; do
  j=$(ci_job "$WF" "$id")
  for line in '^    timeout-minutes: 90$' '^      CI: "true"$' '^          fetch-depth: 0$' '^      - uses: jdx/mise-action@v2$' '^        run: sh .agents/siblings checkout$' '^      - name: Gate$'; do
    printf '%s\n' "$j" | grep -q "$line" || shaped=no
  done
done
report 'each job is shaped as the one gate job: a timeout, CI set, a full checkout, mise, the siblings, a Gate step' "$shaped" "$(cat "$WF")"
report 'each job runs on its own runner, else the manifest'"'"'s' "$(ci_job "$WF" lint | grep -q '^    runs-on: depot-ubuntu-24.04-8$' && ci_job "$WF" test | grep -q '^    runs-on: depot-ubuntu-24.04-16$' && ci_job "$WF" build | grep -q '^    runs-on: depot-ubuntu-24.04-8$' && echo yes || echo no)" "$(cat "$WF")"
report 'setup: [] runs no Setup step, no setup runs the manifest'"'"'s setup and ciSetup, a setup of its own replaces them' "$(! ci_job "$WF" lint | grep -q 'name: Setup' && ci_job "$WF" test | grep -q '^          make setup$' && ci_job "$WF" test | grep -q '^          docker compose up -d --wait$' && ci_job "$WF" build | grep -q '^          make deps$' && ! ci_job "$WF" build | grep -qE '^          (make setup|docker compose)' && echo yes || echo no)" "$(cat "$WF")"
report 'each Gate step runs its job'"'"'s command, as a literal block where YAML would misread it plain' "$(ci_job "$WF" lint | grep -q '^        run: mise run lint$' && ci_job "$WF" test | grep -q '^        run: mise run test$' && ci_job "$WF" build | grep -A1 '^        run: |$' | grep -q '^          echo "target: all" && mise run build$' && echo yes || echo no)" "$(cat "$WF")"
report 'every job passes the secrets, to its setup and its gate' "$([ "$(ci_job "$WF" lint | grep -c 'LICENSE_KEY: ${{ secrets.LICENSE_KEY }}')" = 1 ] && [ "$(ci_job "$WF" test | grep -c 'LICENSE_KEY: ${{ secrets.LICENSE_KEY }}')" = 2 ] && [ "$(ci_job "$WF" build | grep -c 'LICENSE_KEY: ${{ secrets.LICENSE_KEY }}')" = 2 ] && echo yes || echo no)" "$(cat "$WF")"
report 'the header says the gate runs as parallel jobs, and AGENTS.md and CONTRIBUTING.md name them' "$(grep -q '^# The gate on Depot CI, as 3 jobs that run in parallel, each a check on the commit' "$WF" && grep -q 'split into jobs that run in parallel (`lint`, `test`, `build`), each job a check' "$REPO/AGENTS.md" && grep -q 'split into jobs that run in parallel (`lint`, `test`, `build`), and each job shows' "$REPO/CONTRIBUTING.md" && echo yes || echo no)" "$(cat "$WF")"
# A repository others read publishes each commit once, from its first job.
PUB="$SCRATCH/published/schemas"
mkdir -p "$SCRATCH/published" && cp -R "$SIBLING" "$PUB"
jq '. + {ciJobs: [{name: "test-1", run: "mise run test -- --shard 1/2"}, {name: "test-2", run: "mise run test -- --shard 2/2"}]}' "$SIBLING/.agents/manifest.json" >"$PUB/.agents/manifest.json"
node "$ROOT/scripts/apply.mjs" "$PUB" >/dev/null 2>&1
PWF="$PUB/.depot/workflows/ci.yml"
report 'a repository another one reads publishes each commit from its first job alone' "$([ "$(ci_jobs "$PWF")" = 'test-1 test-2 ' ] && [ "$(grep -c 'run: sh .agents/siblings publish' "$PWF")" = 1 ] && ci_job "$PWF" test-1 | grep -q 'run: sh .agents/siblings publish' && echo yes || echo no)" "$(cat "$PWF")"
rm -rf "$SCRATCH/published"
# refused <jq program> <message> <label>: apply --check refuses the manifest that program makes.
refused() {
  manifest "$1"
  out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
  report "$3" "$(printf '%s' "$out" | grep -qF -- "$2" && echo yes || echo no)" "$out"
}
refused '. + {ciJobs: "lint"}' 'manifest ciJobs must be a non-empty list of jobs' 'a ciJobs that is not a list is refused'
refused '. + {ciJobs: []}' 'manifest ciJobs must be a non-empty list of jobs' 'an empty ciJobs is refused'
refused '. + {ciJobs: ["lint"]}' 'manifest ciJobs[0] must be a job' 'a job that is not an object is refused'
refused '. + {ciJobs: [{run: "mise run lint"}]}' 'manifest ciJobs[0] name must be a job id' 'a job without a name is refused'
refused '. + {ciJobs: [{name: "Lint", run: "mise run lint"}]}' 'manifest ciJobs[0] name must be a job id' 'a job whose name is not a job id is refused'
refused '. + {ciJobs: [{name: "lint", run: "mise run lint"}, {name: "lint", run: "mise run test"}]}' 'manifest ciJobs names the job "lint" twice' 'two jobs of one name are refused'
refused '. + {ciJobs: [{name: "lint"}]}' 'manifest ciJobs[0] run must be a shell command' 'a job without a run is refused'
refused '. + {ciJobs: [{name: "lint", run: " "}]}' 'manifest ciJobs[0] run must be a shell command' 'a job with an empty run is refused'
refused '. + {ciJobs: [{name: "lint", run: "mise run lint", setup: "make deps"}]}' 'manifest ciJobs[0] setup must be a list of shell commands' 'a job setup that is not a list is refused'
refused '. + {ciJobs: [{name: "lint", run: "mise run lint"}, {name: "test", run: "mise run test", runner: "a laptop"}]}' 'manifest ciJobs[1] runner must be a Depot CI label' 'a job runner that is not a Depot label is refused'
refused '. + {ciJobs: [{name: "lint", run: "mise run lint", runner: "none"}]}' 'manifest ciJobs[0] runner cannot be "none"' 'a job runner "none" is refused'
refused '. + {ciJobs: [{name: "lint", run: "mise run lint", needs: ["test"]}]}' 'manifest ciJobs[0] has an unknown key "needs"' 'a job key it does not take is refused, by name'
render
report 'and a refused manifest renders nothing from it' "$(cmp -s "$WF" "$SCRATCH/ci.jobs.yml" && echo yes || echo no)" "$(cat "$WF")"
refused '. + {runner: "none", ciJobs: [{name: "lint", run: "mise run lint"}]}' 'manifest ciJobs splits the CI gate into jobs, and runner "none" renders no CI' 'ciJobs with runner "none" is refused'
cp "$SCRATCH/manifest.default.json" "$REPO/.agents/manifest.json"
cp "$REPO/mise.toml" "$SCRATCH/mise.default.toml"
printf 'min_version = "'"$MISE_MIN"'"\n\n[tasks.lint]\nrun = "true"\n' >"$REPO/mise.toml"
refused '. + {ciJobs: [{name: "lint", run: "mise run lint"}]}' 'manifest ciJobs splits the CI gate into jobs, and mise.toml has no `ci` task' 'ciJobs without a ci task is refused'
cp "$SCRATCH/mise.default.toml" "$REPO/mise.toml"
cp "$SCRATCH/manifest.default.json" "$REPO/.agents/manifest.json"
render
report 'without ciJobs again, ci.yml is byte for byte the one job it was' "$(cmp -s "$WF" "$SCRATCH/ci.default.yml" && echo yes || echo no)" "$(diff "$SCRATCH/ci.default.yml" "$WF")"
# Where no runner can build the repository, nothing rendered says a CI run happens: the gate
# runs where you work, and the siblings are read as they are checked out beside it.
PROSE=(AGENTS.md CONTRIBUTING.md .agents/README.md .githooks/pre-commit .githooks/pre-push .githooks/install .agents/siblings)
# snapshot <dir>: those files as the repository holds them now.
snapshot() { for f in "${PROSE[@]}"; do mkdir -p "$1/$(dirname "$f")" && cp "$REPO/$f" "$1/$f"; done; }
snapshot "$SCRATCH/depot"
# A claim that CI runs, builds, tests, fetches or publishes something, or a workflow file to read.
CI_CLAIM='CI (builds|runs |tests|could|cannot|publishes)|in CI|\.depot/workflows'
ci_claims() { (cd "$1" && grep -nE "$CI_CLAIM" "${PROSE[@]}"); }
report 'with a Depot runner, the rendered prose describes its CI run' "$([ -n "$(ci_claims "$REPO")" ] && echo yes || echo no)"
manifest '. + {runner: "none"}'
render
report 'runner "none" renders no workflow' "$([ ! -e "$WF" ] && [ ! -e "$REPO/.depot" ] && echo yes || echo no)"
report 'runner "none": no rendered file claims a CI run' "$([ -z "$(ci_claims "$REPO")" ] && echo yes || echo no)" "$(ci_claims "$REPO")"
report 'runner "none": AGENTS.md and CONTRIBUTING.md say the gate runs where you work and read the siblings as checked out' "$(grep -qF 'so the gate (`mise run ci`: tests and the build) runs where you work' "$REPO/AGENTS.md" && grep -qF -- '- The gate reads each sibling as it is checked out beside this one, and nothing checks one out at a pin.' "$REPO/AGENTS.md" && grep -qF '**The gate runs where you work.** No CI runner can build this repository' "$REPO/CONTRIBUTING.md" && grep -qF 'The gate reads the repositories beside this one as they are checked out, and nothing checks one out at a pin' "$REPO/CONTRIBUTING.md" && grep -qF 'Nothing runs the gate after a push, so run `mise run ci` on what you merge before you merge it.' "$REPO/CONTRIBUTING.md" && echo yes || echo no)" "$(cat "$REPO/AGENTS.md" "$REPO/CONTRIBUTING.md")"
report 'runner "none": .agents/README.md and the hooks say no CI runner builds the repository' "$(grep -qF 'and that no CI runner can build this repository' "$REPO/.agents/README.md" && grep -qF '| `siblings` | Records in `siblings.lock` the commit of each sibling checked out beside this one' "$REPO/.agents/README.md" && grep -qF 'which no CI runner can run here' "$REPO/.githooks/pre-commit" && grep -qF 'No CI runner can build this repository' "$REPO/.githooks/pre-push" && grep -qF 'Nothing runs the gate after a push any more' "$REPO/.githooks/install" && echo yes || echo no)" "$(cat "$REPO/.agents/README.md")"
out=$(cd "$REPO" && sh .agents/siblings checkout 2>&1)
report 'runner "none": .agents/siblings pins and checks, and has no checkout, which only CI ran' "$(printf '%s' "$out" | grep -qF 'Usage: sh .agents/siblings pin [<repository>...] | check' && ! grep -qE 'checkout|DEPOT_TOKEN|oras' "$REPO/.agents/siblings" && echo yes || echo no)" "$out"
manifest '. + {runner: "a laptop"}'
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'a runner that is not a Depot label is refused' "$(printf '%s' "$out" | grep -q 'manifest runner must be a Depot CI label' && echo yes || echo no)" "$out"
manifest 'del(.runner)'
render
snapshot "$SCRATCH/depot-again"
report 'with a Depot runner again, every one of those files is byte for byte what it was' "$(diff -r "$SCRATCH/depot" "$SCRATCH/depot-again" >/dev/null && echo yes || echo no)" "$(diff -r "$SCRATCH/depot" "$SCRATCH/depot-again")"
# A ciJobs of one job that is not `mise run ci` splits nothing: CI runs that part of the gate in its
# place, so no rendered file says CI runs the gate, and each names what CI runs and sends the whole
# gate to where you work.
cp "$WF" "$SCRATCH/ci.whole.yml"
manifest '. + {ciJobs: [{name: "linux", run: "mise run ci:linux"}]}'
render
report 'a lone job that is not the gate renders as that job alone' "$([ "$(ci_jobs "$WF")" = 'linux ' ] && ci_job "$WF" linux | grep -q '^        run: mise run ci:linux$' && ! grep -q 'run: mise run ci$' "$WF" && echo yes || echo no)" "$(cat "$WF")"
# A claim that CI runs the whole gate, in any of the files that make one.
WHOLE_GATE='the gate, `mise run ci` \(tests and the build\)(, split|, each)|Every push to Entire runs the gate|CI runs the gate either way|run in CI on every push|that runs in CI once the push lands|The gate runs in CI now|runs locally|^# The gate'
whole_gate() { (cd "$REPO" && grep -nE "$WHOLE_GATE" "${PROSE[@]}" .depot/workflows/ci.yml); }
report 'a lone job that is not the gate: no rendered file says CI runs the whole gate' "$([ -z "$(whole_gate)" ] && echo yes || echo no)" "$(whole_gate)"
report 'a lone job that is not the gate: each file names what CI runs and leaves the whole gate to where you work' "$(grep -qF '# Part of the gate on Depot CI, as one job, a check on the commit in Entire: `mise run ci:linux`.' "$WF" && grep -qF '): `mise run ci:linux`, part of the gate, as one job, a check on the commit. The whole gate, `mise run ci` (tests and the build), runs only where you work.' "$REPO/AGENTS.md" && grep -qF 'Every push to Entire runs `mise run ci:linux`, part of the gate, on Depot CI' "$REPO/CONTRIBUTING.md" && grep -qF 'The whole gate, `mise run ci` (tests and the build), runs only where you work: run it before you push.' "$REPO/CONTRIBUTING.md" && grep -qF 'CI runs only part of the gate either way, so run `mise run ci` on what you merge before you merge it.' "$REPO/CONTRIBUTING.md" && grep -qF 'of which CI runs only part on every push' "$REPO/.githooks/pre-commit" && grep -qF 'CI runs part of it once the push lands' "$REPO/.githooks/pre-push" && grep -qF 'No hook runs the gate after a push any more' "$REPO/.githooks/install" && echo yes || echo no)" "$(cat "$WF" "$REPO/AGENTS.md" "$REPO/CONTRIBUTING.md")"
manifest '. + {ciJobs: [{name: "linux", run: "echo `uname` &&\nmise run ci:linux"}]}'
render
report 'a lone job whose command Markdown cannot quote is named by its job' "$(grep -qF '): the `linux` job'"'"'s command, part of the gate' "$REPO/AGENTS.md" && grep -qF 'in Entire: the `linux` job'"'"'s command.' "$WF" && echo yes || echo no)" "$(cat "$WF" "$REPO/AGENTS.md")"
manifest 'del(.ciJobs)'
render
snapshot "$SCRATCH/depot-whole"
report 'without the lone job, every file is byte for byte what it was' "$(cmp -s "$WF" "$SCRATCH/ci.whole.yml" && diff -r "$SCRATCH/depot" "$SCRATCH/depot-whole" >/dev/null && echo yes || echo no)" "$(diff "$SCRATCH/ci.whole.yml" "$WF"; diff -r "$SCRATCH/depot" "$SCRATCH/depot-whole")"
printf 'min_version = "'"$MISE_MIN"'"\n\n[tasks.ci]\nrun = "true"\n\n[tasks."ci:quick"]\nrun = "test -f ok"\n\n[tasks.lint]\nrun = "true"\n\n[tasks.deploy]\nrun = "true"\n' >"$REPO/mise.toml"
render
report 'where a deploy task exists, ci.yml is called by ship.yml and has no push trigger' "$(grep -q '^  workflow_call: {}' "$WF" && ! grep -q '^  push:' "$WF" && echo yes || echo no)" "$(cat "$WF")"

# pre-push warns, in orange where a terminal shows it, and never stops a push.
manifest '. + {pushWarnings: [{paths: ["migrations"], change: "added", title: "This push adds migrations", message: "Apply them once CI passes."}]}'
render
G add -A >/dev/null 2>&1
G commit -q -m configured >/dev/null 2>&1
G push -q origin main >/dev/null 2>&1
mkdir -p "$REPO/migrations"
printf 'select 1;\n' >"$REPO/migrations/001.sql"
G add -A >/dev/null 2>&1
G commit -q -m migration >/dev/null 2>&1
out=$(G push origin main 2>&1)
report 'a push of main adding a migration warns, naming the file and the next step' "$(printf '%s' "$out" | grep -q 'This push adds migrations' && printf '%s' "$out" | grep -q 'migrations/001.sql' && printf '%s' "$out" | grep -q 'Apply them once CI passes.' && echo yes || echo no)" "$out"
report 'and the push still lands' "$([ "$(git --git-dir="$REMOTE" rev-parse refs/heads/main)" = "$(G rev-parse HEAD)" ] && echo yes || echo no)"
report 'without a terminal the warning carries no colour codes' "$(printf '%s' "$out" | grep -q "$(printf '\033')" && echo no || echo yes)"
report 'the hook names the orange it prints to a terminal' "$(grep -q '38;5;208m' "$REPO/.githooks/pre-push" && echo yes || echo no)"
printf 'select 2;\n' >"$REPO/migrations/001.sql"
G commit -q -am edited >/dev/null 2>&1
out=$(G push origin main 2>&1)
report 'an edit to an existing migration is not an added one' "$(printf '%s' "$out" | grep -q 'This push adds migrations' && echo no || echo yes)" "$out"
G checkout -q -b topic >/dev/null 2>&1
printf 'select 3;\n' >"$REPO/migrations/002.sql"
G add -A >/dev/null 2>&1
G commit -q -m topic >/dev/null 2>&1
out=$(G push origin topic 2>&1)
report 'a topic push does not warn: only main ships' "$(printf '%s' "$out" | grep -q 'This push adds migrations' && echo no || echo yes)" "$out"
G checkout -q main >/dev/null 2>&1
G merge -q --ff-only topic >/dev/null 2>&1
out=$(G push --no-verify origin main 2>&1)
report '--no-verify skips the warning' "$(printf '%s' "$out" | grep -q 'This push adds migrations' && echo no || echo yes)" "$out"
G update-ref -d refs/remotes/origin/main >/dev/null 2>&1
G commit -q --allow-empty -m 'no tracking ref' >/dev/null 2>&1
out=$(G push origin main 2>&1)
report 'without origin/main to compare against, the push goes through quietly' "$([ "$(git --git-dir="$REMOTE" rev-parse refs/heads/main)" = "$(G rev-parse HEAD)" ] && ! printf '%s' "$out" | grep -q 'This push adds' && echo yes || echo no)" "$out"
G commit -q --allow-empty -m 'hook breaks' >/dev/null 2>&1
out=$(cd "$REPO" && PATH="$SCRATCH/bin:$PATH" GIT_DIR=/nonexistent sh .githooks/pre-push origin "$REMOTE" </dev/null 2>&1)
rc=$?
report 'a hook that cannot even find its repository exits 0' "$([ $rc -eq 0 ] && echo yes || echo no)" "exit $rc: $out"
manifest '. + {pushWarnings: [{paths: [], change: "added", title: "x", message: "y"}]}'
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'a warning without paths is refused' "$(printf '%s' "$out" | grep -q 'manifest pushWarnings must be a list of warnings' && echo yes || echo no)" "$out"
manifest 'del(.pushWarnings)'

# Siblings: pinned by a person, published as git bundles by their own CI, fetched at their pins in CI.
S commit -q --allow-empty -m 'sibling: not pushed'
out=$(cd "$REPO" && sh .agents/siblings pin 2>&1)
report 'pin refuses a commit no remote branch holds' "$(printf '%s' "$out" | grep -q 'which no remote branch holds' && grep -qx "schemas $S0" "$REPO/siblings.lock" && echo yes || echo no)" "$out"
S push -q origin main
A=$(S rev-parse HEAD)
printf 'wip\n' >>"$SIBLING/file"
out=$(cd "$REPO" && sh .agents/siblings pin 2>&1)
report 'pin refuses a sibling with uncommitted work' "$(printf '%s' "$out" | grep -q 'uncommitted or untracked files' && echo yes || echo no)" "$out"
S checkout -q -- file
out=$(cd "$REPO" && sh .agents/siblings pin 2>&1)
report 'pin writes the pushed commit of each sibling' "$(grep -qx "schemas $A" "$REPO/siblings.lock" && echo yes || echo no)" "$out"
report 'check passes on that lock' "$( (cd "$REPO" && sh .agents/siblings check) >/dev/null 2>&1 && echo yes || echo no)"
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'apply --check accepts that lock' "$(printf '%s' "$out" | grep -q 'siblings.lock' && echo no || echo yes)" "$out"
report 'and asks for the oras the bundles move with' "$(printf '%s' "$out" | grep -q 'mise.toml pins no oras, and this repository'"'"'s CI publishes or fetches sibling bundles' && echo yes || echo no)" "$out"
awk -v v="$(jq -r .toolchain.oras "$ROOT/workspace/baseline.json")" '{ print } /^min_version/ { print ""; print "[tools]"; print "oras = \"" v "\"" }' "$REPO/mise.toml" >"$SCRATCH/mise.toml" && mv "$SCRATCH/mise.toml" "$REPO/mise.toml"
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'pinned, it asks no more' "$(printf '%s' "$out" | grep -q 'pins no oras' && echo no || echo yes)" "$out"
printf 'other 0123456789012345678901234567890123456789\n' >>"$REPO/siblings.lock"
out=$(cd "$REPO" && sh .agents/siblings check 2>&1)
report 'check refuses a lock pinning a repository that is not a sibling' "$(printf '%s' "$out" | grep -q 'pins other, which .agents/manifest.json does not list' && echo yes || echo no)" "$out"
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'apply --check refuses it too' "$(printf '%s' "$out" | grep -q 'siblings.lock pins other' && echo yes || echo no)" "$out"
(cd "$REPO" && sh .agents/siblings pin) >/dev/null 2>&1
manifest '. + {siblings: ["schemas", "unpublished"]}'
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'a sibling on Entire whose CI publishes no bundle is refused' "$(printf '%s' "$out" | grep -q 'unpublished is a sibling on Entire, and its CI publishes no bundle' && echo yes || echo no)" "$out"
manifest '. + {siblings: ["schemas"]}'
render
G add -A >/dev/null 2>&1
G commit -q -m pinned >/dev/null 2>&1

# The sibling's CI publishes through the real oras, to an OCI layout per repository where CI
# reaches Depot's registry: a fresh clone each run, as a job checks the commit out.
REAL_ORAS=$(command -v oras) || { echo "oras is required to run these tests: mise.toml pins it"; exit 2; }
LAYOUTS="$SCRATCH/registry"
ORAS_LOG="$SCRATCH/oras.log"
export REAL_ORAS LAYOUTS ORAS_LOG
mkdir -p "$SCRATCH/orasbin"
cat >"$SCRATCH/orasbin/oras" <<'FAKE'
#!/usr/bin/env bash
set -eu
# As mise's shim does in CI: the version comes from a mise.toml in the directory it runs in, or above.
dir=$PWD
while [ "$dir" != / ] && ! grep -qs '^oras = ' "$dir/mise.toml"; do dir=$(dirname "$dir"); done
if ! grep -qs '^oras = ' "$dir/mise.toml"; then
  echo "mise ERROR No version is set for shim: oras" >&2
  exit 1
fi
cmd=$1
shift
if [ "$cmd" = login ]; then
  printf 'login %s %s\n' "$*" "$(cat)" >>"$ORAS_LOG"
  exit 0
fi
sub=()
if [ "$cmd" = manifest ]; then
  sub=("$1")
  shift
fi
args=()
for arg in "$@"; do
  case $arg in reg.example/siblings/*) arg="$LAYOUTS/${arg#reg.example/siblings/}" ;; esac
  args+=("$arg")
done
printf '%s\n' "$cmd" >>"$ORAS_LOG"
exec "$REAL_ORAS" "$cmd" ${sub[@]+"${sub[@]}"} --oci-layout "${args[@]}"
FAKE
chmod +x "$SCRATCH/orasbin/oras"
bundles() { PATH="$SCRATCH/orasbin:$PATH" DEPOT_TOKEN=job-token SIBLINGS_REGISTRY=reg.example/siblings "$@"; }
published() { "$REAL_ORAS" manifest fetch --oci-layout "$LAYOUTS/schemas:$1" 2>/dev/null; }
main_at() { published main | sed -n 's/.*"org\.opencontainers\.image\.revision": *"\([0-9a-f]*\)".*/\1/p'; }
SCI="$SCRATCH/sibling-ci"
git clone -q "$REMOTES/schemas" "$SCI/a"
out=$(cd "$SCI/a" && bundles sh .agents/siblings publish 2>&1)
report 'publish pushes the commit as a bundle, and main with it on a push of main' "$(published "$A" >/dev/null && [ "$(main_at)" = "$A" ] && echo yes || echo no)" "$out"
report 'publish logs in once, with the token Depot CI injects' "$([ "$(grep -c '^login' "$ORAS_LOG")" = 1 ] && grep -qx 'login --username x-token --password-stdin reg.example job-token' "$ORAS_LOG" && echo yes || echo no)" "$(cat "$ORAS_LOG")"
GIT_COMMITTER_DATE="@$(($(date +%s) + 30)) +0000" S commit -q --allow-empty -m 'next on main'
S push -q origin main
B=$(S rev-parse HEAD)
git clone -q "$REMOTES/schemas" "$SCI/b"
out=$(cd "$SCI/b" && bundles sh .agents/siblings publish 2>&1)
report 'a newer push of main moves main' "$([ "$(main_at)" = "$B" ] && echo yes || echo no)" "$out"
out=$(cd "$SCI/a" && bundles sh .agents/siblings publish 2>&1)
report 'a run of an older main that publishes last leaves main at the newer one' "$([ "$(main_at)" = "$B" ] && printf '%s' "$out" | grep -q 'main stays at' && echo yes || echo no)" "$out"
S checkout -q -b try
S commit -q --allow-empty -m 'unreleased work on a branch'
S push -q origin try
T=$(S rev-parse HEAD)
git clone -q -b try "$REMOTES/schemas" "$SCI/try"
out=$(cd "$SCI/try" && bundles sh .agents/siblings publish 2>&1)
report 'a push of another branch publishes its commit and leaves main alone' "$(published "$T" >/dev/null && [ "$(main_at)" = "$B" ] && echo yes || echo no)" "$out"

# CI here: a fresh checkout of this repository alone.
ci_clone() { rm -rf "$SCRATCH/ci" && mkdir -p "$SCRATCH/ci" && git clone -q "$REPO" "$SCRATCH/ci/repo"; }
CI_HOME="$SCRATCH/ci"
ci_clone
# env -u: in Depot CI, where this suite runs too, every step's environment already holds DEPOT_TOKEN.
out=$(cd "$CI_HOME/repo" && env -u SIBLINGS_REGISTRY PATH="$SCRATCH/orasbin:$PATH" DEPOT_TOKEN=job-token sh .agents/siblings checkout 2>&1)
report 'checkout needs the address of the registry' "$(printf '%s' "$out" | grep -q 'SIBLINGS_REGISTRY is not set' && [ ! -e "$CI_HOME/schemas" ] && echo yes || echo no)" "$out"
out=$(cd "$CI_HOME/repo" && env -u DEPOT_TOKEN PATH="$SCRATCH/orasbin:$PATH" SIBLINGS_REGISTRY=reg.example/siblings sh .agents/siblings checkout 2>&1)
report 'checkout needs the token Depot CI injects' "$(printf '%s' "$out" | grep -q 'DEPOT_TOKEN is not set' && echo yes || echo no)" "$out"
out=$(cd "$CI_HOME/repo" && bundles sh .agents/siblings checkout 2>&1)
report 'checkout fetches each sibling beside it, at its pin, from its bundle' "$([ "$(git -C "$CI_HOME/schemas" rev-parse HEAD 2>/dev/null)" = "$A" ] && [ -z "$(git -C "$CI_HOME/schemas" status --porcelain 2>/dev/null)" ] && echo yes || echo no)" "$out"
report 'with origin/main where the sibling'"'"'s main is now' "$([ "$(git -C "$CI_HOME/schemas" rev-parse origin/main 2>/dev/null)" = "$B" ] && git -C "$CI_HOME/schemas" merge-base --is-ancestor "$A" origin/main && echo yes || echo no)" "$out"
out=$(cd "$CI_HOME/repo" && bundles sh .agents/siblings checkout 2>&1)
report 'checkout never overwrites a sibling already there' "$(printf '%s' "$out" | grep -q 'already exists' && echo yes || echo no)" "$out"
(cd "$REPO" && sh .agents/siblings pin schemas) >/dev/null 2>&1
report 'a pin may name an unreleased commit on any pushed branch' "$(grep -qx "schemas $T" "$REPO/siblings.lock" && echo yes || echo no)"
G commit -q -am 'pin the branch' >/dev/null 2>&1
ci_clone
out=$(cd "$CI_HOME/repo" && bundles sh .agents/siblings checkout 2>&1)
report 'a sibling pinned off its main is fetched, and is not on its main' "$([ "$(git -C "$CI_HOME/schemas" rev-parse HEAD 2>/dev/null)" = "$T" ] && ! git -C "$CI_HOME/schemas" merge-base --is-ancestor "$T" origin/main && echo yes || echo no)" "$out"
S commit -q --allow-empty -m 'pushed, and its CI has not run yet'
S push -q origin try
(cd "$REPO" && sh .agents/siblings pin schemas) >/dev/null 2>&1
G commit -q -am 'pin a commit not yet published' >/dev/null 2>&1
ci_clone
out=$(cd "$CI_HOME/repo" && bundles env SIBLINGS_WAIT_SECONDS=0 sh .agents/siblings checkout 2>&1)
report 'a pinned commit with no bundle yet says to re-run its CI on it, or re-pin' "$(printf '%s' "$out" | grep -q "The registry holds no bundle of schemas at $(S rev-parse HEAD)\." && printf '%s' "$out" | grep -qF "re-run its CI on $(S rev-parse HEAD), or re-pin schemas" && ! printf '%s' "$out" | grep -q 'waiting' && echo yes || echo no)" "$out"
# main rewritten. The commit main was is still on a branch, so the two histories diverge, and
# the newer commit time tells.
S push -q origin "$B:refs/heads/keep"
S checkout -q --orphan rewritten
GIT_COMMITTER_DATE="@$(($(date +%s) + 60)) +0000" S commit -q -m 'main, rewritten'
S push -q -f origin rewritten:main
R=$(S rev-parse HEAD)
git clone -q --no-local "$REMOTES/schemas" "$SCI/rewritten"
out=$(cd "$SCI/rewritten" && bundles sh .agents/siblings publish 2>&1)
report 'a rewritten main whose old commit is still on a branch moves main, by its newer commit time' "$(git -C "$SCI/rewritten" cat-file -e "$B^{commit}" && [ "$(main_at)" = "$R" ] && echo yes || echo no)" "$out"
# Rewritten again, and nothing holds the commit main was: a checkout cannot know it at all.
S push -q origin --delete keep try
GIT_COMMITTER_DATE="@$(($(date +%s) + 90)) +0000" S commit -q --amend -m 'main, rewritten again'
S push -q -f origin rewritten:main
R2=$(S rev-parse HEAD)
git clone -q --no-local "$REMOTES/schemas" "$SCI/again"
out=$(cd "$SCI/again" && bundles sh .agents/siblings publish 2>&1)
report 'a rewritten main whose old commit no checkout holds moves main, by its newer commit time' "$(! git -C "$SCI/again" cat-file -e "$R^{commit}" 2>/dev/null && [ "$(main_at)" = "$R2" ] && echo yes || echo no)" "$out"
manifest '. + {devSiblings: ["sib"]}'
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'a manifest still naming devSiblings is refused' "$(printf '%s' "$out" | grep -q 'manifest devSiblings is gone' && echo yes || echo no)" "$out"
manifest 'del(.devSiblings) | del(.siblings)'
render
report 'without siblings, .agents/siblings answers impact and gate alone, and a leftover lock is reported' "$(grep -qF 'Usage: sh .agents/siblings impact | gate' "$REPO/.agents/siblings" && ! grep -q '^pin()' "$REPO/.agents/siblings" && node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1 | grep -q 'siblings.lock exists, and .agents/manifest.json lists no siblings' && echo yes || echo no)"
rm -f "$REPO/siblings.lock"

printf 'min_version = "'"$MISE_MIN"'"\n\n[tasks.ci]\nrun = "true"\n\n[tasks.lint]\nrun = "true"\n' >"$REPO/mise.toml"
render
report 'without a ci:quick task there is no pre-commit' "$([ ! -e "$REPO/.githooks/pre-commit" ] && [ -e "$REPO/.githooks/pre-push" ] && echo yes || echo no)"
manifest '. + {ci: {prePush: ["true"]}}'
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'a manifest that still declares ci is refused' "$(printf '%s' "$out" | grep -q 'manifest ci is gone' && echo yes || echo no)" "$out"
rm -rf "$SCRATCH"

# siblings.lock is what was tested: pre-commit stops while any sibling is uncommitted or unpushed,
# pins each sibling whose HEAD moved and stages the lock, pre-push stops a push carrying no lock or a pin CI could never fetch, status says where each pin
# stands, and CI's checkout waits for a bundle not published yet. A consumer reads two siblings,
# each with a bare remote. A sibling's origin names it on Entire, as a clone's does, and pushes to
# its bare remote. A fake depot answers from $FAKES/runs, one "<commit> <status>" line per run, and
# fails as a machine not logged in would while $FAKES/logged-out exists.
echo
echo "apply.mjs: siblings.lock pins what was tested"
FAKES=$(mktemp -d)
export FAKES
CONS="$FAKES/consumer"
mkdir -p "$FAKES/remotes" "$FAKES/bin" "$FAKES/orasbin" "$FAKES/sleepbin" "$FAKES/bundles"
cat >"$FAKES/bin/mise" <<'FAKE'
#!/bin/sh
case "$1 ${2:-}" in "run ci:quick") exit 0 ;; esac
exit 1
FAKE
cat >"$FAKES/bin/depot" <<'FAKE'
#!/bin/sh
printf '%s\n' "$*" >>"$FAKES/depot.log"
if [ -e "$FAKES/logged-out" ]; then echo 'missing API token, please run `depot login`' >&2; exit 1; fi
# A run, described: its ci.yml has the status listed for it, and its mirror.yml fails while
# $FAKES/mirror-failed exists, which makes the run's own status failed, as depot reports a run.
if [ "$1 $2" = "ci status" ]; then
  status=$(cat "$FAKES/status/$3" 2>/dev/null) || { echo "run $3 not found" >&2; exit 1; }
  mirror=finished
  run=$status
  if [ -e "$FAKES/mirror-failed" ]; then mirror=failed; run=failed; fi
  printf '{"run_id": "%s", "status": "%s", "workflows": [{"status": "%s", "workflow_path": "ci.yml", "jobs": [{"status": "%s", "attempts": [{"attempt_id": "att_%s"}]}]}, {"status": "%s", "workflow_path": "mirror.yml", "jobs": []}]}\n' "$3" "$run" "$status" "$status" "$3" "$mirror"
  exit 0
fi
repo=""
sha=""
while [ "$#" -gt 0 ]; do
  case "$1" in --repo) repo=$2; shift ;; --sha) sha=$2; shift ;; esac
  shift
done
# Every run on the commit, the latest first and created last, as depot lists them: over many
# lines, or on one while $FAKES/compact exists. The latest is run_<commit>, an earlier one
# run_<commit>_<n>.
statuses=$(awk -v s="$sha" '$1 == s { r[n++] = $2 } END { for (i = n - 1; i >= 0; i--) print r[i] }' "$FAKES/runs" 2>/dev/null)
if [ -z "$statuses" ]; then echo null; exit 0; fi
short=$(printf '%s' "$sha" | cut -c1-7)
mkdir -p "$FAKES/status"
n=0
{
  printf '['
  for status in $statuses; do
    id="run_$short"
    [ "$n" -eq 0 ] || { id="run_${short}_$n"; printf ','; }
    printf '%s\n' "$status" >"$FAKES/status/$id"
    run=$status
    [ ! -e "$FAKES/mirror-failed" ] || run=failed
    printf '{"run_id": "%s", "repo": "%s", "sha": "%s", "status": "%s", "created_at": "2026-11-04T00:00:%02dZ", "trigger": "push", "ref": "refs/heads/main"}' "$id" "$repo" "$sha" "$run" "$((50 - n))"
    n=$((n + 1))
  done
  printf ']\n'
} | if [ -e "$FAKES/compact" ]; then cat; else awk '{ gsub(/\[\{/, "[\n  {\n    "); gsub(/\}\]/, "\n  }\n]"); gsub(/\},\{/, "\n  },\n  {\n    "); gsub(/", "/, "\",\n    \""); print }'; fi
FAKE
chmod +x "$FAKES/bin/mise" "$FAKES/bin/depot"
: >"$FAKES/runs"
# ran <commit> <status>: the sibling's CI has a run on <commit>, the latest one.
ran() { printf '%s %s\n' "$1" "$2" >>"$FAKES/runs"; }
short7() { printf '%s' "$1" | cut -c1-7; }
# X <sibling> <git args>: git in a sibling, as its author.
X() { sibling=$1; shift; git -C "$FAKES/$sibling" -c user.name=test -c user.email=test@example.com "$@"; }
# advance <sibling> <subject> [push]: a commit in the sibling, pushed when asked.
advance() { X "$1" commit -q --allow-empty -m "$2" && if [ "${3:-}" = push ]; then X "$1" push -q origin HEAD 2>/dev/null; fi; }
# C <git args>: git in the consumer, its hooks on the fake mise and depot.
C() { PATH="$FAKES/bin:$PATH" git -C "$CONS" -c user.name=test -c user.email=test@example.com "$@"; }
# pins <commit>: the siblings.lock that commit holds.
pins() { C show "$1:siblings.lock" 2>/dev/null; }
# siblings_sh <args>: .agents/siblings in the consumer, on the fake depot.
siblings_sh() { (cd "$CONS" && PATH="$FAKES/bin:$PATH" sh .agents/siblings "$@" 2>&1); }
for name in schemas ai; do
  git init -q --bare -b main "$FAKES/remotes/$name.git"
  git init -q -b main "$FAKES/$name"
  X "$name" remote add origin "entire://forge.example/et/acme/$name"
  X "$name" remote set-url --push origin "$FAKES/remotes/$name.git"
done
git init -q --bare -b main "$FAKES/remotes/consumer.git"
git init -q -b main "$CONS"
mkdir -p "$CONS/.agents"
cat >"$CONS/.agents/manifest.json" <<'JSON'
{
  "plugins": [],
  "mcp": [],
  "permissions": { "deny": [], "allow": [] },
  "siblings": ["schemas", "ai"],
  "pushWarnings": [{ "paths": ["migrations"], "change": "added", "title": "This push adds migrations", "message": "Apply them once CI passes." }]
}
JSON
printf 'min_version = "'"$MISE_MIN"'"\n\n[tasks.ci]\nrun = "true"\n\n[tasks."ci:quick"]\nrun = "true"\n\n[tasks.lint]\nrun = "true"\n' >"$CONS/mise.toml"
printf '# consumer\n' >"$CONS/AGENTS.md"
node "$ROOT/scripts/apply.mjs" "$CONS" >/dev/null 2>&1
C remote add origin "$FAKES/remotes/consumer.git"
advance schemas 'schemas: first' push
advance ai 'ai: first' push
S1=$(X schemas rev-parse HEAD)
A1=$(X ai rev-parse HEAD)

# A clone that committed without its hooks, as a fresh `git init` does before setup: pre-push stops
# the push CI's checkout would stop, and the lock pin then writes goes into the next commit.
FRESH="$FAKES/fresh"
git init -q --bare -b main "$FAKES/remotes/fresh.git"
git init -q -b main "$FRESH"
mkdir -p "$FRESH/.agents"
cp "$CONS/.agents/manifest.json" "$FRESH/.agents/manifest.json"
cp "$CONS/mise.toml" "$FRESH/mise.toml"
printf '# fresh\n' >"$FRESH/AGENTS.md"
node "$ROOT/scripts/apply.mjs" "$FRESH" >/dev/null 2>&1
F() { PATH="$FAKES/bin:$PATH" git -C "$FRESH" -c user.name=test -c user.email=test@example.com "$@"; }
fresh_landed() { [ "$(git --git-dir="$FAKES/remotes/fresh.git" rev-parse -q --verify refs/heads/main)" = "$(F rev-parse HEAD)" ]; }
F remote add origin "$FAKES/remotes/fresh.git"
printf 'init\n' >"$FRESH/file"
F add file
F commit -q --no-verify -m init >/dev/null 2>&1
out=$(F push origin main 2>&1)
rc=$?
report 'pre-push stops a push whose commit carries no siblings.lock, saying how to write and commit it' "$([ $rc -ne 0 ] && ! fresh_landed && printf '%s' "$out" | grep -qF "$(short7 "$(F rev-parse HEAD)") carries no siblings.lock, so CI cannot know which sibling commits to test it against." && printf '%s' "$out" | grep -qF 'sh .agents/siblings pin, then commit siblings.lock and push again.' && printf '%s' "$out" | grep -q 'so nothing was pushed' && echo yes || echo no)" "$out"
(cd "$FRESH" && PATH="$FAKES/bin:$PATH" sh .agents/siblings pin) >/dev/null 2>&1
printf 'two\n' >>"$FRESH/file"
out=$(F commit -q -m partial -- file 2>&1)
report 'git commit <paths> with a lock no commit carries stops, saying to commit it with the paths' "$([ "$(F log -1 --format=%s)" = init ] && printf '%s' "$out" | grep -qF 'siblings.lock is not committed yet' && printf '%s' "$out" | grep -qF 'git commit <paths> siblings.lock' && echo yes || echo no)" "$out"
F add file
out=$(F commit -q -m pinned 2>&1)
report 'a lock pin wrote and nobody staged goes into the next commit' "$([ "$(F log -1 --format=%s)" = pinned ] && F show HEAD:siblings.lock 2>/dev/null | grep -qx "schemas $S1" && F show HEAD:siblings.lock 2>/dev/null | grep -qx "ai $A1" && [ -z "$(F status --porcelain -- siblings.lock)" ] && echo yes || echo no)" "$out $(F status --porcelain -- siblings.lock)"
ran "$S1" finished
ran "$A1" finished
out=$(F push origin main 2>&1)
report 'and once the pushed commit carries it, the push lands' "$(fresh_landed && echo yes || echo no)" "$out"
rm -rf "$FRESH" "$FAKES/remotes/fresh.git"

printf 'one\n' >"$CONS/file"
C add -A
out=$(C commit -q -m first 2>&1)
report 'the first commit pins each sibling at its HEAD and commits siblings.lock' "$(pins HEAD | grep -qx "schemas $S1" && pins HEAD | grep -qx "ai $A1" && [ -z "$(C status --porcelain)" ] && echo yes || echo no)" "$out"

advance schemas 'schemas: add the trails' push
advance schemas 'schemas: name the trails' push
S2=$(X schemas rev-parse HEAD)
printf 'two\n' >>"$CONS/file"
C add file
out=$(C commit -q -m second 2>&1)
report 'git commit re-pins only the sibling whose HEAD moved, staged with the change' "$(pins HEAD | grep -qx "schemas $S2" && pins HEAD | grep -qx "ai $A1" && [ "$(C log -1 --format=%s)" = second ] && [ -z "$(C status --porcelain)" ] && echo yes || echo no)" "$out"
report 'and prints the move with the subjects it moves over' "$(printf '%s' "$out" | grep -qF "siblings.lock: schemas $(short7 "$S1") -> $(short7 "$S2"), 2 commits forward:" && printf '%s' "$out" | grep -q 'schemas: add the trails' && printf '%s' "$out" | grep -q 'schemas: name the trails' && ! printf '%s' "$out" | grep -q 'siblings.lock: ai' && echo yes || echo no)" "$out"

printf 'wip\n' >"$FAKES/ai/wip"
printf 'three\n' >>"$CONS/file"
C add file
out=$(C commit -q -m unmoved 2>&1)
report 'a sibling with uncommitted work whose HEAD has not moved stops the commit, listing that work' "$([ "$(C log -1 --format=%s)" = second ] && printf '%s' "$out" | grep -qF '../ai has uncommitted or untracked files, which CI could never fetch:' && printf '%s' "$out" | grep -qxF '    ?? wip' && printf '%s' "$out" | grep -qF 'Commit them on a branch and push it, then commit again.' && printf '%s' "$out" | grep -q 'so nothing was committed' && echo yes || echo no)" "$out"
for n in 01 02 03 04 05 06 07 08 09 10 11 12; do printf 'wip\n' >"$FAKES/ai/wip$n"; done
out=$(C commit -q -m unmoved 2>&1)
report 'and past ten paths, says how many more there are' "$([ "$(C log -1 --format=%s)" = second ] && [ "$(printf '%s\n' "$out" | grep -c '^    ?? wip')" = 10 ] && printf '%s' "$out" | grep -qxF '    ... and 3 more' && echo yes || echo no)" "$out"
rm -f "$FAKES/ai"/wip*
out=$(C commit -q -m unmoved 2>&1)
report 'once that work is gone, the commit goes through' "$([ "$(C log -1 --format=%s)" = unmoved ] && echo yes || echo no)" "$out"

advance schemas 'schemas: third' push
printf 'wip\n' >"$FAKES/schemas/wip"
printf 'four\n' >>"$CONS/file"
C add file
out=$(C commit -q -m blocked 2>&1)
report 'a moved sibling with uncommitted work stops the commit, saying what to do and never to drift past it' "$([ "$(C log -1 --format=%s)" = unmoved ] && printf '%s' "$out" | grep -q '../schemas has uncommitted or untracked files' && ! printf '%s' "$out" | grep -q 'SIBLINGS_ALLOW_DRIFT' && printf '%s' "$out" | grep -q 'so nothing was committed' && echo yes || echo no)" "$out"
rm -f "$FAKES/schemas/wip"
advance schemas 'schemas: not pushed'
out=$(C commit -q -m blocked 2>&1)
report 'a moved sibling whose HEAD no remote branch holds stops the commit, naming the push' "$([ "$(C log -1 --format=%s)" = unmoved ] && printf '%s' "$out" | grep -q 'which no remote branch holds, so CI could never fetch it' && printf '%s' "$out" | grep -qF 'git -C ../schemas push origin main' && echo yes || echo no)" "$out"
printf 'wip\n' >"$FAKES/ai/wip"
out=$(C commit -q -m blocked 2>&1)
report 'one refusal names every sibling in the way' "$([ "$(C log -1 --format=%s)" = unmoved ] && printf '%s' "$out" | grep -q '../ai has uncommitted or untracked files' && printf '%s' "$out" | grep -q '../schemas is at [0-9a-f]*, which no remote branch holds' && echo yes || echo no)" "$out"
out=$(SIBLINGS_ALLOW_DRIFT='ai, schemas' C commit -q -m blocked 2>&1)
report 'SIBLINGS_ALLOW_DRIFT never lets a commit past uncommitted work or a HEAD no remote branch holds' "$([ "$(C log -1 --format=%s)" = unmoved ] && printf '%s' "$out" | grep -q '../ai has uncommitted or untracked files' && printf '%s' "$out" | grep -q '../schemas is at [0-9a-f]*, which no remote branch holds' && ! printf '%s' "$out" | grep -q '^SIBLINGS_ALLOW_DRIFT:' && echo yes || echo no)" "$out"
rm -f "$FAKES/ai/wip"
out=$(SIBLINGS_ALLOW_DRIFT=schemaz C commit -q --allow-empty -m typo 2>&1)
report 'a name SIBLINGS_ALLOW_DRIFT gives that is no sibling is reported' "$(printf '%s' "$out" | grep -q 'SIBLINGS_ALLOW_DRIFT names schemaz, which is not a sibling' && [ "$(C log -1 --format=%s)" = unmoved ] && echo yes || echo no)" "$out"
X schemas push -q origin HEAD
S3=$(X schemas rev-parse HEAD)
out=$(SIBLINGS_ALLOW_DRIFT='ai, schemas' C commit -q -m drifted 2>&1)
report 'SIBLINGS_ALLOW_DRIFT, comma or space separated, leaves the pin of a clean, pushed sibling where it is and says so' "$([ "$(C log -1 --format=%s)" = drifted ] && pins HEAD | grep -qx "schemas $S2" && printf '%s' "$out" | grep -q '^SIBLINGS_ALLOW_DRIFT: ../schemas is at' && echo yes || echo no)" "$out"

# `git commit <paths>` commits from next-index-<pid>.lock: staging there would commit the lock
# and leave the index git keeps afterwards behind it.
printf 'five\n' >>"$CONS/file"
staged=$(C rev-parse :siblings.lock)
out=$(C commit -q -m partial -- file 2>&1)
report 'git commit <paths> with a moved sibling stops, saying to pin it and commit siblings.lock with the paths' "$([ "$(C log -1 --format=%s)" = drifted ] && printf '%s' "$out" | grep -qF "siblings.lock must move (schemas $(short7 "$S2") -> $(short7 "$S3"))" && printf '%s' "$out" | grep -qxF '  sh .agents/siblings pin schemas' && printf '%s' "$out" | grep -qF 'git commit <paths> siblings.lock' && echo yes || echo no)" "$out"
report 'and leaves the index and the working tree'"'"'s siblings.lock as they were' "$([ "$(C rev-parse :siblings.lock)" = "$staged" ] && [ -z "$(C status --porcelain -- siblings.lock)" ] && echo yes || echo no)" "$(C status --porcelain)"
siblings_sh pin schemas >/dev/null
out=$(C commit -q -m partial -- file siblings.lock 2>&1)
report 'done that way, the commit carries the new pin and the index agrees with it' "$([ "$(C log -1 --format=%s)" = partial ] && pins HEAD | grep -qx "schemas $S3" && [ -z "$(C status --porcelain)" ] && echo yes || echo no)" "$out $(C status --porcelain)"

advance schemas 'schemas: fourth' push
S4=$(X schemas rev-parse HEAD)
printf 'six\n' >>"$CONS/file"
out=$(C commit -q -a -m all 2>&1)
report 'git commit -a re-pins and commits the lock, and the index agrees with the commit' "$([ "$(C log -1 --format=%s)" = all ] && pins HEAD | grep -qx "schemas $S4" && [ -z "$(C status --porcelain)" ] && echo yes || echo no)" "$out $(C status --porcelain)"

advance schemas 'schemas: fifth' push
S5=$(X schemas rev-parse HEAD)
printf '# a note\n' >>"$CONS/siblings.lock"
printf 'seven\n' >>"$CONS/file"
C add file
out=$(C commit -q -m unstaged 2>&1)
report 'a moved sibling never overwrites changes to siblings.lock that are not staged' "$([ "$(C log -1 --format=%s)" = all ] && grep -qx '# a note' "$CONS/siblings.lock" && printf '%s' "$out" | grep -q 'siblings.lock has changes that are not staged' && echo yes || echo no)" "$out"
C checkout -q -- siblings.lock

mv "$FAKES/ai" "$FAKES/ai.away"
out=$(C commit -q -m away 2>&1)
report 'a sibling not checked out is left at its pin, which CI fetches, and the others still move' "$([ "$(C log -1 --format=%s)" = away ] && pins HEAD | grep -qx "ai $A1" && pins HEAD | grep -qx "schemas $S5" && printf '%s' "$out" | grep -qF "../ai is not checked out beside this one: its pin stays at $(short7 "$A1"), and CI fetches that." && echo yes || echo no)" "$out"
out=$(siblings_sh status)
report 'status says so too' "$(printf '%s' "$out" | grep -qE '^  HEAD +none here: ../ai is not checked out$' && echo yes || echo no)" "$out"
mv "$FAKES/ai.away" "$FAKES/ai"

# A commit only moves a pin forward, and keeps every pin of a commit that changes siblings.lock
# itself or concludes a merge. Each case runs on a branch of its own and leaves main as it was.
C checkout -q -b behind
X schemas checkout -q "$S4"
printf 'behind\n' >>"$CONS/file"
C add file
out=$(C commit -q -m behind 2>&1)
report 'a sibling behind its pin stops the commit, saying how to bring it to its pin or pin it back' "$([ "$(C log -1 --format=%s)" = away ] && printf '%s' "$out" | grep -qF "../schemas is at $(short7 "$S4"), 1 commit behind its pin $(short7 "$S5"), and a commit only moves a pin forward." && printf '%s' "$out" | grep -qF "git -C ../schemas switch --detach $S5" && printf '%s' "$out" | grep -qF 'sh .agents/siblings pin schemas && git add siblings.lock' && echo yes || echo no)" "$out"
X schemas checkout -q -b aside "$S4"
advance schemas 'schemas: aside' push
out=$(C commit -q -m diverged 2>&1)
report 'and so does a sibling diverged from it' "$([ "$(C log -1 --format=%s)" = away ] && printf '%s' "$out" | grep -qF "which diverged from its pin $(short7 "$S5") (1 commit only here, 1 commit only at the pin), and a commit only moves a pin forward." && echo yes || echo no)" "$out"
X schemas checkout -q main
C checkout -q "$(C log --format=%H -1 --grep='^partial$')" -- siblings.lock
printf 'wip\n' >"$FAKES/schemas/wip"
out=$(C commit -q -m rollback 2>&1)
report 'a sibling with uncommitted work stops even a commit that sets siblings.lock itself' "$([ "$(C log -1 --format=%s)" = away ] && printf '%s' "$out" | grep -q '../schemas has uncommitted or untracked files' && ! printf '%s' "$out" | grep -q 'siblings.lock changes in this commit' && echo yes || echo no)" "$out"
rm -f "$FAKES/schemas/wip"
out=$(C commit -q -m rollback 2>&1)
report 'a commit that sets siblings.lock itself, as a rollback does, keeps its pins' "$([ "$(C log -1 --format=%s)" = rollback ] && pins HEAD | grep -qx "schemas $S3" && printf '%s' "$out" | grep -qx 'siblings.lock changes in this commit, which keeps the pins it sets.' && echo yes || echo no)" "$out"
printf 'after\n' >>"$CONS/file"
C add file
out=$(C commit -q -m forward 2>&1)
report 'the next commit moves the pin forward to the sibling'"'"'s HEAD again' "$(pins HEAD | grep -qx "schemas $S5" && printf '%s' "$out" | grep -qF "siblings.lock: schemas $(short7 "$S3") -> $(short7 "$S5"), 2 commits forward:" && echo yes || echo no)" "$out"
sed "s/^schemas .*/schemas 0123456789abcdef0123456789abcdef01234567/" "$CONS/siblings.lock" >"$FAKES/lock" && cp "$FAKES/lock" "$CONS/siblings.lock"
C commit -q --no-verify -am 'a pin nobody has' >/dev/null 2>&1
printf 'unknown\n' >>"$CONS/file"
C add file
out=$(C commit -q -m unknown 2>&1)
report 'a pin the sibling does not have stops the commit, saying to fetch it' "$([ "$(C log -1 --format=%s)" = 'a pin nobody has' ] && printf '%s' "$out" | grep -qF '../schemas does not have its pin 0123456, so whether its HEAD moves the pin forward is not known.' && printf '%s' "$out" | grep -qF 'git -C ../schemas fetch, then commit again.' && echo yes || echo no)" "$out"
C reset -q --hard
# A conflicted merge of a branch with a newer pin, concluded where the sibling is behind that pin.
C checkout -q -b newer main
X schemas checkout -q -b next
advance schemas 'schemas: next' push
SN=$(X schemas rev-parse HEAD)
printf 'newer\n' >"$CONS/merge.txt"
C add merge.txt
C commit -q -m newer >/dev/null 2>&1
C checkout -q -b older main
X schemas checkout -q "$S5"
printf 'older\n' >"$CONS/merge.txt"
C add merge.txt
C commit -q -m older >/dev/null 2>&1
C merge -q newer >/dev/null 2>&1
printf 'both\n' >"$CONS/merge.txt"
C add merge.txt
out=$(C commit -q --no-edit 2>&1)
report 'a merge bringing a newer pin keeps it, where the sibling here is behind it' "$(C rev-parse -q --verify HEAD^2 >/dev/null && pins newer | grep -qx "schemas $SN" && pins HEAD | grep -qx "schemas $SN" && printf '%s' "$out" | grep -q 'siblings.lock changes in this commit' && ! printf '%s' "$out" | grep -q ' back' && echo yes || echo no)" "$out"
# A conflicted merge that leaves the lock as it was, concluded where the sibling moved on since.
X schemas checkout -q next
advance schemas 'schemas: next again' push
C checkout -q -b m1 older
printf 'm1\n' >"$CONS/merge.txt"
C add merge.txt
SIBLINGS_ALLOW_DRIFT=schemas C commit -q -m m1 >/dev/null 2>&1
C checkout -q -b m2 older
printf 'm2\n' >"$CONS/merge.txt"
C add merge.txt
SIBLINGS_ALLOW_DRIFT=schemas C commit -q -m m2 >/dev/null 2>&1
C merge -q m1 >/dev/null 2>&1
printf 'both\n' >"$CONS/merge.txt"
C add merge.txt
printf 'wip\n' >"$FAKES/ai/wip"
out=$(C commit -q --no-edit 2>&1)
report 'and a sibling with uncommitted work stops the commit that concludes a merge' "$(C rev-parse -q --verify MERGE_HEAD >/dev/null && printf '%s' "$out" | grep -q '../ai has uncommitted or untracked files' && ! printf '%s' "$out" | grep -q 'concludes a merge' && echo yes || echo no)" "$out"
rm -f "$FAKES/ai/wip"
out=$(C commit -q --no-edit 2>&1)
report 'a merge keeps the pins of the commits it joins, where the sibling moved forward since' "$(C rev-parse -q --verify HEAD^2 >/dev/null && pins HEAD | grep -qx "schemas $SN" && printf '%s' "$out" | grep -qx 'This commit concludes a merge, which keeps the pins of siblings.lock as the merge sets them.' && echo yes || echo no)" "$out"
X schemas checkout -q main
C checkout -q main

# status reads only, and exits 0 whatever it finds.
advance ai 'ai: second' push
advance ai 'ai: third' push
A3=$(X ai rev-parse HEAD)
printf 'wip\n' >"$FAKES/ai/wip"
ran "$S5" finished
ran "$A1" running
: >"$FAKES/depot.log"
out=$(siblings_sh status)
rc=$?
report 'status shows each pin beside its sibling'"'"'s HEAD, with the commits between' "$([ $rc -eq 0 ] && printf '%s' "$out" | grep -qE '^  pin +[0-9a-f]+ schemas: fifth$' && printf '%s' "$out" | grep -qE '^  HEAD +at the pin$' && printf '%s' "$out" | grep -qE "^  HEAD +$(short7 "$A3"), 2 commits ahead of the pin:$" && printf '%s' "$out" | grep -q '^    [0-9a-f]* ai: third$' && printf '%s' "$out" | grep -q '^    [0-9a-f]* ai: second$' && echo yes || echo no)" "$out"
report 'and its tree, the remote branch holding the pin, and the CI run on it' "$(printf '%s' "$out" | grep -qE '^  tree +uncommitted or untracked files$' && printf '%s' "$out" | grep -qE '^  tree +clean$' && [ "$(printf '%s' "$out" | grep -cE '^  pushed +yes, on origin/main$')" = 2 ] && printf '%s' "$out" | grep -qE "^  CI +finished on the pin \(run run_$(short7 "$S5")\)$" && printf '%s' "$out" | grep -qE "^  CI +running on the pin \(run run_$(short7 "$A1")\)$" && echo yes || echo no)" "$out"
report 'status asks depot for runs of every status, by the repository its origin names on Entire, enough to find a branch run past a tag run' "$(grep -qxF -- "ci run list --repo et/acme/schemas --sha $S5 --status queued --status running --status finished --status failed --status cancelled -n 50 --output json" "$FAKES/depot.log" && grep -q -- '--repo et/acme/ai ' "$FAKES/depot.log" && echo yes || echo no)" "$(cat "$FAKES/depot.log")"
report 'and changes nothing' "$([ -z "$(C status --porcelain)" ] && echo yes || echo no)" "$(C status --porcelain)"
# The latest run comes first in depot's list: with several, over many lines or on one, status reads it.
ran "$A1" finished
for shape in lines compact; do
  [ "$shape" = lines ] || touch "$FAKES/compact"
  out=$(siblings_sh status)
  report "with several runs on a pin, listed $shape, status reads the latest, which depot lists first" "$(printf '%s' "$out" | grep -qE "^  CI +finished on the pin \(run run_$(short7 "$A1")\)$" && echo yes || echo no)" "$out"
done
rm -f "$FAKES/compact"
# A run's own status is the worst of its workflows': mirror.yml failing says nothing of the gate.
touch "$FAKES/mirror-failed"
out=$(siblings_sh status)
report 'a run whose ci.yml finished and whose mirror.yml failed reads finished: CI'"'"'s status is its ci.yml'"'"'s' "$(printf '%s' "$out" | grep -qE "^  CI +finished on the pin \(run run_$(short7 "$A1")\)$" && grep -q "^ci status run_$(short7 "$A1") --output json$" "$FAKES/depot.log" && echo yes || echo no)" "$out"
rm -f "$FAKES/mirror-failed"
touch "$FAKES/logged-out"
out=$(siblings_sh status)
rc=$?
report 'without a depot login, status says so and exits 0' "$([ $rc -eq 0 ] && printf '%s' "$out" | grep -qF 'not checked: depot cannot list its CI runs: missing API token, please run `depot login`' && echo yes || echo no)" "$out"
rm -f "$FAKES/logged-out"
out=$(cd "$CONS" && PATH=/usr/bin:/bin sh .agents/siblings status 2>&1)
rc=$?
report 'without depot at all, status says so and exits 0' "$([ $rc -eq 0 ] && printf '%s' "$out" | grep -qF 'not checked: depot is not installed' && echo yes || echo no)" "$out"
cp "$CONS/siblings.lock" "$FAKES/lock"
printf 'ai later\n' >>"$CONS/siblings.lock"
out=$(siblings_sh status)
rc=$?
report 'status exits 1 on a malformed lock' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -q 'siblings.lock has a line that is not <repository> <full commit>: ai later' && echo yes || echo no)" "$out"
cp "$FAKES/lock" "$CONS/siblings.lock"

out=$(siblings_sh pin)
report 'pin refuses a moved sibling with uncommitted work, as before' "$(printf '%s' "$out" | grep -q '../ai has uncommitted or untracked files' && grep -qx "ai $A1" "$CONS/siblings.lock" && echo yes || echo no)" "$out"
rm -f "$FAKES/ai/wip"
out=$(siblings_sh pin)
report 'pin with no argument moves only the siblings whose HEAD moved, printing each move' "$(grep -qx "ai $A3" "$CONS/siblings.lock" && grep -qx "schemas $S5" "$CONS/siblings.lock" && printf '%s' "$out" | grep -qF "siblings.lock: ai $(short7 "$A1") -> $(short7 "$A3"), 2 commits forward:" && printf '%s' "$out" | grep -q 'ai: third' && ! printf '%s' "$out" | grep -q schemas && echo yes || echo no)" "$out"
out=$(siblings_sh pin)
report 'run again, it says each sibling is at its pin and writes nothing' "$(printf '%s' "$out" | grep -qx 'Each sibling checked out beside this one is at its pin.' && echo yes || echo no)" "$out"
X ai checkout -q HEAD~1
out=$(siblings_sh pin)
report 'a sibling moved back is pinned back, with the commit the pin leaves' "$(grep -qx "ai $(X ai rev-parse HEAD)" "$CONS/siblings.lock" && printf '%s' "$out" | grep -qF "siblings.lock: ai $(short7 "$A3") -> $(short7 "$(X ai rev-parse HEAD)"), 1 commit back:" && printf '%s' "$out" | grep -q 'ai: third' && echo yes || echo no)" "$out"
X ai checkout -q main
siblings_sh pin ai >/dev/null
C commit -q -am 'ai moved' >/dev/null 2>&1

# pre-push: what a push to main ships is warned about, from whichever branch; a pin CI could never
# fetch stops the push.
landed() { [ "$(git --git-dir="$FAKES/remotes/consumer.git" rev-parse -q --verify "refs/heads/$1")" = "$(C rev-parse "$2")" ]; }
ran "$A3" finished
out=$(C push origin main 2>&1)
report 'a push whose pins the siblings'"'"' CI each ran on lands, and prints nothing of ours' "$(landed main main && ! printf '%s' "$out" | grep -qE '^(!|✗|\[pre-push\])' && echo yes || echo no)" "$out"
C checkout -q -b feature
mkdir -p "$CONS/migrations"
printf 'select 1;\n' >"$CONS/migrations/001.sql"
C add -A
C commit -q -m migration >/dev/null 2>&1
out=$(C push origin feature:main 2>&1)
report 'a push of another branch to main warns about what it ships' "$(landed main feature && printf '%s' "$out" | grep -q 'This push adds migrations' && printf '%s' "$out" | grep -q 'migrations/001.sql' && echo yes || echo no)" "$out"
C commit -q --allow-empty -m 'more' >/dev/null 2>&1
out=$(C push origin feature 2>&1)
report 'a push to another branch does not warn' "$(landed feature feature && ! printf '%s' "$out" | grep -q 'This push adds' && echo yes || echo no)" "$out"
out=$(C push origin main:refs/heads/other 2>&1)
report 'nor does main pushed to another branch' "$(landed other main && ! printf '%s' "$out" | grep -q 'This push adds' && echo yes || echo no)" "$out"

advance schemas 'schemas: never pushed'
S6=$(X schemas rev-parse HEAD)
# A pin past pre-commit, written by hand: no remote branch holds it.
sed "s/^schemas .*/schemas $S6/" "$CONS/siblings.lock" >"$FAKES/lock" && cp "$FAKES/lock" "$CONS/siblings.lock"
C commit -q --no-verify -am 'hand-pinned' >/dev/null 2>&1
out=$(C push origin feature 2>&1)
rc=$?
report 'pre-push stops a push whose pin no remote branch holds, naming the push to make' "$([ $rc -ne 0 ] && ! landed feature feature && printf '%s' "$out" | grep -qF "schemas is pinned at $(short7 "$S6"), which no remote branch of ../schemas holds, so CI could never fetch it." && printf '%s' "$out" | grep -qF "git -C ../schemas push origin $S6:refs/heads/<branch>" && printf '%s' "$out" | grep -q 'so nothing was pushed' && echo yes || echo no)" "$out"
X schemas push -q origin HEAD
out=$(C push origin feature 2>&1)
rc=$?
report 'and one whose pin its sibling'"'"'s CI never ran on: no bundle of it exists' "$([ $rc -ne 0 ] && ! landed feature feature && printf '%s' "$out" | grep -q 'which its CI never ran on, so no bundle of it exists for CI here to fetch' && printf '%s' "$out" | grep -q 'Pushed a moment ago?' && echo yes || echo no)" "$out"
TIP=$(C rev-parse feature)
ran "$S6" running
out=$(siblings_sh verify "$TIP")
rc=$?
report 'a pin whose CI is running warns that checkout waits for it, and stops nothing' "$([ $rc -eq 0 ] && printf '%s' "$out" | grep -q "where its CI is running (run run_$(short7 "$S6")). CI's checkout here waits" && echo yes || echo no)" "$out"
for status in failed cancelled; do
  ran "$S6" "$status"
  out=$(siblings_sh verify "$TIP")
  rc=$?
  report "a pin whose CI $status warns, naming the run, and stops nothing" "$([ $rc -eq 0 ] && printf '%s' "$out" | grep -q "where its CI $status (run run_$(short7 "$S6"))" && printf '%s' "$out" | grep -q "depot ci logs run_$(short7 "$S6")" && echo yes || echo no)" "$out"
done
touch "$FAKES/logged-out"
out=$(C push origin feature 2>&1)
report 'without a depot login, pre-push warns and the push lands' "$(landed feature feature && printf '%s' "$out" | grep -q 'whether its CI ran there is not checked: depot cannot list its CI runs: missing API token' && echo yes || echo no)" "$out"
rm -f "$FAKES/logged-out"
ran "$S6" finished
C commit -q --allow-empty -m 'after its run' >/dev/null 2>&1
out=$(C push origin feature 2>&1)
report 'once its CI ran, the push lands quietly' "$(landed feature feature && ! printf '%s' "$out" | grep -qE '^(!|✗)' && echo yes || echo no)" "$out"
# Installed in place of Entire's own pre-push, the hook runs Entire's step with the refs it read.
mkdir -p "$CONS/.entire"
printf '{}\n' >"$CONS/.entire/settings.json"
printf '#!/bin/sh\ncat >"$FAKES/entire.stdin"\nprintf "%%s\\n" "$*" >"$FAKES/entire.args"\n' >"$FAKES/bin/entire"
chmod +x "$FAKES/bin/entire"
line="refs/heads/feature $(C rev-parse HEAD) refs/heads/feature $(C rev-parse HEAD)"
out=$(cd "$CONS" && printf '%s\n' "$line" | PATH="$FAKES/bin:$PATH" MOUNTAYA_HOOK_NAME=pre-push sh .githooks/pre-push origin "$FAKES/remotes/consumer.git" 2>&1)
rc=$?
report 'standing in for Entire'"'"'s pre-push, the hook hands Entire'"'"'s step the pushed refs it read' "$([ $rc -eq 0 ] && [ "$(cat "$FAKES/entire.stdin" 2>/dev/null)" = "$line" ] && [ "$(cat "$FAKES/entire.args" 2>/dev/null)" = 'hooks git pre-push origin' ] && echo yes || echo no)" "exit $rc: $out"
rm -rf "$CONS/.entire" "$FAKES/bin/entire"

# In a clone, .git/hooks/pre-push is Entire's hook, which runs this one at the end of its chain.
HK="$CONS/.git/hooks"
mv "$HK/pre-push" "$HK/pre-push.pre-entire"
# head_hook <passes|reads>: Entire's hook at the head of the chain, leaving stdin or reading it first.
head_hook() {
  {
    printf '#!/bin/sh\n# Entire CLI hooks\n'
    [ "$1" = passes ] || printf 'cat >/dev/null\n'
    printf '"$(dirname "$0")/pre-push.pre-entire" "$@"\n'
  } >"$HK/pre-push"
  chmod +x "$HK/pre-push"
}
head_hook passes
printf 'select 2;\n' >"$CONS/migrations/002.sql"
C add -A
C commit -q -m 'second migration' >/dev/null 2>&1
out=$(C push origin feature:main 2>&1)
report 'chained behind a hook that leaves stdin, a push of another branch to main warns about what it ships' "$(landed main feature && printf '%s' "$out" | grep -q 'migrations/002.sql' && ! printf '%s' "$out" | grep -q 'did not reach this hook' && echo yes || echo no)" "$out"
head_hook reads
C checkout -q -b side
C commit -q --allow-empty -m side >/dev/null 2>&1
C push -q -u origin side >/dev/null 2>&1
advance schemas 'schemas: side work'
S7=$(X schemas rev-parse HEAD)
sed "s/^schemas .*/schemas $S7/" "$CONS/siblings.lock" >"$FAKES/lock" && cp "$FAKES/lock" "$CONS/siblings.lock"
C commit -q --no-verify -am 'side pins an unpushed commit' >/dev/null 2>&1
C checkout -q feature
out=$(C push origin side 2>&1)
rc=$?
report 'chained behind a hook that reads stdin first, the hook says so and checks every local branch ahead of its upstream' "$([ $rc -ne 0 ] && ! landed side side && printf '%s' "$out" | grep -q 'The refs this push sends did not reach this hook, so each local branch ahead of its upstream stands for them.' && printf '%s' "$out" | grep -qF "schemas is pinned at $(short7 "$S7"), which no remote branch of ../schemas holds" && echo yes || echo no)" "$out"
rm -f "$HK/pre-push"
mv "$HK/pre-push.pre-entire" "$HK/pre-push"
C branch -q -D side
X schemas reset -q --hard "$S6"
out=$(C push origin feature 2>&1)
report 'as .git/hooks/pre-push itself, a push with nothing to send stands no branch in for it' "$(! printf '%s' "$out" | grep -q 'did not reach this hook' && echo yes || echo no)" "$out"

# CI's checkout, with an oras holding each sibling's bundle that publishes schemas' bundle at its pin
# only after $FAKES/appear-after polls, and a sleep that only logs.
for name in schemas ai; do X "$name" bundle create --quiet "$FAKES/bundles/$name.bundle" HEAD --remotes; done
cat >"$FAKES/orasbin/oras" <<'FAKE'
#!/bin/sh
printf '%s\n' "$*" >>"$FAKES/oras.log"
ref=""
for arg in "$@"; do ref=$arg; done
name=${ref##*/}
name=${name%%:*}
tag=${ref##*:}
published() { [ "$tag" = main ] || [ "$name" = ai ] || [ -e "$FAKES/published.$name.$tag" ]; }
case "$1" in
  login) cat >/dev/null ;;
  manifest)
    if ! published; then
      echo x >>"$FAKES/polls"
      [ "$(wc -l <"$FAKES/polls" | tr -d ' ')" -ge "$(cat "$FAKES/appear-after")" ] || { echo "$ref: not found" >&2; exit 1; }
      touch "$FAKES/published.$name.$tag"
    fi
    echo '{}'
    ;;
  pull)
    published || { echo "$ref: not found" >&2; exit 1; }
    mkdir -p "$3"
    cp "$FAKES/bundles/$name.bundle" "$3/$name.bundle"
    ;;
esac
FAKE
printf '#!/bin/sh\nprintf "%%s\\n" "$1" >>"$FAKES/sleep.log"\n' >"$FAKES/sleepbin/sleep"
chmod +x "$FAKES/orasbin/oras" "$FAKES/sleepbin/sleep"
# ci_checkout <polls> <VAR=value>...: a fresh clone of the consumer alone, and its checkout.
ci_checkout() {
  printf '%s\n' "$1" >"$FAKES/appear-after"
  shift
  rm -rf "$FAKES/ci" "$FAKES"/published.* "$FAKES/polls" "$FAKES/sleep.log"
  touch "$FAKES/sleep.log"
  mkdir -p "$FAKES/ci"
  git clone -q "$CONS" "$FAKES/ci/consumer"
  (cd "$FAKES/ci/consumer" && PATH="$FAKES/orasbin:$FAKES/sleepbin:$PATH" DEPOT_TOKEN=job-token SIBLINGS_REGISTRY=reg.example/siblings env "$@" sh .agents/siblings checkout 2>&1)
}
out=$(ci_checkout 3 SIBLINGS_WAIT_SECONDS=60)
rc=$?
report 'checkout waits for a bundle not published yet, polling every 15 seconds, then fetches it' "$([ $rc -eq 0 ] && [ "$(git -C "$FAKES/ci/schemas" rev-parse HEAD 2>/dev/null)" = "$S6" ] && [ "$(git -C "$FAKES/ci/ai" rev-parse HEAD 2>/dev/null)" = "$A3" ] && [ "$(tr '\n' ' ' <"$FAKES/sleep.log")" = '15 15 15 ' ] && printf '%s' "$out" | grep -qF "No bundle of schemas at $S6 yet: waiting up to 60s for its CI to publish it." && printf '%s' "$out" | grep -qx '  none after 30s' && echo yes || echo no)" "$out"
out=$(ci_checkout 99 SIBLINGS_WAIT_SECONDS=40)
rc=$?
report 'a bundle that never comes stops checkout after SIBLINGS_WAIT_SECONDS, saying to re-run its CI or re-pin' "$([ $rc -ne 0 ] && [ "$(tr '\n' ' ' <"$FAKES/sleep.log")" = '15 15 10 ' ] && printf '%s' "$out" | grep -qF "The registry holds no bundle of schemas at $S6, after 40s of waiting for one." && printf '%s' "$out" | grep -qF "re-run its CI on $S6, or re-pin schemas at a commit its CI ran on (sh .agents/siblings pin schemas)." && echo yes || echo no)" "$out"
out=$(ci_checkout 1 SIBLINGS_WAIT_SECONDS=soon)
report 'a SIBLINGS_WAIT_SECONDS that is not a number is refused' "$(printf '%s' "$out" | grep -q 'SIBLINGS_WAIT_SECONDS is soon: it must be a number of seconds.' && echo yes || echo no)" "$out"
out=$(ci_checkout 1)
report 'without SIBLINGS_WAIT_SECONDS it waits up to 600 seconds' "$(printf '%s' "$out" | grep -qF 'waiting up to 600s' && [ "$(tr '\n' ' ' <"$FAKES/sleep.log")" = '15 ' ] && echo yes || echo no)" "$out"

# Where nothing fetches a sibling at its pin, the lock is still kept on what was tested and pushed.
jq '. + {runner: "none"}' "$CONS/.agents/manifest.json" >"$FAKES/manifest.json" && mv "$FAKES/manifest.json" "$CONS/.agents/manifest.json"
node "$ROOT/scripts/apply.mjs" "$CONS" >/dev/null 2>&1
C add -A >/dev/null 2>&1
C commit -q -m 'no runner' >/dev/null 2>&1
printf 'wip\n' >"$FAKES/schemas/wip"
out=$(C commit -q --allow-empty -m blocked 2>&1)
report 'runner "none": a sibling with uncommitted work at its pin stops the commit too' "$([ "$(C log -1 --format=%s)" = 'no runner' ] && printf '%s' "$out" | grep -qF '../schemas has uncommitted or untracked files, which no other clone could fetch:' && echo yes || echo no)" "$out"
rm -f "$FAKES/schemas/wip"
advance ai 'ai: unpushed'
out=$(C commit -q --allow-empty -m blocked 2>&1)
report 'runner "none": pre-commit still stops on a moved sibling no remote branch holds' "$([ "$(C log -1 --format=%s)" = 'no runner' ] && printf '%s' "$out" | grep -q 'which no remote branch holds, so no other clone could fetch it' && echo yes || echo no)" "$out"
X ai push -q origin HEAD
: >"$FAKES/depot.log"
out=$(C commit -q --allow-empty -m 'ai pushed' 2>&1)
out=$(C push origin feature 2>&1)
report 'runner "none": a pushed pin pushes, and nothing asks depot about it' "$(landed feature feature && [ ! -s "$FAKES/depot.log" ] && echo yes || echo no)" "$out $(cat "$FAKES/depot.log")"
rm -rf "$FAKES"

# at-pins, which a release runs before it tags: every sibling checked out, clean and at
# its pin, or every one that is not named in one run. A consumer reads two siblings, each with a
# tracked file and a bare remote. A fake depot logs any call, and none may come.
echo
echo "apply.mjs: .agents/siblings at-pins, before a release"
PINS=$(mktemp -d)
REL="$PINS/release"
mkdir -p "$PINS/bin" "$PINS/remotes"
printf '#!/bin/sh\nprintf "%%s\\n" "$*" >>"%s/depot.log"\n' "$PINS" >"$PINS/bin/depot"
chmod +x "$PINS/bin/depot"
# P <sibling> <git args>: git in a sibling, as its author.
P() { sibling=$1; shift; git -C "$PINS/$sibling" -c user.name=test -c user.email=test@example.com "$@"; }
for name in schemas ai; do
  git init -q --bare -b main "$PINS/remotes/$name.git"
  git init -q -b main "$PINS/$name"
  printf '%s\n' "$name" >"$PINS/$name/file"
  P "$name" add file
  P "$name" commit -q -m "$name: first"
  P "$name" remote add origin "$PINS/remotes/$name.git"
  P "$name" push -q origin main
done
git init -q -b main "$REL"
mkdir -p "$REL/.agents"
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]},"siblings":["schemas","ai"]}\n' >"$REL/.agents/manifest.json"
printf 'min_version = "'"$MISE_MIN"'"\n\n[tasks.ci]\nrun = "true"\n\n[tasks."ci:quick"]\nrun = "true"\n\n[tasks.lint]\nrun = "true"\n' >"$REL/mise.toml"
printf '# release\n' >"$REL/AGENTS.md"
node "$ROOT/scripts/apply.mjs" "$REL" >/dev/null 2>&1
at_pins() { (cd "$REL" && PATH="$PINS/bin:$PATH" sh .agents/siblings at-pins 2>&1); }
out=$(at_pins)
rc=$?
report 'at-pins refuses a repository with siblings and no lock, naming the step that writes it' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qxF '✗ siblings.lock is missing, so CI cannot know which sibling commits to test against.' && printf '%s' "$out" | grep -qxF '  sh .agents/siblings pin, then commit siblings.lock.' && echo yes || echo no)" "exit $rc: $out"
(cd "$REL" && sh .agents/siblings pin) >/dev/null 2>&1
PS=$(P schemas rev-parse HEAD)
PA=$(P ai rev-parse HEAD)
out=$(at_pins)
rc=$?
report 'every sibling clean at its pin: at-pins exits 0 with one line, and asks depot nothing' "$([ $rc -eq 0 ] && [ "$out" = 'Every sibling is checked out clean at its pin.' ] && [ ! -e "$PINS/depot.log" ] && echo yes || echo no)" "exit $rc: $out"
printf 'more\n' >>"$PINS/schemas/file"
out=$(at_pins)
rc=$?
report 'a tracked change is refused, naming the sibling and the file' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qxF '✗ ../schemas has uncommitted or untracked files, so it is not what siblings.lock pins:' && printf '%s' "$out" | grep -qxF '     M file' && printf '%s' "$out" | grep -qxF '  Commit them on a branch and push it, then pin it in a commit of its own: sh .agents/siblings pin schemas' && printf '%s' "$out" | grep -qxF '  Or set them aside, where they are not meant to ship: git -C ../schemas stash --include-untracked' && ! printf '%s' "$out" | grep -q '\.\./ai' && echo yes || echo no)" "exit $rc: $out"
P schemas checkout -q -- file
printf 'wip\n' >"$PINS/ai/wip"
out=$(at_pins)
rc=$?
report 'an untracked file is refused, naming it' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qxF '✗ ../ai has uncommitted or untracked files, so it is not what siblings.lock pins:' && printf '%s' "$out" | grep -qxF '    ?? wip' && echo yes || echo no)" "exit $rc: $out"
rm -f "$PINS/ai/wip"
P schemas commit -q --allow-empty -m 'schemas: second'
out=$(at_pins)
rc=$?
report 'a HEAD ahead of its pin is refused, saying how to bring it back or pin it' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qxF "✗ ../schemas is at $(short7 "$(P schemas rev-parse HEAD)"), 1 commit ahead of its pin $(short7 "$PS")." && printf '%s' "$out" | grep -qxF "  Bring it to its pin: git -C ../schemas switch --detach $PS" && printf '%s' "$out" | grep -qxF '  Or pin it where it is, in a commit of its own: sh .agents/siblings pin schemas && git add siblings.lock && git commit' && echo yes || echo no)" "exit $rc: $out"
P schemas reset -q --hard "$PS"
mv "$PINS/ai" "$PINS/ai.away"
out=$(at_pins)
rc=$?
report 'a sibling not checked out is refused' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qxF "✗ ../ai is not checked out, so whether it is at its pin $(short7 "$PA") is not known." && echo yes || echo no)" "exit $rc: $out"
mv "$PINS/ai.away" "$PINS/ai"
P schemas commit -q --allow-empty -m 'schemas: third'
printf 'wip\n' >"$PINS/ai/wip"
out=$(at_pins)
rc=$?
report 'two offenders at once: one run names both' "$([ $rc -eq 1 ] && [ "$(printf '%s\n' "$out" | grep -c '^✗ ')" = 2 ] && printf '%s' "$out" | grep -q '^✗ \.\./schemas is at .*, 1 commit ahead of its pin' && printf '%s' "$out" | grep -q '^✗ \.\./ai has uncommitted or untracked files' && echo yes || echo no)" "exit $rc: $out"
report 'and at-pins moved no pin and asked depot nothing' "$(grep -qx "schemas $PS" "$REL/siblings.lock" && grep -qx "ai $PA" "$REL/siblings.lock" && [ ! -e "$PINS/depot.log" ] && echo yes || echo no)" "$(cat "$REL/siblings.lock")"
out=$(cd "$REL" && sh .agents/siblings help 2>&1)
report 'the usage names at-pins' "$(printf '%s' "$out" | grep -q 'verify \[<commit>...\] | at-pins' && echo yes || echo no)" "$out"
rm -rf "$PINS"

# The read-only GitHub mirror of a repository the baseline mirrors: mirror.yml rendered there and
# nowhere else, the manifest's mirror key required there and refused elsewhere, and the push it
# runs driven against bare repositories standing in for Entire and the mirror, with a curl that
# answers GitHub's host keys. GitHub addresses are spelled from the baseline, so this file names none.
echo
echo "apply.mjs: .depot/workflows/mirror.yml, the GitHub mirror"
MIR=$(mktemp -d)
# An SDK, since ai and schemas, mirrored too, are also what the renderer treats as itself and the contract.
MIRRORED=$(jq -r '.forge.mirrors | map(select(startswith("sdk-")))[0]' "$ROOT/workspace/baseline.json")
PROJECT=$(jq -r '.forge.project' "$ROOT/workspace/baseline.json" | sed 's#.*/##')
PROJECT_KEY=$(jq -r '.forge.project' "$ROOT/workspace/baseline.json")
GH_WEB=$(jq -r '.forge.githubWeb' "$ROOT/workspace/baseline.json")
GH_ORG=${GH_WEB##*/}
GH_FORMER=$(jq -r '.forge.githubFormer' "$ROOT/workspace/baseline.json" | sed 's#.*/##')
M="$MIR/$MIRRORED"
git init -q -b main "$M"
mkdir -p "$M/.agents"
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]},"mirror":{"tags":["v*","@acme/*"]}}\n' >"$M/.agents/manifest.json"
printf 'min_version = "'"$MISE_MIN"'"\n\n[tasks.ci]\nrun = "true"\n\n[tasks."ci:quick"]\nrun = "true"\n\n[tasks.lint]\nrun = "true"\n' >"$M/mise.toml"
printf '# mirrored\n' >"$M/AGENTS.md"
node "$ROOT/scripts/apply.mjs" "$M" >/dev/null 2>&1
MWF="$M/.depot/workflows/mirror.yml"
# A repository the baseline does not mirror, with a gate all the same.
N="$MIR/repo"
mkdir -p "$N/.agents"
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]}}\n' >"$N/.agents/manifest.json"
cp "$M/mise.toml" "$N/mise.toml"
printf '# plain\n' >"$N/AGENTS.md"
node "$ROOT/scripts/apply.mjs" "$N" >/dev/null 2>&1
report 'a repository the baseline mirrors gets mirror.yml, generated, on every push of main and of a release tag' "$(grep -qF 'Generated by mountaya/ai (scripts/apply.mjs)' "$MWF" && grep -qxF '    branches: ["main"]' "$MWF" && grep -qxF '    tags: ["v**", "@acme/**"]' "$MWF" && grep -qxF "  group: mirror-$MIRRORED" "$MWF" && grep -qxF '  cancel-in-progress: false' "$MWF" && grep -qxF '          fetch-depth: 0' "$MWF" && echo yes || echo no)" "$(cat "$MWF" 2>/dev/null)"
MSH="$M/.agents/mirror"
report 'it runs .agents/mirror with CI set, the deploy key from a secret and the address from a variable' "$(grep -qxF '          MIRROR_DEPLOY_KEY: ${{ secrets.MIRROR_DEPLOY_KEY }}' "$MWF" && grep -qxF '          MIRROR_URL: ${{ vars.MIRROR_URL }}' "$MWF" && grep -qxF '          CI: "true"' "$MWF" && grep -qxF '        run: bash .agents/mirror' "$MWF" && grep -qF 'Generated by mountaya/ai (scripts/apply.mjs)' "$MSH" && echo yes || echo no)" "$(cat "$MWF" "$MSH" 2>/dev/null)"
hostkeys=yes
while read -r key; do grep -qF "'github.com $key'" "$MSH" || hostkeys=no; done <<EOF
$(jq -r '.forge.githubHostKeys[]' "$ROOT/workspace/baseline.json")
EOF
report 'which trusts only the host keys GitHub publishes, as the baseline holds them, and never asks GitHub'"'"'s API for them' "$([ "$hostkeys" = yes ] && [ "$(jq '.forge.githubHostKeys | length' "$ROOT/workspace/baseline.json")" -ge 3 ] && grep -qF -- '-o StrictHostKeyChecking=yes' "$MSH" && ! grep -qF 'api.github.com/meta' "$MSH" "$MWF" && ! grep -qE 'push (-f|--force)|\+refs|--delete|--mirror' "$MSH" "$MWF" && echo yes || echo no)" "$(cat "$MSH" 2>/dev/null)"
report 'and the GitHub token for its Releases from a secret of its own' "$(grep -qxF '          MIRROR_GITHUB_TOKEN: ${{ secrets.MIRROR_GITHUB_TOKEN }}' "$MWF" && echo yes || echo no)" "$(cat "$MWF" 2>/dev/null)"
report 'and no other repository gets one' "$([ -e "$N/.depot/workflows/ci.yml" ] && [ ! -e "$N/.depot/workflows/mirror.yml" ] && [ ! -e "$N/.agents/mirror" ] && ! grep -q 'mirror' "$N/AGENTS.md" "$N/CONTRIBUTING.md" && echo yes || echo no)" "$(ls "$N/.depot/workflows" "$N/.agents" 2>&1)"
report 'AGENTS.md and CONTRIBUTING.md name the mirror and its workflow' "$(grep -qF "(\`v*\`, \`@acme/*\`) also reaches the read-only public mirror, $GH_WEB/$MIRRORED, which Depot CI pushes (\`.depot/workflows/mirror.yml\`)" "$M/AGENTS.md" && grep -qF "also reaches the read-only public mirror on GitHub, $GH_WEB/$MIRRORED, from Depot CI" "$M/CONTRIBUTING.md" && grep -qF '`.depot/workflows/ci.yml`, `.depot/workflows/mirror.yml`, `.agents/mirror` and `.agents/setup` are rendered' "$M/CONTRIBUTING.md" && echo yes || echo no)" "$(cat "$M/AGENTS.md" "$M/CONTRIBUTING.md")"
cp "$MWF" "$MIR/mirror.yml"
cp "$M/.agents/manifest.json" "$MIR/manifest.json"
# mirror_refused <repo> <jq program> <message> <label>: apply --check refuses the manifest that program makes there.
mirror_refused() {
  jq "$2" "$1/.agents/manifest.json" >"$MIR/next.json" && cp "$1/.agents/manifest.json" "$MIR/was.json" && mv "$MIR/next.json" "$1/.agents/manifest.json"
  out=$(node "$ROOT/scripts/apply.mjs" --check "$1" 2>&1)
  report "$4" "$(printf '%s' "$out" | grep -qF -- "$3" && echo yes || echo no)" "$out"
  mv "$MIR/was.json" "$1/.agents/manifest.json"
}
mirror_refused "$M" 'del(.mirror)' "manifest mirror is missing, and $MIRRORED is mirrored to GitHub" 'a mirrored repository without mirror is refused'
mirror_refused "$N" '. + {mirror: {tags: ["v*"]}}' 'manifest mirror is set, and repo is not mirrored to GitHub' 'mirror in a repository the baseline does not mirror is refused'
mirror_refused "$M" '. + {mirror: ["v*"]}' 'manifest mirror must be an object' 'a mirror that is not an object is refused'
mirror_refused "$M" '. + {mirror: {tags: ["v*"], branches: ["main"]}}' 'manifest mirror has an unknown key "branches"' 'a mirror key it does not take is refused, by name'
mirror_refused "$M" '. + {mirror: {tags: []}}' 'manifest mirror.tags must be a non-empty list' 'an empty mirror.tags is refused'
mirror_refused "$M" '. + {mirror: {tags: ["v1.0.0"]}}' 'manifest mirror.tags must be a non-empty list' 'a tag pattern without a * is refused'
mirror_refused "$M" '. + {mirror: {tags: ["*/*"]}}' 'manifest mirror.tags must be a non-empty list' 'a tag pattern with two * is refused, as a refspec takes one'
mirror_refused "$M" '. + {mirror: {tags: ["v?*"]}}' 'manifest mirror.tags must be a non-empty list' 'a tag pattern with a character a GitHub filter reads as a glob is refused'
mirror_refused "$M" '. + {mirror: {tags: ["v*.lock"]}}' 'manifest mirror.tags must be a non-empty list' 'a tag pattern git refuses as a ref is refused'
node "$ROOT/scripts/apply.mjs" "$M" >/dev/null 2>&1
report 'and a refused manifest leaves mirror.yml as it was' "$(cmp -s "$MWF" "$MIR/mirror.yml" && echo yes || echo no)" "$(diff "$MIR/mirror.yml" "$MWF")"

# The push itself: .agents/mirror, run in a fresh clone of "Entire", as the job's checkout.
cp "$MSH" "$MIR/push.sh"
mkdir -p "$MIR/bin" "$MIR/github"
: >"$MIR/github/released"
: >"$MIR/github/created"
# curl, as .agents/mirror calls it: GitHub's Releases API held in $STUB_GITHUB, where `released`
# lists the tag of every Release, `created` each one made, `refuse` refuses the token, `ratelimit`
# holds how many calls are refused next as over the rate limit, and `auth` logs the header each call
# sends. Its answer goes where -o says, its headers where -D says, and its status out, as -w asks.
cat >"$MIR/bin/curl" <<'STUB'
#!/bin/bash
url="" data="" out=/dev/stdout headers=/dev/null
while [ $# -gt 0 ]; do
  case "$1" in
    --data-binary) data="${2#@}"; shift ;;
    -o) out=$2; shift ;;
    -D) headers=$2; shift ;;
    -w) shift ;;
    -H)
      case "$2" in @*) cat "${2#@}" >>"$STUB_GITHUB/auth" ;; esac
      shift
      ;;
    http*) url="$1" ;;
  esac
  shift
done
# answer <status> <body> [<header line>]: as curl -o, -D and -w '%{http_code}' would.
answer() {
  printf '%s\n' "$2" >"$out"
  printf 'HTTP/2 %s\r\n%s' "$1" "${3:-}" >"$headers"
  printf '%s' "$1"
}
case "$url" in
  https://api.github.com/repos/*)
    if [ -e "$STUB_GITHUB/refuse" ]; then answer 401 '{"message": "Bad credentials"}'; exit 0; fi
    left=$(cat "$STUB_GITHUB/ratelimit" 2>/dev/null || echo 0)
    if [ "$left" -gt 0 ]; then
      echo $((left - 1)) >"$STUB_GITHUB/ratelimit"
      answer 403 '{"message": "API rate limit exceeded"}' $'x-ratelimit-remaining: 0\r\n'
      exit 0
    fi
    case "$url" in
      *'/releases?per_page=100&page=1') answer 200 "$(python3 -c 'import json, sys; print(json.dumps([{"tag_name": line.strip()} for line in open(sys.argv[1]) if line.strip()]))' "$STUB_GITHUB/released")" ;;
      *'/releases?'*) answer 200 '[]' ;;
      */releases)
        tag=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["tag_name"])' "$data")
        if grep -qxF "$tag" "$STUB_GITHUB/released"; then
          answer 422 '{"message": "Validation Failed", "errors": [{"resource": "Release", "code": "already_exists", "field": "tag_name"}]}'
          exit 0
        fi
        cat "$data" >>"$STUB_GITHUB/created"
        printf '%s\n' "$tag" >>"$STUB_GITHUB/released"
        # `lost`: the Release is made, and GitHub's answer is lost on the way, once.
        if [ -e "$STUB_GITHUB/lost" ]; then
          rm -f "$STUB_GITHUB/lost"
          answer 502 '{"message": "Server Error"}'
          exit 0
        fi
        answer 201 '{}'
        ;;
      *) answer 404 '{"message": "Not Found"}' ;;
    esac
    ;;
  *) echo "curl stub: no answer for $url" >&2; exit 22 ;;
esac
STUB
chmod +x "$MIR/bin/curl"
# made <tag>: the Release made of that tag, as the JSON the workflow sent, or nothing.
made() { python3 -c 'import json, sys; [print(line.strip()) for line in open(sys.argv[1]) if line.strip() and json.loads(line)["tag_name"] == sys.argv[2]]' "$MIR/github/created" "$1"; }
# field <tag> <key>: a field of the Release made of that tag.
field() { made "$1" | python3 -c 'import json, sys; value = json.loads(sys.stdin.readline())[sys.argv[1]]; print(json.dumps(value) if isinstance(value, bool) else value)' "$2"; }
releases() { grep -c . "$MIR/github/created"; }
git init -q --bare -b main "$MIR/entire.git"
git init -q --bare -b main "$MIR/mirror.git"
git init -q -b main "$MIR/work"
W() { git -C "$MIR/work" -c user.name=test -c user.email=test@example.com "$@"; }
W remote add origin "$MIR/entire.git"
W commit -q --allow-empty -m first
W tag v0.1.0
W tag '@acme/client@0.1.0'
W tag other-0.1.0
W push -q origin main HEAD:refs/heads/feature 'refs/tags/*:refs/tags/*'
# mirror_run [<VAR=value>...]: the push, in a fresh checkout, with the deploy key and the mirror's address.
mirror_run() {
  rm -rf "$MIR/ci"
  git clone -q "$MIR/entire.git" "$MIR/ci"
  (cd "$MIR/ci" && PATH="$MIR/bin:$PATH" CI=true MIRROR_URL="$MIR/mirror.git" MIRROR_DEPLOY_KEY=key MIRROR_GITHUB_TOKEN=token MIRROR_BACKOFF_SECONDS=0 STUB_GITHUB="$MIR/github" env "$@" bash "$MIR/push.sh" 2>&1)
}
on_mirror() { git --git-dir="$MIR/mirror.git" rev-parse -q --verify "$1" 2>/dev/null; }
out=$(mirror_run MIRROR_URL= MIRROR_DEPLOY_KEY=)
rc=$?
report 'without the variable and the secret it stops, naming the command that sets each' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qF "depot ci vars add MIRROR_URL --repo $PROJECT/$MIRRORED --value '<the SSH address of $GH_WEB/$MIRRORED>'" && printf '%s' "$out" | grep -qF "depot ci secrets add MIRROR_DEPLOY_KEY --repo $PROJECT/$MIRRORED < <the private key's file>" && [ -z "$(on_mirror refs/heads/main)" ] && echo yes || echo no)" "exit $rc: $out"
out=$(mirror_run)
rc=$?
report 'the first run pushes Entire'"'"'s main and every release tag, and nothing else' "$([ $rc -eq 0 ] && [ "$(on_mirror refs/heads/main)" = "$(W rev-parse main)" ] && [ -n "$(on_mirror refs/tags/v0.1.0)" ] && [ -n "$(on_mirror 'refs/tags/@acme/client@0.1.0')" ] && [ -z "$(on_mirror refs/tags/other-0.1.0)" ] && [ -z "$(on_mirror refs/heads/feature)" ] && echo yes || echo no)" "exit $rc: $out"
report 'and makes a Release of each release tag, named as the tag is, the newest version latest, and none of another tag' "$([ "$(field v0.1.0 name)" = v0.1.0 ] && [ "$(field '@acme/client@0.1.0' name)" = '@acme/client@0.1.0' ] && [ "$(field v0.1.0 make_latest)" = true ] && [ "$(field '@acme/client@0.1.0' make_latest)" = false ] && [ "$(field v0.1.0 prerelease)" = false ] && [ -z "$(field v0.1.0 body)" ] && [ -z "$(made other-0.1.0)" ] && [ "$(releases)" -eq 2 ] && echo yes || echo no)" "$out $(cat "$MIR/github/created")"
out=$(mirror_run)
rc=$?
report 'run again, it changes nothing and passes' "$([ $rc -eq 0 ] && [ "$(on_mirror refs/heads/main)" = "$(W rev-parse main)" ] && echo yes || echo no)" "exit $rc: $out"
report 'and makes no Release twice' "$([ "$(releases)" -eq 2 ] && echo yes || echo no)" "$(cat "$MIR/github/created")"
# A run a release tag started: actions/checkout leaves that tag pointing at its commit, not at the
# annotated tag Entire holds. Whichever of the two runs a release starts goes first, the mirror gets
# the annotated tag, and the other run finds it there.
mirror_run_from_tag() {
  rm -rf "$MIR/ci"
  git clone -q "$MIR/entire.git" "$MIR/ci"
  git -C "$MIR/ci" tag -f "$1" "$1^{commit}" >/dev/null
  (cd "$MIR/ci" && PATH="$MIR/bin:$PATH" CI=true MIRROR_URL="$MIR/mirror.git" MIRROR_DEPLOY_KEY=key MIRROR_GITHUB_TOKEN=token MIRROR_BACKOFF_SECONDS=0 STUB_GITHUB="$MIR/github" bash "$MIR/push.sh" 2>&1)
}
W commit -q --allow-empty -m 'annotated releases'
W tag -a v0.1.1 -m 'sdk 0.1.1' -m '- A first fix.'
W tag -a '@acme/client@0.1.1' -m '@acme/client@0.1.1'
W push -q origin main refs/tags/v0.1.1 'refs/tags/@acme/client@0.1.1'
out=$(mirror_run_from_tag v0.1.1)
rc=$?
report 'a run a tag started, going first, pushes the annotated tag Entire holds, not the commit its checkout left it at' "$([ $rc -eq 0 ] && [ "$(on_mirror refs/tags/v0.1.1)" = "$(W rev-parse refs/tags/v0.1.1)" ] && [ "$(on_mirror 'refs/tags/@acme/client@0.1.1')" = "$(W rev-parse 'refs/tags/@acme/client@0.1.1')" ] && echo yes || echo no)" "exit $rc: $out"
report 'and the Release of an annotated tag is noted with its message past the first line' "$([ "$(field v0.1.1 name)" = v0.1.1 ] && [ "$(field v0.1.1 body)" = '- A first fix.' ] && [ "$(field v0.1.1 make_latest)" = true ] && [ "$(field '@acme/client@0.1.1' make_latest)" = false ] && echo yes || echo no)" "$(cat "$MIR/github/created")"
out=$(mirror_run)
rc=$?
report 'and the run main started, after it, finds every tag there and passes' "$([ $rc -eq 0 ] && echo yes || echo no)" "exit $rc: $out"
out=$(mirror_run_from_tag '@acme/client@0.1.1')
rc=$?
report 'as does a run another tag started, after the tag is on the mirror' "$([ $rc -eq 0 ] && [ "$(on_mirror 'refs/tags/@acme/client@0.1.1')" = "$(W rev-parse 'refs/tags/@acme/client@0.1.1')" ] && echo yes || echo no)" "exit $rc: $out"
W commit -q --allow-empty -m second
W tag v0.2.0
W tag '@acme/client@0.2.0'
W push -q origin main refs/tags/v0.2.0 'refs/tags/@acme/client@0.2.0' :refs/tags/v0.1.0
out=$(mirror_run)
rc=$?
report 'a later run moves main forward and adds the new tags, and deletes nothing Entire dropped' "$([ $rc -eq 0 ] && [ "$(on_mirror refs/heads/main)" = "$(W rev-parse main)" ] && [ -n "$(on_mirror refs/tags/v0.2.0)" ] && [ -n "$(on_mirror 'refs/tags/@acme/client@0.2.0')" ] && [ -n "$(on_mirror refs/tags/v0.1.0)" ] && echo yes || echo no)" "exit $rc: $out"
MOVED_FROM=$(on_mirror refs/tags/v0.2.0)
W commit -q --allow-empty -m third
W tag -f v0.2.0 >/dev/null
W push -q -f origin main refs/tags/v0.2.0
out=$(mirror_run)
rc=$?
report 'a tag moved on Entire fails the run and stays where the mirror has it, while main still moves' "$([ $rc -eq 1 ] && [ "$(on_mirror refs/tags/v0.2.0)" = "$MOVED_FROM" ] && [ "$(on_mirror refs/heads/main)" = "$(W rev-parse main)" ] && printf '%s' "$out" | grep -qF '✗ The mirror refused a release tag.' && printf '%s' "$out" | grep -qF 'release a new version instead of moving one' && echo yes || echo no)" "exit $rc: $out"
git clone -q "$MIR/mirror.git" "$MIR/stray"
git -C "$MIR/stray" -c user.name=test -c user.email=test@example.com commit -q --allow-empty -m 'pushed to the mirror by hand'
git -C "$MIR/stray" push -q origin main
STRAY=$(git -C "$MIR/stray" rev-parse HEAD)
W commit -q --allow-empty -m fourth
W tag v0.3.0
W push -q origin main refs/tags/v0.3.0
out=$(mirror_run)
rc=$?
report 'a mirror that diverged fails the run loudly and is never forced, and the new tag still reaches it' "$([ $rc -eq 1 ] && [ "$(on_mirror refs/heads/main)" = "$STRAY" ] && [ -n "$(on_mirror refs/tags/v0.3.0)" ] && printf '%s' "$out" | grep -qF "the mirror's main holds commits Entire's main does not: it diverged, and this script never forces it." && echo yes || echo no)" "exit $rc: $out"
# Releases, past the push. Every run from here fails on the moved tag and the diverged main above,
# so each case reads what the run made, and says, rather than its exit.
W commit -q --allow-empty -m fifth
W tag -a v0.4.0-beta.1 -m 'sdk 0.4.0-beta.1' -m '- A preview.'
W push -q origin main refs/tags/v0.4.0-beta.1
out=$(mirror_run)
report 'a pre-release version is marked so on its Release, and never latest' "$([ "$(field v0.4.0-beta.1 prerelease)" = true ] && [ "$(field v0.4.0-beta.1 make_latest)" = false ] && [ "$(field v0.4.0-beta.1 body)" = '- A preview.' ] && echo yes || echo no)" "$out $(cat "$MIR/github/created")"
# Notes hard-wrapped as a changelog wraps them, with a heading and fenced code GitHub must see as written.
printf 'sdk 0.5.0\n\n### Fixed\n\n- A second fix, whose note runs\n  over two lines.\n- A third.\n\nA paragraph\nwrapped.\n\n```\nkept\nas is\n```\n' >"$MIR/notes-0.5.0"
W tag -a --cleanup=verbatim v0.5.0 -F "$MIR/notes-0.5.0"
W push -q origin refs/tags/v0.5.0
before=$(releases)
out=$(mirror_run MIRROR_GITHUB_TOKEN=)
rc=$?
report 'without the GitHub token it still pushes every release tag, then fails naming the command that sets it, and makes no Release' "$([ $rc -eq 1 ] && [ -n "$(on_mirror refs/tags/v0.5.0)" ] && printf '%s' "$out" | grep -qF "depot ci secrets add MIRROR_GITHUB_TOKEN --repo $PROJECT/$MIRRORED < <the token's file>" && [ "$(releases)" -eq "$before" ] && echo yes || echo no)" "exit $rc: $out"
touch "$MIR/github/refuse"
out=$(mirror_run)
rc=$?
rm -f "$MIR/github/refuse"
report 'a token GitHub refuses fails the run, printing what GitHub answered and what to check, and makes no Release' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qF 'GitHub answered 401: {"message": "Bad credentials"}' && printf '%s' "$out" | grep -qF 'GitHub did not list the Releases of' && printf '%s' "$out" | grep -qF 'Check that the token has not expired' && [ "$(releases)" -eq "$before" ] && echo yes || echo no)" "exit $rc: $out"
out=$(mirror_run)
report 'a later run makes the Release those runs left out, and marks it latest' "$([ "$(field v0.5.0 name)" = v0.5.0 ] && [ "$(field v0.5.0 body)" = "$(printf '### Fixed\n\n- A second fix, whose note runs over two lines.\n- A third.\n\nA paragraph wrapped.\n\n```\nkept\nas is\n```')" ] && [ "$(field v0.5.0 make_latest)" = true ] && [ "$(releases)" -eq $((before + 1)) ] && echo yes || echo no)" "$out $(cat "$MIR/github/created")"
git -C "$MIR/stray" -c user.name=test -c user.email=test@example.com tag v0.6.0
git -C "$MIR/stray" push -q origin refs/tags/v0.6.0
W tag -a v0.6.0 -m 'sdk 0.6.0'
W push -q origin refs/tags/v0.6.0
out=$(mirror_run)
report 'a tag the mirror refused, holding it at another commit, gets no Release' "$([ -z "$(made v0.6.0)" ] && printf '%s' "$out" | grep -qF '✗ The mirror refused a release tag.' && echo yes || echo no)" "$out $(cat "$MIR/github/created")"

# GitHub's rate limit is waited out, a few times, rather than failing the run.
W tag -a v0.7.0 -m 'sdk 0.7.0'
W push -q origin refs/tags/v0.7.0
printf '2\n' >"$MIR/github/ratelimit"
out=$(mirror_run)
report 'a call GitHub refuses as over its rate limit is tried again, and the Release is made' "$([ -n "$(made v0.7.0)" ] && [ "$(cat "$MIR/github/ratelimit")" = 0 ] && ! printf '%s' "$out" | grep -qF 'GitHub answered 403' && echo yes || echo no)" "$out"
rm -f "$MIR/github/ratelimit"
# A Release GitHub made, whose answer was lost: the try again finds it there, and that is no failure.
W tag -a v0.8.0 -m 'sdk 0.8.0'
W push -q origin refs/tags/v0.8.0
touch "$MIR/github/lost"
before=$(releases)
out=$(mirror_run)
report 'a Release GitHub made though its answer was lost is made once, and the try again that finds it there fails nothing' "$([ ! -e "$MIR/github/lost" ] && [ "$(releases)" -eq $((before + 1)) ] && [ -n "$(made v0.8.0)" ] && printf '%s' "$out" | grep -qF 'The mirror has a Release of v0.8.0: GitHub holds one already' && ! printf '%s' "$out" | grep -qF 'GitHub refused the Release of v0.8.0' && echo yes || echo no)" "$out"
rm -f "$MIR/github/lost"
# Run by hand, where Depot cannot reach GitHub: a person's, from a clone, as the token alone, on a
# terminal (on_a_terminal gives it one, as a person's shell has).
on_a_terminal() { python3 -c 'import os, pty, sys; sys.exit(os.waitstatus_to_exitcode(pty.spawn(sys.argv[1:])))' "$@"; }
mirror_by_hand() { (cd "$MIR/ci" && unset CI CLAUDECODE && PATH="$MIR/bin:$PATH" MIRROR_URL="$MIR/mirror.git" MIRROR_BACKOFF_SECONDS=0 STUB_GITHUB="$MIR/github" env "$@" bash "$MIR/push.sh" </dev/null 2>&1); }
mirror_by_hand_on_a_terminal() { (cd "$MIR/ci" && unset CI CLAUDECODE && export PATH="$MIR/bin:$PATH" MIRROR_URL="$MIR/mirror.git" MIRROR_BACKOFF_SECONDS=0 STUB_GITHUB="$MIR/github" && on_a_terminal env "$@" bash "$MIR/push.sh" </dev/null 2>&1); }
out=$(mirror_by_hand CLAUDECODE=1 MIRROR_GITHUB_TOKEN=token)
rc=$?
report 'by hand, an agent'"'"'s shell is refused before anything is fetched or pushed' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qF "This shell is an agent's (CLAUDECODE is set), and pushing to the mirror is a person's." && echo yes || echo no)" "exit $rc: $out"
: >"$MIR/github/auth"
out=$(mirror_by_hand MIRROR_GITHUB_TOKEN=token)
rc=$?
report 'by hand, a shell with no terminal is refused before anything is fetched, pushed or asked of GitHub, the token in its environment or not' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qF 'pushing to the mirror is a person'"'"'s, from a terminal, and this shell has none' && [ ! -s "$MIR/github/auth" ] && echo yes || echo no)" "exit $rc: $out"
cat >"$MIR/bin/op" <<'STUB'
#!/bin/sh
[ "$1 $2" = "read --no-newline" ] && [ "$3" = "op://Release/MIRROR_GITHUB_TOKEN/credential" ] && { printf 'from-1password'; exit 0; }
exit 1
STUB
chmod +x "$MIR/bin/op"
W commit -q --allow-empty -m sixth
W push -q origin main
: >"$MIR/github/auth"
out=$(mirror_by_hand_on_a_terminal MIRROR_GITHUB_TOKEN= RELEASE_OP_VAULT=Release)
report 'by hand, it fetches Entire'"'"'s main first and asks GitHub as the token 1Password holds' "$([ "$(git -C "$MIR/ci" rev-parse refs/remotes/origin/main)" = "$(W rev-parse main)" ] && grep -qxF 'Authorization: Bearer from-1password' "$MIR/github/auth" && ! grep -qvxF 'Authorization: Bearer from-1password' "$MIR/github/auth" && echo yes || echo no)" "$out $(cat "$MIR/github/auth")"
rm -f "$MIR/bin/op"
# A clone run by hand holds tags of its own: one Entire never had (made here alone, whose push to
# Entire failed), and one Entire holds at another object. Neither reaches the mirror, gets a Release,
# or is changed here: what is pushed is Entire's.
git -C "$MIR/ci" tag v9.9.0 HEAD
git -C "$MIR/ci" tag -f v0.8.0 HEAD >/dev/null
LOCAL_MOVED=$(git -C "$MIR/ci" rev-parse refs/tags/v0.8.0)
ENTIRE_V080=$(W rev-parse refs/tags/v0.8.0)
before=$(releases)
out=$(mirror_by_hand_on_a_terminal MIRROR_GITHUB_TOKEN=token)
report 'by hand, a tag of the clone'"'"'s own is never pushed nor released, and one it holds elsewhere than Entire is left as it is, the mirror keeping Entire'"'"'s' "$([ -z "$(on_mirror refs/tags/v9.9.0)" ] && [ -z "$(made v9.9.0)" ] && [ "$(releases)" -eq "$before" ] && [ "$(git -C "$MIR/ci" rev-parse refs/tags/v0.8.0)" = "$LOCAL_MOVED" ] && [ "$(on_mirror refs/tags/v0.8.0)" = "$ENTIRE_V080" ] && [ -n "$(git -C "$MIR/ci" rev-parse -q --verify refs/tags/v9.9.0)" ] && echo yes || echo no)" "$out"
report 'and the namespace Entire'"'"'s tags were read into is gone once it ends' "$([ -z "$(git -C "$MIR/ci" for-each-ref refs/mirror)" ] && echo yes || echo no)" "$(git -C "$MIR/ci" for-each-ref refs/mirror)"

# The forge check, by the organisation the baseline names: a mirror by its https address passes; the
# former organisation's name is flagged with the address that replaced it; a mirror over SSH and a
# repository on Entire are flagged as before.
{
  printf 'https://github.com/%s/%s\n' "$GH_ORG" "$MIRRORED"
  printf 'https://github.com/%s/helix.go\n' "$GH_FORMER"
  printf 'git@github.com:%s/%s.git\n' "$GH_ORG" "$MIRRORED"
  printf 'https://github.com/%s/website\n' "$GH_ORG"
  printf 'https://github.com/%s/%s\n' "$GH_FORMER" "$MIRRORED"
} >"$M/links.md"
out=$(node "$ROOT/scripts/apply.mjs" --check "$M" 2>&1)
report 'the forge check passes a mirror'"'"'s https address and the rendered mirror.yml' "$(! printf '%s' "$out" | grep -qE 'links\.md:1 |mirror\.yml:' && echo yes || echo no)" "$out"
report 'and flags an address under the former organisation, naming the one that replaced it' "$(printf '%s' "$out" | grep -qF "links.md:2 names https://github.com/$GH_FORMER/helix.go, under the GitHub organisation's former name, which GitHub redirects only until another account takes it: name https://github.com/$GH_ORG/helix.go" && printf '%s' "$out" | grep -qF "links.md:5 names https://github.com/$GH_FORMER/$MIRRORED, under the GitHub organisation's former name" && echo yes || echo no)" "$out"
report 'a mirror over SSH, and a repository on Entire, are flagged as before' "$(printf '%s' "$out" | grep -qF "links.md:3 names git@github.com:$GH_ORG/$MIRRORED.git: the repository lives on Entire, as $PROJECT_KEY/$MIRRORED" && printf '%s' "$out" | grep -qF "links.md:4 names https://github.com/$GH_ORG/website: the repository lives on Entire, as $PROJECT_KEY/website" && echo yes || echo no)" "$out"
rm -rf "$MIR"

# The checks on scripts and requirements, each proved by a failure seeded on purpose.
echo
echo "apply.mjs: scripts, requirements and what stays private"
SEED=$(mktemp -d)
mkdir -p "$SEED/scripts" "$SEED/.agents"
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]}}\n' >"$SEED/.agents/manifest.json"
printf '# seed\n' >"$SEED/AGENTS.md"
printf 'min_version = "'"$MISE_MIN"'"\n\n[tasks.ci]\nrun = "true"\n' >"$SEED/mise.toml"
cat >"$SEED/scripts/unchecked.sh" <<'SH'
#!/usr/bin/env bash
# A comment naming docker is not using it.
message="docker is named in a string"
echo "run docker to see"
node -e 1
VALUE=1 npm ci
result="$(jq -r . file)"
SH
cat >"$SEED/scripts/checked.sh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
# --help
require_pinned npm
command -v curl >/dev/null
npm ci
curl -s https://example.com
SH
seed() { node "$ROOT/scripts/apply.mjs" --check "$SEED" 2>&1; }
node "$ROOT/scripts/apply.mjs" "$SEED" >/dev/null 2>&1
out=$(seed)
report 'a script running unchecked CLIs fails, naming each' "$(printf '%s' "$out" | grep -q 'scripts/unchecked.sh runs .*node' && printf '%s' "$out" | grep -q 'unchecked.sh runs .*npm' && printf '%s' "$out" | grep -q 'unchecked.sh runs .*jq' && echo yes || echo no)" "$out"
report 'a tool named only in a comment or a string does not count' "$(printf '%s' "$out" | grep -q 'unchecked.sh runs .*docker' && echo no || echo yes)" "$out"
report 'a script that checks what it runs passes' "$(printf '%s' "$out" | grep -q 'scripts/checked.sh runs' && echo no || echo yes)" "$out"
report 'a script without set -e fails' "$(printf '%s' "$out" | grep -q 'unchecked.sh has no `set -euo pipefail`' && echo yes || echo no)" "$out"
report 'a script without --help fails' "$(printf '%s' "$out" | grep -q 'unchecked.sh does not answer --help' && echo yes || echo no)" "$out"
report 'a repository without a README fails' "$(printf '%s' "$out" | grep -q 'README.md is missing' && echo yes || echo no)" "$out"
report 'a repository with a gate and no lint task fails' "$(printf '%s' "$out" | grep -q 'no `lint` task' && echo yes || echo no)" "$out"
report 'common.sh is rendered beside the scripts' "$(sh -n "$SEED/scripts/lib/common.sh" 2>/dev/null; grep -q 'require_pinned()' "$SEED/scripts/lib/common.sh" && echo yes || echo no)"
printf '# seed\n\n## Requirements\n\n- npm\n' >"$SEED/README.md"
out=$(seed)
report 'a README without the shared sections fails' "$(printf '%s' "$out" | grep -q 'no "## Setup" section' && printf '%s' "$out" | grep -q 'no "## Commands" section' && echo yes || echo no)" "$out"
report 'a CLI a script checks must be in the Requirements' "$(printf '%s' "$out" | grep -q "Requirements does not name curl" && echo yes || echo no)" "$out"
report 'a CLI the Requirements name passes' "$(printf '%s' "$out" | grep -q 'Requirements does not name npm' && echo no || echo yes)" "$out"
report 'a repository with a CI workflow and no Depot pin fails' "$(printf '%s' "$out" | grep -q 'mise.toml pins no depot' && echo yes || echo no)" "$out"
printf 'min_version = "'"$MISE_MIN"'"\n\n[tools]\nnode = "%s"\ndepot = "0.0.1"\n\n[tasks.ci]\nrun = "true"\n' "$(jq -r .toolchain.node "$ROOT/workspace/baseline.json")" >"$SEED/mise.toml"
out=$(seed)
report 'a Node pin without npm fails, naming the npm to pin' "$(printf '%s' "$out" | grep -q 'pins node and no npm' && echo yes || echo no)" "$out"
report 'a Depot pin other than the baseline fails' "$(printf '%s' "$out" | grep -q 'mise.toml pins depot 0.0.1' && echo yes || echo no)" "$out"

# A public repository naming what a private manifest calls private. Runs from a scratch copy of
# this repository's scripts, so the private manifest and the public one are both scratch.
PUBLIC=$(mktemp -d)
mkdir -p "$PUBLIC/ai/workspace" "$PUBLIC/ai/scripts/lib" "$PUBLIC/ai/mcp" "$PUBLIC/platform/.agents" "$PUBLIC/schemas/.agents"
cp -R "$ROOT/scripts/." "$PUBLIC/ai/scripts/"
cp -R "$ROOT/workspace/." "$PUBLIC/ai/workspace/"
cp -R "$ROOT/mcp/." "$PUBLIC/ai/mcp/"
cp -R "$ROOT/plugins" "$PUBLIC/ai/plugins"
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]},"privateTerms":["super-secret-host"]}\n' >"$PUBLIC/platform/.agents/manifest.json"
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]},"mirror":{"tags":["v*"]}}\n' >"$PUBLIC/schemas/.agents/manifest.json"
printf '# public\n' >"$PUBLIC/schemas/AGENTS.md"
printf 'reaches super-Secret-Host at night\n' >"$PUBLIC/schemas/notes.md"
node "$PUBLIC/ai/scripts/apply.mjs" "$PUBLIC/schemas" >/dev/null 2>&1
out=$(node "$PUBLIC/ai/scripts/apply.mjs" --check "$PUBLIC/schemas" 2>&1)
report 'a public repository naming a private term fails, at its line' "$(printf '%s' "$out" | grep -q 'notes.md:1 names private infrastructure' && echo yes || echo no)" "$out"
report 'the term comes from the private manifest, never this repository' "$(grep -rqs 'super-secret-host' "$ROOT/workspace" "$ROOT/scripts/apply.mjs" "$ROOT/scripts/lib" && echo no || echo yes)"
rm -rf "$PUBLIC/platform"
out=$(node "$PUBLIC/ai/scripts/apply.mjs" --check "$PUBLIC/schemas" 2>&1)
report 'without a private checkout the check has nothing to read and passes' "$(printf '%s' "$out" | grep -q 'names private infrastructure' && echo no || echo yes)" "$out"
rm -rf "$SEED" "$PUBLIC"

# The scripts layout (workspace/STANDARD.md): where a script sits, the purpose line it starts with, the
# catalog rendered from those lines, the helpers rendered for a script one folder down, and the files
# every repository shares, rendered from workspace/shared/. Each refusal is proved by a failure seeded
# on purpose, in a git work tree, so untracked files are listed as a clone lists them.
echo
echo "apply.mjs: the scripts layout, its catalog and the shared files"
LAY=$(cd "$(mktemp -d)" && pwd -P)
# layout_repo <dir>: a repository with a manifest, a gate and an empty scripts/.
layout_repo() {
  mkdir -p "$1/.agents" "$1/scripts"
  git init -q -b main "$1"
  printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]}}\n' >"$1/.agents/manifest.json"
  printf '# scratch\n' >"$1/AGENTS.md"
  printf 'min_version = "%s"\n\n[tasks.ci]\nrun = "true"\n\n[tasks.lint]\nrun = "true"\n' "$MISE_MIN" >"$1/mise.toml"
}
# lay_manifest <dir> <jq filter>: edits the repository's manifest.
lay_manifest() { jq "$2" "$1/.agents/manifest.json" >"$LAY/manifest.json" && mv "$LAY/manifest.json" "$1/.agents/manifest.json"; }
lay_render() { node "$ROOT/scripts/apply.mjs" "$1" >/dev/null 2>&1; }
lay_check() { node "$ROOT/scripts/apply.mjs" --check "$1" 2>&1; }
# mjs <file> <purpose>: a module whose first comment line says what it is for.
mjs() { mkdir -p "$(dirname "$1")" && printf '// %s\n\nexport {};\n' "$2" >"$1"; }
# rows_of <file>: a catalog's lines with the padding that aligns its tables taken out.
rows_of() { sed -E 's/ +\|/ |/g' "$1" 2>/dev/null; }

SUB="$LAY/sub"
layout_repo "$SUB"
mkdir -p "$SUB/scripts/dev"
cat >"$SUB/scripts/dev/hello.sh" <<'SH'
#!/usr/bin/env bash
# USAGE-START
# Says hello from one folder down.
#
#   bash scripts/dev/hello.sh
# USAGE-END
set -euo pipefail
. "$(dirname "$0")/../lib/common.sh"
answer_help "$@"
ok hello
SH
lay_render "$SUB"
report 'a script one folder down gets scripts/lib/common.sh, whose header says how to source it from there' "$([ -f "$SUB/scripts/lib/common.sh" ] && grep -qF '. "$(dirname "$0")/../lib/common.sh"' "$SUB/scripts/lib/common.sh" && echo yes || echo no)" "$(sed -n 1,14p "$SUB/scripts/lib/common.sh" 2>/dev/null)"
out=$(cd "$SUB" && bash scripts/dev/hello.sh --help 2>&1 && bash scripts/dev/hello.sh 2>&1)
report 'sourced from there, it answers --help and prints' "$(printf '%s' "$out" | grep -qxF 'Says hello from one folder down.' && printf '%s' "$out" | grep -q 'hello$' && echo yes || echo no)" "$out"
LIBONLY="$LAY/libonly"
layout_repo "$LIBONLY"
mkdir -p "$LIBONLY/scripts/lib"
printf '# A helper nothing sources yet.\n' >"$LIBONLY/scripts/lib/own.sh"
lay_render "$LIBONLY"
report 'a shell file under scripts/lib/ alone renders no helpers' "$([ ! -e "$LIBONLY/scripts/lib/common.sh" ] && echo yes || echo no)"
# Named as a repository the baseline mirrors, whose release scripts share scripts/lib/release.sh.
PUBREL="$LAY/schemas"
layout_repo "$PUBREL"
lay_manifest "$PUBREL" '.mirror = {"tags": ["v*"]}'
mkdir -p "$PUBREL/scripts/release"
sed 's/Says hello from one folder down./Releases from one folder down./' "$SUB/scripts/dev/hello.sh" >"$PUBREL/scripts/release/release.sh"
lay_render "$PUBREL"
report 'a public repository whose release script sits in scripts/release/ gets scripts/lib/release.sh, which says how to source it from there' "$([ -f "$PUBREL/scripts/lib/common.sh" ] && grep -qF '. "$(dirname "$0")/../lib/release.sh"' "$PUBREL/scripts/lib/release.sh" && echo yes || echo no)"
report 'the release scripts in scripts/release/ are denied beside the flat ones' "$(jq -e '.permissions.deny as $deny | ["Bash(bash scripts/release.sh:*)", "Bash(bash ./scripts/release.sh:*)", "Bash(node scripts/release.mjs run:*)", "Bash(bash scripts/release/release.sh:*)", "Bash(bash ./scripts/release/release.sh:*)", "Bash(node scripts/release/release.mjs run:*)", "Bash(node ./scripts/release/release.mjs run:*)"] | all(. as $rule | $deny | index($rule) != null)' "$SUB/.claude/settings.json" >/dev/null && echo yes || echo no)" "$(jq -c '.permissions.deny' "$SUB/.claude/settings.json" 2>/dev/null)"
report 'and the release hub'"'"'s read-only plan and check stay allowed' "$(jq -e '.permissions.deny | map(select(test("release\\.mjs(:| plan| check)"))) | length == 0' "$SUB/.claude/settings.json" >/dev/null && echo yes || echo no)" "$(jq -c '.permissions.deny' "$SUB/.claude/settings.json" 2>/dev/null)"

# A directory of more than fifteen scripts, lib/ and the tests aside, puts each in a folder of the vocabulary.
FS="$LAY/folders"
layout_repo "$FS"
for n in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16; do mjs "$FS/scripts/check/c$n.mjs" "Checks case $n."; done
mjs "$FS/scripts/loose.mjs" "Sits at the top."
printf '{}\n' >"$FS/scripts/names.json"
mjs "$FS/scripts/tools/x.mjs" "Sits in a folder outside the vocabulary."
mjs "$FS/scripts/bundler/plugin.mjs" "Sits in a folder the manifest adds."
mkdir -p "$FS/scripts/fixtures"
printf '{}\n' >"$FS/scripts/fixtures/data.json"
mjs "$FS/scripts/check/test-old.mjs" "Is named the old way."
mjs "$FS/scripts/check/test-hygiene.test.mjs" "Tests a subject whose name starts with test-."
mjs "$FS/scripts/check/build/x.mjs" "Sits in a folder the checks skip."
mjs "$FS/scripts/check/deep/sub.mjs" "Sits deeper, which is free."
printf 'export {};\n' >"$FS/scripts/check/silent.mjs"
lay_manifest "$FS" '.scriptFolders = ["bundler"]'
lay_render "$FS"
out=$(lay_check "$FS")
report 'a script loose at the top of a folder-sized directory is refused' "$(printf '%s' "$out" | grep -qF 'folders/scripts/loose.mjs sits at the top of scripts/, which holds 23 scripts' && echo yes || echo no)" "$out"
report 'a data file at its top is not' "$(printf '%s' "$out" | grep -q 'names.json' && echo no || echo yes)" "$out"
report 'a first-level folder outside the vocabulary is refused' "$(printf '%s' "$out" | grep -qF 'folders/scripts/tools/ is not a folder of the scripts layout' && echo yes || echo no)" "$out"
report 'a folder the manifest adds (scriptFolders), one holding no script and a deeper one are not' "$(printf '%s' "$out" | grep -qE 'scripts/(bundler|fixtures|check/deep)/' && echo no || echo yes)" "$out"
report 'a script named test-* is refused, a test named <subject>.test.<ext> is not' "$(printf '%s' "$out" | grep -qF 'folders/scripts/check/test-old.mjs is named test-*' && ! printf '%s' "$out" | grep -qF 'test-hygiene.test.mjs is named' && echo yes || echo no)" "$out"
report 'a folder the checks on scripts would skip is refused' "$(printf '%s' "$out" | grep -qF 'folders/scripts/check/build/ is named build' && echo yes || echo no)" "$out"
report 'a script with no purpose line is refused' "$(printf '%s' "$out" | grep -qF 'folders/scripts/check/silent.mjs has no purpose line' && echo yes || echo no)" "$out"
report 'the catalog says what each folder holds, then lists each folder'"'"'s scripts' "$(rows_of "$FS/scripts/README.md" | grep -qF '| `check/` | The gate'"'"'s runner and every check, lint and invariant suite |' && grep -qxF '## `check/`' "$FS/scripts/README.md" && rows_of "$FS/scripts/README.md" | grep -qF '| `deep/sub.mjs` | Sits deeper, which is free. |' && echo yes || echo no)" "$(cat "$FS/scripts/README.md" 2>/dev/null)"
lay_manifest "$FS" '.scriptDirs = ["web/scripts"]'
mjs "$FS/web/scripts/said.mjs" "Says what it is for."
printf 'export {};\n' >"$FS/web/scripts/unsaid.mjs"
lay_render "$FS"
out=$(lay_check "$FS")
report 'a directory the manifest lists (scriptDirs) is covered too: its catalog rendered, its scripts checked' "$(rows_of "$FS/web/scripts/README.md" | grep -qF '| `said.mjs` | Says what it is for. |' 2>/dev/null && printf '%s' "$out" | grep -qF 'folders/web/scripts/unsaid.mjs has no purpose line' && echo yes || echo no)" "$out"

SMALL="$LAY/small"
layout_repo "$SMALL"
for n in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do mjs "$SMALL/scripts/tool$n.mjs" "Does thing $n."; done
for n in 1 2 3; do mjs "$SMALL/scripts/tool$n.test.mjs" "Tests thing $n."; done
mjs "$SMALL/scripts/lib/helper.mjs" "Helps."
lay_render "$SMALL"
out=$(lay_check "$SMALL")
report 'fifteen scripts, lib/ and the tests aside, may stay flat' "$(printf '%s' "$out" | grep -q 'sits at the top' && echo no || echo yes)" "$out"
mjs "$SMALL/scripts/tool16.mjs" "Does thing 16."
lay_render "$SMALL"
out=$(lay_check "$SMALL")
report 'a sixteenth makes the directory folder-sized, and each loose script is refused' "$(printf '%s' "$out" | grep -qF 'small/scripts/tool16.mjs sits at the top of scripts/, which holds 16 scripts' && printf '%s' "$out" | grep -qF 'small/scripts/tool1.mjs sits at the top' && echo yes || echo no)" "$out"

for bad in '.scriptDirs = ["../elsewhere"]' '.scriptFolders = ["Has Space"]' '.shared = [{"from": "lint/order.mjs"}]' '.shared = [{"from": "lint/nope.mjs", "to": "scripts/lint/nope.mjs"}]' '.shared = [{"from": "lint/order.mjs", "to": "/abs/order.mjs"}]' '.shared = [{"from": "lint/order.mjs", "to": "scripts/x.mjs", "mode": "755"}]'; do
  cp "$SMALL/.agents/manifest.json" "$LAY/kept.json"
  lay_manifest "$SMALL" "$bad"
  out=$(lay_check "$SMALL")
  report "a manifest with $bad is refused, naming the key" "$(printf '%s' "$out" | grep -qE 'error: small/manifest (scriptDirs|scriptFolders|shared)' && echo yes || echo no)" "$out"
  mv "$LAY/kept.json" "$SMALL/.agents/manifest.json"
done

# Purpose lines in each form a script starts with, and the catalog rendered from them.
CAT="$LAY/catalog"
layout_repo "$CAT"
cat >"$CAT/scripts/release.sh" <<'SH'
#!/usr/bin/env bash
# USAGE-START
# Releases the thing: tags it, then waits.
#
#   bash scripts/release.sh <X.Y.Z>
# USAGE-END
set -euo pipefail
SH
cat >"$CAT/scripts/env.sh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail

# Loads the environment. Then says so.
SH
cat >"$CAT/scripts/build-site.mjs" <<'JS'
#!/usr/bin/env node
import fs from "node:fs";
import {
  join,
  resolve,
} from "node:path";

/**
 * Builds the site, e.g. its pages, from `content/*.md`. Then copies the assets.
 */
export const pages = [fs, join, resolve];
JS
cat >"$CAT/scripts/fetch.py" <<'PY'
#!/usr/bin/env python3
"""Fetches the data | politely.

More detail.
"""
PY
mjs "$CAT/scripts/build-site.test.mjs" "Tests the site build."
mjs "$CAT/scripts/whole.test.mjs" "Holds the whole repository to its rules."
mjs "$CAT/scripts/lib/util.mjs" "What two scripts share."
mjs "$CAT/scripts/long.mjs" "Writes every page of the documentation from the contract and its examples, each under its operation: every example compiled against the published declarations, then checked against what the API answers today."
mjs "$CAT/scripts/wordy.mjs" "Writes every page of the documentation from the contract and its examples, each page under its operation, every example compiled against the published declarations, then checked against what the API answers today: so nothing a reader copies is stale."
cat >>"$CAT/mise.toml" <<'TOML'

[tasks.release]
description = "Runs scripts/env.sh, which a description never counts for"
run = "bash scripts/release.sh"

[tasks.site]
run = [
  "node ./scripts/build-site.mjs --out dist",
]

[tasks.fetch]
dir = "scripts"
run = "python3 fetch.py"
TOML
lay_render "$CAT"
README="$CAT/scripts/README.md"
report 'the catalog is rendered, marked as generated' "$(head -1 "$README" 2>/dev/null | grep -qF '<!-- Generated by mountaya/ai (scripts/apply.mjs)' && echo yes || echo no)" "$(head -3 "$README" 2>/dev/null)"
report 'a USAGE-START block'"'"'s first line is the purpose, and the task that runs the script is named' "$(rows_of "$README" | grep -qxF '| `release.sh` | Releases the thing: tags it, then waits. | | `release` |' && echo yes || echo no)" "$(cat "$README" 2>/dev/null)"
report 'a comment after set -e is the purpose, its first sentence only, and a description names no task' "$(rows_of "$README" | grep -qxF '| `env.sh` | Loads the environment. | | |' && echo yes || echo no)" "$(cat "$README" 2>/dev/null)"
report 'a docblock after the imports is the purpose, and its test is listed with it' "$(rows_of "$README" | grep -qxF '| `build-site.mjs` | Builds the site, e.g. its pages, from `content/*.md`. | `build-site.test.mjs` | `site` |' && echo yes || echo no)" "$(cat "$README" 2>/dev/null)"
report 'a docstring is the purpose, a pipe escaped, and a task'"'"'s dir is read' "$(rows_of "$README" | grep -qxF '| `fetch.py` | Fetches the data \| politely. | | `fetch` |' && echo yes || echo no)" "$(cat "$README" 2>/dev/null)"
report 'a test with no subject beside it is listed on its own' "$(rows_of "$README" | grep -qxF '| `whole.test.mjs` | Holds the whole repository to its rules. | | |' && ! grep -q '^| `build-site.test.mjs` |' "$README" && echo yes || echo no)" "$(cat "$README" 2>/dev/null)"
report 'a purpose past 160 characters is cut at its first colon, or else at a word' "$(rows_of "$README" | grep -qxF '| `long.mjs` | Writes every page of the documentation from the contract and its examples, each under its operation. | | |' && rows_of "$README" | grep -qxF '| `wordy.mjs` | Writes every page of the documentation from the contract and its examples, each page under its operation, every example compiled against the published… | | |' && echo yes || echo no)" "$(grep -E 'long|wordy' "$README" 2>/dev/null)"
report 'lib/ has its own table' "$(grep -qxF '## `lib/`' "$README" && rows_of "$README" | grep -qxF '| `util.mjs` | What two scripts share. | | |' && echo yes || echo no)" "$(cat "$README" 2>/dev/null)"
report 'each table is laid out as Prettier and Oxfmt lay one out: every row as wide as its header, the delimiter in dashes' "$(node -e 'const tables = require("fs").readFileSync(process.argv[1], "utf8").split(/\n(?!\|)/).map((block) => block.split("\n").filter((line) => line.startsWith("|"))); process.exit(tables.every((rows) => new Set(rows.map((row) => [...row].length)).size <= 1) ? 0 : 1)' "$README" && grep -qE '^\| -{3,} \| -{3,} \| -{3,} \| -{3,} \|$' "$README" && echo yes || echo no)" "$(cat "$README" 2>/dev/null)"
out=$(lay_check "$CAT")
report 'a catalog rendered from the scripts as they are passes' "$(printf '%s' "$out" | grep -q 'drift: catalog/scripts/README.md' && echo no || echo yes)" "$out"
sed -i.bak 's/Fetches the data | politely./Fetches the data, slowly./' "$CAT/scripts/fetch.py" && rm -f "$CAT/scripts/fetch.py.bak"
out=$(lay_check "$CAT")
report 'a purpose line changed leaves the catalog stale, and --check says so' "$(printf '%s' "$out" | grep -qF 'drift: catalog/scripts/README.md' && echo yes || echo no)" "$out"
OWN="$LAY/own"
layout_repo "$OWN"
mjs "$OWN/scripts/tool.mjs" "Does the thing."
printf '# Our scripts\n\nWritten by hand.\n' >"$OWN/scripts/README.md"
lay_render "$OWN"
out=$(lay_check "$OWN")
report 'a scripts/README.md written by hand is never overwritten, and is reported' "$(grep -qxF 'Written by hand.' "$OWN/scripts/README.md" && printf '%s' "$out" | grep -qF 'own/scripts/README.md is written by hand' && echo yes || echo no)" "$out"

# The files every repository shares, rendered from one source, here a scratch copy of this repository
# with a shared shell script beside the real lint rules.
SHAI="$LAY/ws/ai"
mkdir -p "$SHAI"
cp -R "$ROOT/scripts" "$ROOT/workspace" "$ROOT/mcp" "$ROOT/plugins" "$SHAI/"
mkdir -p "$SHAI/workspace/shared/tools"
printf '#!/usr/bin/env bash\n# Says what it shares.\necho shared\n' >"$SHAI/workspace/shared/tools/share.sh"
SHR="$LAY/ws/consumer"
layout_repo "$SHR"
lay_manifest "$SHR" '.shared = [{"from": "lint/order.mjs", "to": "scripts/lint/order.mjs"}, {"from": "tools/share.sh", "to": "scripts/share.sh"}]'
node "$SHAI/scripts/apply.mjs" "$SHR" >/dev/null 2>&1
report 'a shared file is its source with the generated marker as its first comment line' "$(head -1 "$SHR/scripts/lint/order.mjs" 2>/dev/null | grep -qxF '// Generated by mountaya/ai (scripts/apply.mjs) from workspace/shared/lint/order.mjs. Edit it there.' && tail -n +2 "$SHR/scripts/lint/order.mjs" | cmp -s - "$ROOT/workspace/shared/lint/order.mjs" && echo yes || echo no)" "$(head -3 "$SHR/scripts/lint/order.mjs" 2>/dev/null)"
report 'after the shebang, where its source has one' "$([ "$(head -1 "$SHR/scripts/share.sh" 2>/dev/null)" = '#!/usr/bin/env bash' ] && sed -n 2p "$SHR/scripts/share.sh" | grep -qxF '# Generated by mountaya/ai (scripts/apply.mjs) from workspace/shared/tools/share.sh. Edit it there.' && sed -n 3p "$SHR/scripts/share.sh" | grep -qxF '# Says what it shares.' && echo yes || echo no)" "$(cat "$SHR/scripts/share.sh" 2>/dev/null)"
report 'the catalog reads its purpose past the marker' "$(rows_of "$SHR/scripts/README.md" | grep -qF '| `share.sh` | Says what it shares. |' 2>/dev/null && echo yes || echo no)" "$(cat "$SHR/scripts/README.md" 2>/dev/null)"
out=$(node "$SHAI/scripts/apply.mjs" --check "$SHR" 2>&1)
report 'a shared file as rendered passes' "$(printf '%s' "$out" | grep -q 'drift: consumer/scripts/' && echo no || echo yes)" "$out"
printf '// edited here\n' >>"$SHR/scripts/lint/order.mjs"
printf '# changed at the source\n' >>"$SHAI/workspace/shared/tools/share.sh"
out=$(node "$SHAI/scripts/apply.mjs" --check "$SHR" 2>&1)
report 'a copy edited by hand, or a source changed, is drift' "$(printf '%s' "$out" | grep -qxF 'drift: consumer/scripts/lint/order.mjs' && printf '%s' "$out" | grep -qxF 'drift: consumer/scripts/share.sh' && echo yes || echo no)" "$out"
node "$SHAI/scripts/apply.mjs" "$SHR" >/dev/null 2>&1
report 'and rendering writes the source back' "$(grep -q 'edited here' "$SHR/scripts/lint/order.mjs" && echo no || echo yes)"
report 'the lint rules every TypeScript repository shares have one source here' "$(for f in plugin rules cssOrder violations order css.test rules.test; do [ -f "$ROOT/workspace/shared/lint/$f.mjs" ] || echo missing; done | grep -q missing && echo no || echo yes)"
rm -rf "$LAY"

# A clone's installer refuses to run anywhere else.
NOGIT=$(mktemp -d)
mkdir -p "$NOGIT/.agents"
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]}}\n' >"$NOGIT/.agents/manifest.json"
printf 'min_version = "'"$MISE_MIN"'"\n\n[tasks.ci]\nrun = "true"\n' >"$NOGIT/mise.toml"
printf '# scratch\n' >"$NOGIT/AGENTS.md"
node "$ROOT/scripts/apply.mjs" "$NOGIT" >/dev/null 2>&1
out=$(cd "$NOGIT" && sh .githooks/install 2>&1)
rc=$?
report 'outside a git work tree install stops and says why' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -q 'Not in a git work tree' && echo yes || echo no)" "exit $rc: $out"
rm -rf "$NOGIT"

# scripts/lib/upkeep.sh: rendered where the manifest opts in, and what each helper does, sourced in a
# scratch repository beside a sibling whose mise.toml pins what is kept. Fakes of df, lsof, mise,
# uname and xcodebuild stand first on PATH, and every machine-wide directory is under the scratch.
echo
echo "apply.mjs: scripts/lib/upkeep.sh, the disk check, the clean and the prune"
UK=$(cd "$(mktemp -d)" && pwd -P)
UKR="$UK/sdk"
mkdir -p "$UKR/.agents" "$UKR/scripts" "$UK/bin" "$UK/other"
git init -q -b main "$UKR"
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]},"upkeep":true}\n' >"$UKR/.agents/manifest.json"
printf '# scratch\n' >"$UKR/AGENTS.md"
printf 'min_version = "%s"\n\n[tools]\njava = "temurin-21"\n\n[tasks.ci]\nrun = "true"\n\n[tasks.lint]\nrun = "true"\n' "$MISE_MIN" >"$UKR/mise.toml"
cat >"$UKR/scripts/clean.sh" <<'SH'
#!/usr/bin/env bash
# Cleans.
set -euo pipefail
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/upkeep.sh"
answer_help "$@"
SH
node "$ROOT/scripts/apply.mjs" "$UKR" >/dev/null 2>&1
report 'a repository whose manifest sets upkeep gets scripts/lib/upkeep.sh, which says how to source it from one folder down' "$([ -f "$UKR/scripts/lib/upkeep.sh" ] && bash -n "$UKR/scripts/lib/upkeep.sh" && grep -qF '. "$(dirname "$0")/../lib/upkeep.sh"' "$UKR/scripts/lib/upkeep.sh" && echo yes || echo no)"
jq '.upkeep = "yes"' "$UKR/.agents/manifest.json" >"$UK/manifest.json" && cp "$UK/manifest.json" "$UKR/.agents/manifest.json"
out=$(node "$ROOT/scripts/apply.mjs" --check "$UKR" 2>&1)
report 'an upkeep that is not true or false is refused' "$(printf '%s' "$out" | grep -qF 'manifest upkeep must be true or false' && echo yes || echo no)" "$out"
jq 'del(.upkeep)' "$UK/manifest.json" >"$UKR/.agents/manifest.json"
node "$ROOT/scripts/apply.mjs" "$UKR" >/dev/null 2>&1
report 'and one that no longer opts in loses the rendered copy' "$([ ! -e "$UKR/scripts/lib/upkeep.sh" ] && [ -f "$UKR/scripts/lib/common.sh" ] && echo yes || echo no)"
jq '.upkeep = true' "$UK/manifest.json" >"$UKR/.agents/manifest.json"
node "$ROOT/scripts/apply.mjs" "$UKR" >/dev/null 2>&1

# df answers $UK/free-kb kilobytes free and logs what it was asked about; lsof prints a process id for
# a path under $UK/held and, as lsof does where it finds no holder for some file, exits 1 either
# way; mise answers `where <tool>` from $UK/where-<tool>; uname and xcodebuild say what $UK/uname and
# $UK/xcode hold, and xcodebuild logs that it was asked.
cat >"$UK/bin/df" <<'FAKE'
#!/bin/sh
for last in "$@"; do :; done
printf '%s\n' "$last" >>"$UK_DIR/df.log"
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk 999999999 1 %s 1%% /\n' "$(cat "$UK_DIR/free-kb")"
FAKE
cat >"$UK/bin/lsof" <<'FAKE'
#!/bin/sh
for last in "$@"; do :; done
case "$last" in "$UK_DIR"/held*) echo 4242 ;; esac
exit 1
FAKE
cat >"$UK/bin/mise" <<'FAKE'
#!/bin/sh
[ "$1" = where ] && [ -f "$UK_DIR/where-$2" ] && { cat "$UK_DIR/where-$2"; exit 0; }
exit 1
FAKE
cat >"$UK/bin/uname" <<'FAKE'
#!/bin/sh
cat "$UK_DIR/uname"
FAKE
cat >"$UK/bin/xcodebuild" <<'FAKE'
#!/bin/sh
echo asked >>"$UK_DIR/xcodebuild.log"
printf 'Xcode %s\nBuild version 1\n' "$(cat "$UK_DIR/xcode")"
FAKE
chmod +x "$UK/bin/df" "$UK/bin/lsof" "$UK/bin/mise" "$UK/bin/uname" "$UK/bin/xcodebuild"
printf 'Darwin\n' >"$UK/uname"
printf '27.2\n' >"$UK/xcode"
printf '%s\n' "$((20 * 1048576))" >"$UK/free-kb"
# What the sibling beside it pins and creates, read by named; this repository's own mise.toml pins java.
cat >"$UK/other/mise.toml" <<'TOML'
[tools]
flutter = "3.1.0"

[tasks."test:floor"]
run = "bash scripts/run-floor-tests.sh flutter@3.0.0"

[tasks."android:packages"]
run = "sdkmanager 'platforms;android-35' 'ndk;26.0.0' 'system-images;android-35;google_apis;arm64-v8a'"

[tasks."android:emulator"]
run = "avdmanager create avd --force --name mountaya-kept --package x"
TOML
# upkeep <shell>: the shell run at the repository's root as scripts/clean.sh, with the libraries
# sourced, the fakes first on PATH, the machine-wide directories under the scratch, and CI set only
# where UK_CI says.
upkeep() { (cd "$UKR" && env -u MOUNTAYA_MIN_FREE_GB CI="${UK_CI:-}" PATH="$UK/bin:$PATH" UK_DIR="$UK" HOME="$UK/home" ANDROID_HOME="$UK/android" ANDROID_AVD_HOME="$UK/avd" bash -c 'set -euo pipefail; . scripts/lib/common.sh; . scripts/lib/upkeep.sh; '"$1" scripts/clean.sh </dev/null 2>&1); }

out=$(UK_CI=true upkeep 'check_disk 25 15 build; echo after')
report 'check_disk passes under CI without looking, saying why' "$(printf '%s' "$out" | grep -qF 'CI: the runner is sized for the gate' && printf '%s' "$out" | grep -qx after && [ ! -e "$UK/df.log" ] && echo yes || echo no)" "$out"
out=$(upkeep 'cd scripts && check_disk 25 15 build "mise run clean -- --dry-run # what it would delete"')
rc=$?
report 'a first gate short of room is refused, with each next step and how to ask for less' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qF 'has 20 GB free, and the gate asks for 25 GB' && printf '%s' "$out" | grep -qF 'mise run clean -- --dry-run # what it would delete' && printf '%s' "$out" | grep -qF 'MOUNTAYA_MIN_FREE_GB=<n> mise run ci' && echo yes || echo no)" "exit $rc: $out"
report 'measured at the repository'"'"'s root, from wherever it runs' "$([ "$(cat "$UK/df.log" 2>/dev/null)" = "$UKR" ] && echo yes || echo no)" "$(cat "$UK/df.log" 2>/dev/null)"
mkdir -p "$UKR/build" "$UKR/out"
out=$(upkeep 'check_disk 25 15 "build out"')
report 'a later gate, every directory it names built, asks for the later figure' "$([ $? -eq 0 ] && printf '%s' "$out" | grep -qF '20 GB free on the disk this repository builds on; the gate asks for 15 GB' && echo yes || echo no)" "$out"
rmdir "$UKR/out"
out=$(upkeep 'check_disk 25 15 "build out"')
report 'and a gate one of them is missing from is a first one' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'the gate asks for 25 GB' && echo yes || echo no)" "$out"
out=$(upkeep 'MOUNTAYA_MIN_FREE_GB=5 check_disk 25 15 "build out"')
report 'MOUNTAYA_MIN_FREE_GB asks for that many instead' "$([ $? -eq 0 ] && printf '%s' "$out" | grep -qF 'the gate asks for 5 GB' && echo yes || echo no)" "$out"

out=$(upkeep 'upkeep_options --all --dry-run -- --dry-run --; echo "<$upkeep_all $upkeep_dry_run $upkeep_lists>"')
report 'upkeep_options reads the options a script takes, a bare -- skipped, and --dry-run lists alone' "$(printf '%s' "$out" | grep -qx '<0 1 1>' && echo yes || echo no)" "$out"
out=$(upkeep 'upkeep_options --yes --; a=$upkeep_lists; upkeep_options --yes -- --yes; echo "<$a $upkeep_lists $upkeep_yes>"')
report 'a script taking --yes lists alone without it, and deletes with it' "$(printf '%s' "$out" | grep -qx '<1 0 1>' && echo yes || echo no)" "$out"
out=$(upkeep 'upkeep_options --yes -- --all')
report 'an option the script does not take is refused, pointing at its --help' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'Unknown argument: --all' && printf '%s' "$out" | grep -qF 'bash scripts/clean.sh --help' && echo yes || echo no)" "$out"

mkdir -p "$UK/outside" "$UKR/build/cache"
printf 'kept\n' >"$UK/outside/file"
printf 'old\n' >"$UKR/build/cache/old"
ln -s "$UK/outside" "$UKR/escape"
out=$(upkeep 'upkeep_options --all --dry-run -- --dry-run; remove build/cache "a build no task makes"; upkeep_tally "every build is in use"')
report 'remove under --dry-run lists the path with its size and why, and deletes nothing' "$(printf '%s' "$out" | grep -qF 'would delete build/cache (0 MB): a build no task makes' && printf '%s' "$out" | grep -qF 'would be freed' && [ -f "$UKR/build/cache/old" ] && echo yes || echo no)" "$out"
out=$(upkeep 'upkeep_options --all --dry-run --; remove build/cache "a build no task makes"; upkeep_tally "every build is in use"')
report 'and without it deletes the path, and tallies what was freed' "$(printf '%s' "$out" | grep -qF 'deleted build/cache' && printf '%s' "$out" | grep -qE '✓ [0-9]+ MB freed' && [ ! -e "$UKR/build/cache" ] && echo yes || echo no)" "$out"
out=$(upkeep 'remove escape/file "behind a link"')
report 'a path whose directory leads out of the repository through a link is refused, and nothing deleted' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF "Refusing to delete escape/file: it is not inside $UKR" && [ -f "$UK/outside/file" ] && echo yes || echo no)" "$out"
out=$(upkeep 'remove ../outside "above the root"')
report 'and so is one that climbs out with ..' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'Refusing to delete ../outside' && [ -d "$UK/outside" ] && echo yes || echo no)" "$out"
out=$(upkeep 'remove . "the root itself"')
report 'and the root itself' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'Refusing to delete .:' && [ -d "$UKR/scripts" ] && echo yes || echo no)" "$out"
out=$(upkeep 'remove escape "a link left behind"')
report 'a link is deleted as a link, never what it leads to' "$([ ! -e "$UKR/escape" ] && [ ! -L "$UKR/escape" ] && [ -f "$UK/outside/file" ] && echo yes || echo no)" "$out"
out=$(upkeep 'remove missing "nothing"; upkeep_tally "every build is in use"')
report 'nothing found says what stays' "$(printf '%s' "$out" | grep -qF 'Nothing to delete: every build is in use' && echo yes || echo no)" "$out"

mkdir -p "$UK/held/dir" "$UK/free"
: >"$UK/held/file.ini"
out=$(upkeep 'held_open "$UK_DIR/held/dir" && echo dir-held; held_open "$UK_DIR/held/file.ini" && echo file-held; held_open "$UK_DIR/free" || echo free')
report 'held_open reads the holders lsof prints, not its exit status, for a directory and for a file' "$(printf '%s\n' "$out" | tr '\n' '|' | grep -qx 'dir-held|file-held|free|' && echo yes || echo no)" "$out"
out=$(upkeep 'has_cmd() { [ "$1" != lsof ] && command -v "$1" >/dev/null 2>&1; }; held_open "$UK_DIR/held/dir" || echo no-lsof; held_open "$UK_DIR/held/dir" || echo no-lsof')
report 'without lsof it answers no, and says once that it could not ask' "$([ "$(printf '%s\n' "$out" | grep -c 'lsof is not on PATH')" = 1 ] && [ "$(printf '%s\n' "$out" | grep -c '^no-lsof$')" = 2 ] && echo yes || echo no)" "$out"

mkdir -p "$UK/tools/old"
out=$(upkeep 'upkeep_options --yes --; prune "$UK_DIR/tools/old" "no pin names it"; upkeep_tally "every tool is pinned" "run it again with --yes"')
report 'prune without --yes lists, and says how to delete' "$(printf '%s' "$out" | grep -qF "would delete $UK/tools/old" && printf '%s' "$out" | grep -qF 'would be freed: run it again with --yes' && [ -d "$UK/tools/old" ] && echo yes || echo no)" "$out"
out=$(upkeep 'upkeep_options --yes -- --yes; prune "$UK_DIR/tools/old" "no pin names it"; prune "$UK_DIR/held/dir" "no pin names it"; upkeep_tally "every tool is pinned"')
report 'with --yes it deletes, keeping and naming what a running process holds open' "$([ ! -e "$UK/tools/old" ] && [ -d "$UK/held/dir" ] && printf '%s' "$out" | grep -qF "kept $UK/held/dir: a running process holds it open" && printf '%s' "$out" | grep -qF '1 path(s) kept because a running process holds them open' && echo yes || echo no)" "$out"

printf 'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.9.1-bin.zip\n' >"$UK/wrapper.properties"
out=$(upkeep 'echo "<$(version_of_wrapper "$UK_DIR/wrapper.properties")> <$(mise_pin java)> <$(mise_pin gradle)>"; named "flutter = \"3.1.0\"" && echo named; named "flutter = \"9.0.0\"" || echo unnamed')
report 'version_of_wrapper, mise_pin and named read the wrapper, this mise.toml and every ../*/mise.toml' "$(printf '%s\n' "$out" | tr '\n' '|' | grep -qx '<9.9.1> <temurin-21> <>|named|unnamed|' && echo yes || echo no)" "$out"

mkdir -p "$UK/installs/flutter/3.0.0" "$UK/installs/flutter/3.1.0" "$UK/installs/flutter/3.2.0" "$UK/installs/flutter/2.9.0" "$UK/installs/flutter/real"
ln -s "$UK/installs/flutter/real" "$UK/installs/flutter/alias"
ln -s "$UK/installs/flutter/gone" "$UK/installs/flutter/dangling"
printf '%s\n' "$UK/installs/flutter/3.2.0" >"$UK/where-flutter"
out=$(upkeep 'upkeep_options --yes --; prune_mise_installs flutter java')
report 'prune_mise_installs lists the installs no pin names, keeping the one in use and each pinned either way' "$(printf '%s' "$out" | grep -qF "would delete $UK/installs/flutter/2.9.0" && printf '%s' "$out" | grep -qF "would delete $UK/installs/flutter/real" && ! printf '%s' "$out" | grep -qE 'flutter/(3\.[012]\.0|alias)' && echo yes || echo no)" "$out"
out=$(upkeep 'upkeep_options --yes -- --yes; prune_mise_installs flutter')
report 'and with --yes deletes them, and the links mise left pointing at nothing' "$([ ! -e "$UK/installs/flutter/2.9.0" ] && [ -d "$UK/installs/flutter/3.0.0" ] && [ -d "$UK/installs/flutter/3.2.0" ] && [ ! -L "$UK/installs/flutter/dangling" ] && echo yes || echo no)" "$out"
out=$(upkeep 'has_cmd() { [ "$1" != mise ] && command -v "$1" >/dev/null 2>&1; }; prune_mise_installs flutter')
report 'and without mise it says so and looks at nothing' "$(printf '%s' "$out" | grep -qF "mise is not on PATH, so its installs are not looked at" && echo yes || echo no)" "$out"

for entry in platforms/android-35 platforms/android-34 build-tools/34.0.0 build-tools/35.0.0 build-tools/36.0.0 ndk/26.0.0 ndk/27.0.1 ndk/28.1.0 system-images/android-35/google_apis/arm64-v8a system-images/android-34/google_apis/arm64-v8a; do mkdir -p "$UK/android/$entry"; done
out=$(upkeep 'upkeep_options --yes -- --yes; prune_android_sdk')
pruned=$(printf '%s\n' "$out" | sed -n "s|^· deleted $UK/android/\([^ ]*\) .*|\1|p" | sort | tr '\n' ' ')
report 'prune_android_sdk deletes what no mise.toml names, as a path or as sdkmanager names it, keeping the newest NDK and build-tools' "$([ "$pruned" = 'build-tools/34.0.0 build-tools/35.0.0 ndk/27.0.1 platforms/android-34 system-images/android-34/google_apis/arm64-v8a ' ] && echo yes || echo no)" "$pruned: $out"
out=$(upkeep 'unset ANDROID_HOME; prune_android_sdk')
report 'and without ANDROID_HOME it says so and looks at nothing' "$(printf '%s' "$out" | grep -qF 'ANDROID_HOME is not set' && echo yes || echo no)" "$out"

mkdir -p "$UK/avd/mountaya-kept.avd" "$UK/avd/mountaya-old.avd" "$UK/avd/other.avd"
: >"$UK/avd/mountaya-kept.ini"
: >"$UK/avd/mountaya-old.ini"
out=$(upkeep 'upkeep_options --yes -- --yes; prune_avds mountaya-')
report 'prune_avds deletes a device of the prefix no mise.toml creates, with its .ini, and nothing else' "$([ ! -e "$UK/avd/mountaya-old.avd" ] && [ ! -e "$UK/avd/mountaya-old.ini" ] && [ -d "$UK/avd/mountaya-kept.avd" ] && [ -e "$UK/avd/mountaya-kept.ini" ] && [ -d "$UK/avd/other.avd" ] && echo yes || echo no)" "$out"

out=$(upkeep 'xcode_pinned 27.2; echo "<$xcode_said>"')
report 'xcode_pinned passes the Xcode mise.toml names on macOS' "$(printf '%s' "$out" | grep -qx '<, Xcode 27.2>' && echo yes || echo no)" "$out"
out=$(upkeep 'xcode_pinned 26.0')
report 'and refuses another, saying how to select it' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'mise.toml names Xcode 26.0, and the selected one is Xcode 27.2.' && printf '%s' "$out" | grep -qF 'sudo xcode-select -s' && echo yes || echo no)" "$out"
printf 'Linux\n' >"$UK/uname"
rm -f "$UK/xcodebuild.log"
out=$(upkeep 'xcode_pinned 26.0; echo "<$xcode_said>"')
report 'off macOS Xcode is not asked for' "$(printf '%s' "$out" | grep -qx '<; no Xcode off macOS>' && [ ! -e "$UK/xcodebuild.log" ] && echo yes || echo no)" "$out"
rm -rf "$UK"

echo
echo "apply.mjs: conventions, settings and the skills a repository holds"
CV="$SCRATCH/conventions/repo"
mkdir -p "$CV/.agents"
git init -q -b main "$CV"
printf '{ "plugins": [], "conventions": ["typescript"], "mcp": [], "permissions": { "deny": [], "allow": [] } }\n' >"$CV/.agents/manifest.json"
printf 'min_version = "%s"\n\n[tasks.ci]\nrun = "true"\n' "$MISE_MIN" >"$CV/mise.toml"
printf '# conventions\n' >"$CV/AGENTS.md"
cv_manifest() { jq "$1" "$CV/.agents/manifest.json" >"$SCRATCH/cv.json" && mv "$SCRATCH/cv.json" "$CV/.agents/manifest.json"; }
cv_render() { node "$ROOT/scripts/apply.mjs" "$CV" 2>&1; }
cv_render >/dev/null
TSC="$CV/.agents/skills/mountaya-typescript-conventions"
SRC="$ROOT/conventions/typescript/mountaya-typescript-conventions/SKILL.md"
report 'a language the manifest names is copied into .agents/skills, frontmatter first' "$([ "$(head -2 "$TSC/SKILL.md" 2>/dev/null)" = "$(head -2 "$SRC")" ] && grep -qF '<!-- Rendered from mountaya/ai, conventions/typescript/mountaya-typescript-conventions/. Edit it there' "$TSC/SKILL.md" && echo yes || echo no)" "$(head -5 "$TSC/SKILL.md" 2>&1)"
report 'every file of the skill comes along, as its source holds it' "$(cmp -s "$ROOT/conventions/typescript/mountaya-google-typescript/reference.md" "$CV/.agents/skills/mountaya-google-typescript/reference.md" && echo yes || echo no)"
report 'and is linked for Claude Code' "$([ "$(readlink "$CV/.claude/skills/mountaya-typescript-conventions")" = '../../.agents/skills/mountaya-typescript-conventions' ] && echo yes || echo no)" "$(ls -la "$CV/.claude/skills" 2>&1)"
report 'AGENTS.md says the copies are rendered, and where to change them' "$(grep -qF '`mountaya-google-typescript`, `mountaya-typescript-conventions` are rendered from mountaya/ai'"'"'s `conventions/`: change them there, never here.' "$CV/AGENTS.md" && echo yes || echo no)" "$(cat "$CV/AGENTS.md")"
report '.agents/README.md lists them as rendered, not as its own' "$(grep -qF -- '- **Rendered skills**' "$CV/.agents/README.md" && grep -qF -- '- **Own skills**, written for this repository: none.' "$CV/.agents/README.md" && echo yes || echo no)" "$(cat "$CV/.agents/README.md")"
printf 'edited by hand\n' >>"$TSC/SKILL.md"
printf 'stray\n' >"$TSC/stray.md"
out=$(node "$ROOT/scripts/apply.mjs" --check "$CV" 2>&1)
report '--check reports a copy edited by hand, and a file its source does not have' "$(printf '%s' "$out" | grep -qF 'drift: repo/.agents/skills/mountaya-typescript-conventions/SKILL.md' && printf '%s' "$out" | grep -qF 'drift: repo/.agents/skills/mountaya-typescript-conventions/stray.md (must not exist)' && echo yes || echo no)" "$out"
cv_render >/dev/null
report 'a render puts the copy back and removes the stray file' "$(! grep -q 'edited by hand' "$TSC/SKILL.md" && [ ! -e "$TSC/stray.md" ] && echo yes || echo no)"
cv_manifest '.conventions = ["swift"]'
cv_render >/dev/null
report 'a language the manifest stops naming leaves, links and all' "$([ ! -e "$TSC" ] && [ ! -e "$CV/.agents/skills/mountaya-google-typescript" ] && [ ! -L "$CV/.claude/skills/mountaya-typescript-conventions" ] && [ -e "$CV/.agents/skills/mountaya-swift-conventions/SKILL.md" ] && echo yes || echo no)" "$(ls "$CV/.agents/skills" "$CV/.claude/skills" 2>&1)"
cv_manifest '.conventions = ["cobol"]'
out=$(cv_render)
report 'a language ai/conventions does not hold is refused' "$(printf '%s' "$out" | grep -qF 'conventions names "cobol", which ai/conventions does not hold' && echo yes || echo no)" "$out"
cv_manifest '.conventions = ["typescript"] | .plugins = ["mountaya-swift"]'
out=$(cv_render)
report 'a retired language plugin is refused, naming the conventions entry that replaced it' "$(printf '%s' "$out" | grep -qF 'manifest plugin "mountaya-swift" was retired: its skills are rendered into the repository now, so name "swift" in "conventions" instead' && echo yes || echo no)" "$out"
cv_manifest '.plugins = ["mountaya-nonesuch"]'
out=$(cv_render)
report 'a plugin ai/plugins does not hold is refused' "$(printf '%s' "$out" | grep -qF 'manifest plugin "mountaya-nonesuch" is not in ai/plugins/' && echo yes || echo no)" "$out"
cv_manifest '.plugins = []'
cv_render >/dev/null

# Settings: the compaction window, and Brain's hooks where they are missing.
SET="$CV/.claude/settings.json"
report 'settings carry the baseline'"'"'s compaction window' "$([ "$(jq -r .autoCompactWindow "$SET")" = "$(jq -r .claude.autoCompactWindow "$ROOT/workspace/baseline.json")" ] && echo yes || echo no)" "$(cat "$SET")"
brain_pre_edit() { jq '[.hooks.PreToolUse[]? | .hooks[] | select(.command | contains("hook pre-edit"))] | length' "$SET"; }
report 'Brain'"'"'s pre-edit hook is added where it is missing' "$([ "$(brain_pre_edit)" = 1 ] && jq -e '.hooks.PreToolUse[] | select(.matcher == "Edit|Write|MultiEdit|NotebookEdit")' "$SET" >/dev/null && echo yes || echo no)" "$(cat "$SET")"
cv_render >/dev/null
report 'and never twice' "$([ "$(brain_pre_edit)" = 1 ] && echo yes || echo no)" "$(cat "$SET")"
jq '.hooks.PreToolUse = [{matcher: "Edit|Write", hooks: [{type: "command", command: "entire brain hook pre-edit --claude-hook"}]}, {matcher: "Bash", hooks: [{type: "command", command: "echo mine"}]}]' "$SET" >"$SCRATCH/cv-settings.json" && mv "$SCRATCH/cv-settings.json" "$SET"
cv_render >/dev/null
report 'one Brain wrote itself is Brain'"'"'s, and left as found beside the repository'"'"'s own' "$([ "$(brain_pre_edit)" = 1 ] && jq -e '.hooks.PreToolUse[0].matcher == "Edit|Write" and .hooks.PreToolUse[1].hooks[0].command == "echo mine"' "$SET" >/dev/null && echo yes || echo no)" "$(cat "$SET")"

# Links the manifest no longer names, and the warnings of a repository's own skills.
mkdir -p "$CV/.agents/skills/widgets" "$CV/.agents/skills/mountaya-gizmos"
ln -s ../../../elsewhere/old-skill "$CV/.agents/skills/old-skill"
printf -- '---\nname: widgets\ndescription: Widgets. Use when testing.\n---\n' >"$CV/.agents/skills/widgets/SKILL.md"
{ printf -- '---\nname: mountaya-gizmos\ndescription: Gizmos. Use when testing.\n---\n'; seq 1 520; } >"$CV/.agents/skills/mountaya-gizmos/SKILL.md"
printf '\nRead the `gizmos` skill first.\n\nThe deploy runs the `gizmos` image.\n' >>"$CV/AGENTS.md"
out=$(cv_render)
report 'a link the manifest no longer names is removed, and a real skill folder is not' "$([ ! -L "$CV/.agents/skills/old-skill" ] && [ -d "$CV/.agents/skills/widgets" ] && echo yes || echo no)" "$(ls -la "$CV/.agents/skills")"
report 'an own skill without the prefix is a warning, not an error' "$(printf '%s' "$out" | grep -qF 'warning: repo/.agents/skills/widgets: a skill this repository writes is named mountaya-<name>' && ! printf '%s' "$out" | grep -q '^error: .*widgets' && echo yes || echo no)" "$out"
report 'so is a SKILL.md over 500 lines' "$(printf '%s' "$out" | grep -qF 'warning: repo/.agents/skills/mountaya-gizmos/SKILL.md is 525 lines' && echo yes || echo no)" "$out"
report 'so is prose naming a renamed skill by its old name' "$(printf '%s' "$out" | grep -qF 'names the skill `gizmos`, which is `mountaya-gizmos` now' && echo yes || echo no)" "$out"
report 'but a one-word name on a line that is not about a skill is an image or a command, not the skill' "$([ "$(printf '%s' "$out" | grep -cF 'names the skill `gizmos`')" = 1 ] && echo yes || echo no)" "$out"
report 'so is a missing REVIEW.md' "$(printf '%s' "$out" | grep -qF 'warning: repo/REVIEW.md is missing' && echo yes || echo no)" "$out"
cv_manifest '. + {skillPrefix: "acme-"}'
mv "$CV/.agents/skills/widgets" "$CV/.agents/skills/acme-widgets"
sed -i.bak 's/^name: widgets$/name: acme-widgets/' "$CV/.agents/skills/acme-widgets/SKILL.md" && rm -f "$CV/.agents/skills/acme-widgets/SKILL.md.bak"
printf '# Review\n' >"$CV/REVIEW.md"
out=$(cv_render)
report 'a repository'"'"'s own skillPrefix is its prefix' "$(! printf '%s' "$out" | grep -q 'acme-widgets: a skill this repository writes' && printf '%s' "$out" | grep -qF 'warning: repo/.agents/skills/mountaya-gizmos: a skill this repository writes is named acme-<name>' && ! printf '%s' "$out" | grep -q 'REVIEW.md is missing' && echo yes || echo no)" "$out"

# What every agent is told, and where.
report 'AGENTS.md keeps the tooling short: no install table, the conventions installed for no one' "$(! grep -qF '| Tool | What it does here |' "$CV/AGENTS.md" && ! grep -qF 'npx skills add' "$CV/AGENTS.md" && ! grep -qF 'graph-first' "$CV/AGENTS.md" && echo yes || echo no)" "$(cat "$CV/AGENTS.md")"
report 'CONTRIBUTING.md holds the tools table' "$(grep -qF '| Tool | What it does here | Install | Without it |' "$CV/CONTRIBUTING.md" && grep -qF '| `entire` (required) |' "$CV/CONTRIBUTING.md" && echo yes || echo no)" "$(cat "$CV/CONTRIBUTING.md")"
report 'and says Codex and Cursor read the skills and Entire'"'"'s hooks from the repository' "$(grep -qF '| Codex | `AGENTS.md`; skills under `.agents/skills/`; Entire'"'"'s hooks in `.codex/hooks.json`' "$CV/CONTRIBUTING.md" && grep -qF '| Cursor | `AGENTS.md`; skills under `.agents/skills/`; Entire'"'"'s hooks in `.cursor/hooks.json`' "$CV/CONTRIBUTING.md" && echo yes || echo no)" "$(cat "$CV/CONTRIBUTING.md")"
block_bytes=$(sed -n '/mountaya-ai:tooling:begin/,/mountaya-ai:tooling:end/p' "$CV/AGENTS.md" | wc -c | tr -d ' ')
report 'the tooling block stays under 5 KB' "$([ "$block_bytes" -lt 5120 ] && echo yes || echo no)" "$block_bytes bytes"
report 'and keeps the marker that tells Brain the agents know of it' "$(grep -qF '<!-- entire-agent:begin -->' "$CV/AGENTS.md" && grep -qF '<!-- entire-agent:end -->' "$CV/AGENTS.md" && echo yes || echo no)"

echo
echo "apply.mjs: a standalone repository keeps nothing of Entire"
SA="$SCRATCH/standalone/helix.go"
mkdir -p "$SA/.claude" "$SA/.entire"
git init -q -b main "$SA"
printf '{"enabled": true}\n' >"$SA/.entire/settings.json"
printf '#!/bin/sh\n# Entire CLI hooks\n' >"$SA/.git/hooks/post-commit"
printf '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"entire hooks claude-code stop"}]}],"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"echo mine"}]},{"matcher":"Edit|Write","hooks":[{"type":"command","command":"entire brain hook pre-edit --claude-hook"}]}]}}\n' >"$SA/.claude/settings.local.json"
node "$ROOT/scripts/apply.mjs" "$SA" >/dev/null 2>&1
LOCAL="$SA/.claude/settings.local.json"
report 'the overlay loses Entire'"'"'s hooks, Brain'"'"'s too, and keeps the others' "$(jq -e '.hooks | has("Stop") | not' "$LOCAL" >/dev/null && jq -e '(.hooks.PreToolUse | length) == 1 and .hooks.PreToolUse[0].hooks[0].command == "echo mine"' "$LOCAL" >/dev/null && echo yes || echo no)" "$(cat "$LOCAL")"
report 'and enables neither Entire'"'"'s plugin nor its marketplace' "$(jq -e '(.enabledPlugins | keys | map(select(endswith("@entire-skills"))) | length) == 0 and ((.extraKnownMarketplaces // {}) | has("entire-skills") | not)' "$LOCAL" >/dev/null && echo yes || echo no)" "$(cat "$LOCAL")"
out=$(node "$ROOT/scripts/apply.mjs" --check "$SA" 2>&1)
report '--check names what of Entire remains, and the uninstall' "$(printf '%s' "$out" | grep -q 'Entire is never used in a standalone repository, and .entire/, its git hooks remain: run `entire disable --uninstall --force`' && echo yes || echo no)" "$out"
rm -rf "$SA/.entire" "$SA/.git/hooks/post-commit"
out=$(node "$ROOT/scripts/apply.mjs" --check "$SA" 2>&1)
report 'without it, nothing about Entire is asked, least of all to enable it' "$(printf '%s' "$out" | grep -qi 'entire' && echo no || echo yes)" "$out"

echo
echo "apply.mjs: a standalone repository names nothing its contributors do not have"
SAW="$SCRATCH/standalone-leak"
SL="$SAW/helix.go"
mkdir -p "$SL/.agents/skills/own" "$SL/docs/api/responses" "$SL/docs/api/schemas" "$SAW/platform/.git" "$SAW/schemas/.git"
git init -q -b main "$SL"
printf -- '---\nname: own\n---\n' >"$SL/.agents/skills/own/SKILL.md"
printf '# Contributing\n' >"$SL/CONTRIBUTING.md"
printf 'package lib\n\n// Bounded as ../platform/backend bounds it.\n' >"$SL/lib.go"
printf '$ref: ../schemas/error.yaml\n' >"$SL/docs/api/responses/400.yaml"
: >"$SL/docs/api/schemas/error.yaml"
printf 'Rendered by apply.mjs.\n' >"$SL/docs/notes.md"
node "$ROOT/scripts/apply.mjs" "$SL" >/dev/null 2>&1
report 'its agent table says Cursor reads the skills too, as Codex does' "$(grep -qF '| Cursor | `AGENTS.md`, `.agents/skills/` |' "$SL/CONTRIBUTING.md" && grep -qF '| Codex | `AGENTS.md`, `.agents/skills/` |' "$SL/CONTRIBUTING.md" && echo yes || echo no)" "$(cat "$SL/CONTRIBUTING.md")"
out=$(node "$ROOT/scripts/apply.mjs" --check "$SL" 2>&1)
report 'a path into a checkout beside it is flagged, in its code as much as its agent setup' "$(printf '%s' "$out" | grep -qF 'lib.go:3 names ../platform/backend, a checkout beside this repository' && echo yes || echo no)" "$out"
report 'and so is a mention of the tooling, wherever it is' "$(printf '%s' "$out" | grep -qF "docs/notes.md:1 refers to Mountaya's own tooling" && echo yes || echo no)" "$out"
report 'a relative path that stays inside it is its own, though a checkout beside it bears the name' "$(printf '%s' "$out" | grep -qF '400.yaml' && echo no || echo yes)" "$out"

echo
echo ".agents/siblings impact and gate: what the work checked out beside a repository reaches"
WS=$(cd "$(mktemp -d)" && pwd -P)
mkdir -p "$WS/bin" "$WS/remotes"
# A mise that logs where it ran and what, and fails ci:quick in a repository holding fail-quick.
cat >"$WS/bin/mise" <<'FAKE'
#!/bin/sh
printf '%s %s\n' "$(basename "$PWD")" "$*" >>"$WS_LOG"
if [ "$1 ${2:-}" = "run ci:quick" ] && [ -e fail-quick ]; then echo "quick failed in $(basename "$PWD")"; exit 1; fi
exit 0
FAKE
chmod +x "$WS/bin/mise"
export WS_LOG="$WS/mise.log"
W() { name=$1; shift; git -C "$WS/$name" -c user.name=test -c user.email=test@example.com "$@"; }
# repo <name> <tasks>: a repository of the workspace with a manifest and the mise tasks named.
repo() {
  git init -q -b main "$WS/$1"
  mkdir -p "$WS/$1/.agents"
  printf '{ "plugins": [], "mcp": [], "permissions": { "deny": [], "allow": [] } }\n' >"$WS/$1/.agents/manifest.json"
  : >"$WS/$1/mise.toml"
  for task in $2; do printf '[tasks."%s"]\nrun = "true"\n\n' "$task" >>"$WS/$1/mise.toml"; done
  W "$1" add -A && W "$1" commit -q -m "$1: first"
}
# lock <reader> <sibling>...: the reader pins each sibling at its HEAD, committed.
lock() {
  reader=$1
  shift
  printf '# The sibling commits CI tests this repository against.\n' >"$WS/$reader/siblings.lock"
  for sibling in "$@"; do printf '%s %s\n' "$sibling" "$(W "$sibling" rev-parse HEAD)" >>"$WS/$reader/siblings.lock"; done
  W "$reader" add siblings.lock && W "$reader" commit -q -m "$reader: pins"
}
repo ai "ci:quick"
repo schemas "ci:quick"
repo sdk-typescript "ci:quick"
repo platform "ci:quick generate:check"
repo atlas ""
lock sdk-typescript schemas ai
lock platform ai schemas sdk-typescript
# platform's own siblings script, as apply.mjs renders it; then it sits in platform's tree, committed.
node "$ROOT/scripts/apply.mjs" "$WS/platform" >/dev/null 2>&1
W platform add -A && W platform commit -q -m "platform: rendered"
# atlas has an upstream branch, so a commit not pushed there is work its siblings have not seen.
git init -q --bare -b main "$WS/remotes/atlas.git"
W atlas remote add origin "$WS/remotes/atlas.git"
W atlas push -q -u origin main 2>/dev/null
ws() { (cd "$WS/platform" && PATH="$WS/bin:$PATH" sh .agents/siblings "$@" 2>&1); }
: >"$WS_LOG"

out=$(ws impact)
report 'impact: with every tree clean and at its pins, nothing is reached' "$(printf '%s' "$out" | grep -q 'nothing is reached' && printf '%s' "$out" | grep -q 'Not checked out beside this one, so not looked at: sdk-kotlin' && echo yes || echo no)" "$out"
out=$(ws gate)
report 'gate: nor checked' "$([ $? -eq 0 ] && printf '%s' "$out" | grep -q 'nothing to check' && [ ! -s "$WS_LOG" ] && echo yes || echo no)" "$out"

printf 'draft\n' >"$WS/schemas/draft.yaml"
out=$(ws impact)
order=$(printf '%s\n' "$out" | awk '/^  / { print $1 }' | tr '\n' ' ')
report 'impact: an uncommitted file reaches every repository that reads it, transitively, in the order the pins give' "$([ "$order" = 'schemas sdk-typescript platform ' ] && printf '%s' "$out" | grep -q 'schemas *1 file uncommitted or untracked' && printf '%s' "$out" | grep -q 'platform *reads schemas; reads sdk-typescript' && echo yes || echo no)" "$out"
report 'impact: a repository that reads nothing reached is left out' "$(printf '%s' "$out" | grep -q '^  atlas' && echo no || echo yes)" "$out"
out=$(ws gate)
rc=$?
report 'gate: each reached one runs its ci:quick, in that order, and generate:check where a sibling it reads is reached' "$([ $rc -eq 0 ] && [ "$(tr '\n' '|' <"$WS_LOG")" = 'schemas run ci:quick|sdk-typescript run ci:quick|platform run ci:quick|platform run generate:check|' ] && printf '%s' "$out" | grep -q 'Every repository the work reaches passes' && echo yes || echo no)" "exit $rc: $out $(cat "$WS_LOG")"

rm "$WS/schemas/draft.yaml"
W schemas commit -q --allow-empty -m 'schemas: second'
: >"$WS_LOG"
out=$(ws impact)
report 'impact: a HEAD other than the commit a reader pins is work that reader has not seen' "$(printf '%s' "$out" | grep -q 'schemas *HEAD is not the commit sdk-typescript pins' && printf '%s' "$out" | grep -q 'HEAD is not the commit platform pins' && echo yes || echo no)" "$out"

touch "$WS/sdk-typescript/fail-quick"
out=$(ws gate)
rc=$?
report 'gate: a failing check fails gate, naming it and the last lines of its log, and the rest still run' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -q '✗ sdk-typescript *mise run ci:quick' && printf '%s' "$out" | grep -q 'quick failed in sdk-typescript' && printf '%s' "$out" | grep -q '1 check of gate failed' && grep -q '^platform run ci:quick' "$WS_LOG" && echo yes || echo no)" "exit $rc: $out"
rm "$WS/sdk-typescript/fail-quick"
lock sdk-typescript schemas ai
lock platform ai schemas sdk-typescript

printf 'note\n' >"$WS/ai/note.md"
: >"$WS_LOG"
out=$(ws impact)
report 'impact: a change to ai reaches every repository ai renders, whether it pins ai or not' "$(printf '%s' "$out" | grep -q 'atlas *rendered from ai' && echo yes || echo no)" "$out"
out=$(ws gate)
report 'gate: each of them runs the render check, and one with no ci:quick says nothing of its gate was checked' "$(grep -qx "schemas exec -- node $WS/ai/scripts/apply.mjs --check ." "$WS_LOG" && grep -qx "atlas exec -- node $WS/ai/scripts/apply.mjs --check ." "$WS_LOG" && printf '%s' "$out" | grep -q 'atlas *declares no ci:quick task' && echo yes || echo no)" "$out $(cat "$WS_LOG")"
rm "$WS/ai/note.md"

W atlas commit -q --allow-empty -m 'atlas: local'
out=$(ws impact)
report 'impact: commits the upstream branch lacks are work too' "$(printf '%s' "$out" | grep -q 'atlas *1 commit its upstream branch lacks' && echo yes || echo no)" "$out"

mkdir -p "$WS/sdk-typescript/.git/mountaya"
sleep 30 &
holder=$!
printf 'pid=%s\n' "$holder" >"$WS/sdk-typescript/.git/mountaya/release.lock"
: >"$WS_LOG"
out=$(ws gate)
rc=$?
report 'gate: stops while a release runs from a repository beside this one' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -q 'A release is running from ../sdk-typescript' && [ ! -s "$WS_LOG" ] && echo yes || echo no)" "exit $rc: $out"
kill "$holder" 2>/dev/null
wait "$holder" 2>/dev/null
out=$(ws gate)
report 'gate: a lock whose release no longer runs is said and passed over' "$(printf '%s' "$out" | grep -q 'names a release that no longer runs' && printf '%s' "$out" | grep -q 'atlas *declares no ci:quick task' && echo yes || echo no)" "$out"
rm -rf "$WS"

echo
echo "scripts/release.sh and scripts/lib/release.sh: a release tags the commit CI passed, and resumes"
RS=$(cd "$(mktemp -d)" && pwd -P)
export RS
mkdir -p "$RS/bin"
REL="$RS/ai"
git init -q --bare -b main "$RS/entire.git"
git init -q --bare -b main "$RS/mirror.git"
# The mirror as mirror.yml keeps it: every tag Entire receives reaches it, unless the mirror is held.
cat >"$RS/entire.git/hooks/post-receive" <<HOOK
#!/bin/sh
[ -e "$RS/mirror-held" ] && exit 0
git push -q "$RS/mirror.git" 'refs/tags/*:refs/tags/*' 'refs/heads/main:refs/heads/main' 2>/dev/null
exit 0
HOOK
chmod +x "$RS/entire.git/hooks/post-receive"
# depot, as $RS says: run_1 is the push of main, its ci.yml as $RS/ci says (finished, or none for no
# run at all) and its mirror.yml as $RS/main-mirror does (finished). Each release tag Entire holds on
# the commit has a run of its own, run_t<n>, whose mirror.yml is running while $RS/mirror-held exists,
# else as $RS/mirror-status says (finished). An older tag's run fails, and `depot ci run` on
# uncommitted work passes: neither is CI's. Newest first, as depot lists them.
cat >"$RS/bin/depot" <<'FAKE'
#!/bin/sh
printf '%s\n' "$*" >>"$RS_DEPOT_LOG"
status=$(cat "$RS_CI" 2>/dev/null || echo finished)
mirror=$(cat "$RS/mirror-status" 2>/dev/null || echo finished)
[ ! -e "$RS/mirror-held" ] || mirror=running
case "$1 $2" in
  "ci status")
    case "$3" in
      run_1) ci=$status mirrored=$(cat "$RS/main-mirror" 2>/dev/null || echo finished) ;;
      run_tc) ci="" mirrored=cancelled ;;
      run_t*) ci="" mirrored=$mirror ;;
      *) ci=finished mirrored=finished ;;
    esac
    printf '{"run_id": "%s", "workflows": [' "$3"
    [ -z "$ci" ] || printf '{"status": "%s", "workflow_path": "ci.yml", "jobs": [{"status": "%s", "attempts": [{"attempt_id": "att_ci"}]}]}, ' "$ci" "$ci"
    printf '{"status": "%s", "workflow_path": "mirror.yml", "jobs": [{"status": "%s", "attempts": [{"attempt_id": "att_mirror"}]}]}]}\n' "$mirrored" "$mirrored"
    exit 0
    ;;
  "ci logs")
    printf 'git push went through\nGitHub answered 403: {"message": "Resource not accessible"}\n'
    exit 0
    ;;
esac
[ "$status" = none ] && { echo '[]'; exit 0; }
sha=""
while [ "$#" -gt 0 ]; do [ "$1" = --sha ] && sha=$2; shift; done
printf '['
n=0
for tag in $(git --git-dir="$RS/entire.git" tag --points-at "$sha" 2>/dev/null); do
  # While $RS/tie exists, a run its concurrency group cancelled, started in the same second, comes first.
  [ ! -e "$RS/tie" ] || printf '{"run_id": "run_tc", "status": "cancelled", "trigger": "push", "ref": "refs/tags/%s", "created_at": "2026-11-04T00:00:%02dZ"}, ' "$tag" "$((40 - n))"
  printf '{"run_id": "run_t%s", "status": "%s", "trigger": "push", "ref": "refs/tags/%s", "created_at": "2026-11-04T00:00:%02dZ"}, ' "$n" "$mirror" "$tag" "$((40 - n))"
  n=$((n + 1))
done
printf '{"run_id": "run_1", "status": "%s", "trigger": "push", "ref": "refs/heads/main", "created_at": "2026-11-04T00:00:10Z"}, {"run_id": "run_api", "status": "finished", "trigger": "api", "ref": "refs/heads/main", "created_at": "2026-11-04T00:00:05Z"}, {"run_id": "run_tag", "status": "failed", "trigger": "push", "ref": "refs/tags/v9.9.9", "created_at": "2026-11-04T00:00:01Z"}]\n' "$status"
FAKE
chmod +x "$RS/bin/depot"
export RS_DEPOT_LOG="$RS/depot.log" RS_CI="$RS/ci"
mkdir -p "$REL"
cp -R "$ROOT/scripts" "$REL/scripts"
cp -R "$ROOT/workspace" "$ROOT/mcp" "$ROOT/plugins" "$ROOT/skills" "$ROOT/providers" "$REL/"
cp "$ROOT/VERSION" "$ROOT/package.json" "$ROOT/gemini-extension.json" "$REL/"
cp -R "$ROOT/.claude-plugin" "$ROOT/.cursor-plugin" "$ROOT/.codex-plugin" "$REL/" 2>/dev/null
[ ! -d "$ROOT/node_modules" ] || ln -s "$ROOT/node_modules" "$REL/node_modules"
git -C "$REL" init -q -b main
printf 'node_modules\n' >"$REL/.gitignore"
R() { git -C "$REL" -c user.name=test -c user.email=test@example.com "$@"; }
R remote add origin "$RS/entire.git"
R add -A && R commit -q -m 'feat: First'
R push -q origin main 2>/dev/null
# The release, as a person runs it: this test may itself run in an agent's shell. Its tag needs a
# tagger, and a CI runner has no git identity of its own, so the fixture's is passed down.
release() { (cd "$REL" && unset CLAUDECODE && export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com && PATH="$RS/bin:$PATH" RELEASE_MIRROR_URL="$RS/mirror.git" RELEASE_POLL_SECONDS=1 RELEASE_WAIT_SECONDS=3 bash scripts/release.sh "$@" </dev/null 2>&1); }
V=$(tr -d '[:space:]' <"$REL/VERSION")

out=$(release "$V" --check)
rc=$?
report 'release --check passes on the pushed commit CI passed, and tags nothing' "$([ $rc -eq 0 ] && printf '%s' "$out" | grep -q 'Every check passed' && [ -z "$(R tag --list)" ] && grep -q -- "--repo et/mountaya/ai --sha $(R rev-parse HEAD)" "$RS_DEPOT_LOG" && echo yes || echo no)" "exit $rc: $out"
out=$(release 9.9.9 --check)
report 'a version VERSION does not hold is refused, with the command that writes it' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -q 'mise run version 9.9.9' && echo yes || echo no)" "$out"
printf 'failed\n' >"$RS_CI"
out=$(release "$V" --check)
report 'a commit CI failed on is refused, naming the attempt to read' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -q 'CI failed on' && printf '%s' "$out" | grep -q 'ci.yml in run run_1' && printf '%s' "$out" | grep -q 'depot ci logs att_ci' && echo yes || echo no)" "$out"
printf 'none\n' >"$RS_CI"
out=$(release "$V" --check)
report 'and a commit CI never ran on' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -q 'CI never ran on' && echo yes || echo no)" "$out"
rm -f "$RS_CI"
printf 'failed\n' >"$RS/main-mirror"
: >"$RS_DEPOT_LOG"
out=$(release "$V" --check)
rc=$?
report 'a commit whose ci.yml passed is released though mirror.yml failed on it: the mirror says nothing of the gate' "$([ $rc -eq 0 ] && grep -qx 'ci status run_1 --output json' "$RS_DEPOT_LOG" && echo yes || echo no)" "exit $rc: $out"
rm -f "$RS/main-mirror"
git -C "$RS/mirror.git" tag "v$V" main
out=$(release "$V" --check)
report 'a tag the mirror holds and Entire does not is refused before anything is pushed' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -q "holds v$V at .*, which \`origin\` does not" && echo yes || echo no)" "$out"
git -C "$RS/mirror.git" tag -d "v$V" >/dev/null
R commit -q --allow-empty -m 'fix: Not pushed'
out=$(release "$V" --check)
report 'a commit Entire'"'"'s main is not at is refused' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -q "is not the one \`origin\`'s main is at" && echo yes || echo no)" "$out"
R push -q origin main 2>/dev/null
out=$(release "$V")
report 'without a terminal or --yes the release asks, and stops before it tags' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -q 'nothing can answer here' && [ -z "$(R tag --list)" ] && echo yes || echo no)" "$out"

touch "$RS/mirror-held"
out=$(release "$V" --yes)
rc=$?
report 'a mirror run that never finishes stops the release after the wait, the tag on Entire' "$([ $rc -eq 1 ] && [ -n "$(git -C "$RS/entire.git" rev-parse -q --verify "refs/tags/v$V")" ] && printf '%s' "$out" | grep -q "mirror.yml has not mirrored v$V after" && echo yes || echo no)" "exit $rc: $out"
report 'the tag is annotated, named ai <version>, noted with the commits since the last release' "$([ "$(R cat-file -t "v$V")" = tag ] && [ "$(R tag -l --format='%(contents:subject)' "v$V")" = "ai $V" ] && R tag -l --format='%(contents:body)' "v$V" | grep -qx -- '- fix: Not pushed' && echo yes || echo no)" "$(R tag -l --format='%(contents)' "v$V")"
rm "$RS/mirror-held"
printf 'failed\n' >"$RS/mirror-status"
: >"$RS_DEPOT_LOG"
out=$(release "$V" --yes)
rc=$?
report 'a mirror run that failed, the mirror lacking the tag, stops the release at once, with the end of its log, never waiting it out' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -q "mirror.yml failed in run run_t0" && printf '%s' "$out" | grep -qF 'GitHub answered 403: {"message": "Resource not accessible"}' && printf '%s' "$out" | grep -qF 'run bash .agents/mirror from this clone' && ! printf '%s' "$out" | grep -qF 'push main' && [ "$(grep -c '^ci status run_t0' "$RS_DEPOT_LOG")" = 1 ] && ! grep -q 'api.github.com' "$RS_DEPOT_LOG" && echo yes || echo no)" "exit $rc: $out"
git -C "$RS/mirror.git" tag "v$V" main
out=$(release "$V" --yes)
rc=$?
report 'and a tag the mirror holds at another object than Entire'"'"'s stops it before it waits, saying so' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -q "holds v$V at .*, which \`origin\` does not" && echo yes || echo no)" "exit $rc: $out"
git -C "$RS/mirror.git" tag -d "v$V" >/dev/null
# The tag pushed to the mirror by hand (.agents/mirror) once the run failed, which stays failed.
git -C "$RS/entire.git" push -q "$RS/mirror.git" "refs/tags/v$V:refs/tags/v$V" 2>/dev/null
out=$(release "$V" --yes)
rc=$?
report 'run again once the tag is on the mirror, the failed run stops it no more: it goes on, warning that the Release was not read and where to check it' "$([ $rc -eq 0 ] && printf '%s' "$out" | grep -qF "mirror.yml failed in run run_t0, and the mirror, $RS/mirror.git, holds v$V at the tag here all the same" && printf '%s' "$out" | grep -qF "$RS/mirror.git/releases/tag/v$V" && echo yes || echo no)" "exit $rc: $out"
rm "$RS/mirror-status"
git -C "$RS/entire.git" push -q "$RS/mirror.git" 'refs/tags/*:refs/tags/*' 2>/dev/null
out=$(release "$V" --yes)
rc=$?
report 'run again, it finds the tag here and on Entire, and waits for the mirror alone' "$([ $rc -eq 0 ] && printf '%s' "$out" | grep -q "is tagged here already" && printf '%s' "$out" | grep -q 'holds v'"$V"' already' && printf '%s' "$out" | grep -q "The mirror holds v$V, and mirror.yml made its GitHub Release (run run_t0)" && echo yes || echo no)" "exit $rc: $out"
report 'and leaves no lock behind' "$([ ! -e "$REL/.git/mountaya/release.lock" ] && echo yes || echo no)"
: >"$RS/tie"
out=$(release "$V" --yes)
rc=$?
report 'a run cancelled in the same second as the one that mirrored the tag, and listed first, stops nothing' "$([ $rc -eq 0 ] && printf '%s' "$out" | grep -q "The mirror holds v$V, and mirror.yml made its GitHub Release (run run_t0)" && echo yes || echo no)" "exit $rc: $out"
mv "$RS/tie" "$RS/tie-was"

# release_secret, sourced alone.
secret() { (cd "$REL" && unset CLAUDECODE && PATH="$RS/bin:$PATH" bash -c '. scripts/lib/common.sh; . scripts/lib/release.sh; '"$1" </dev/null 2>&1); }
# The Keychain: one file an account, under $RS_KEYCHAIN.
cat >"$RS/bin/security" <<'FAKE'
#!/bin/sh
case "$1" in
  find-generic-password)
    account=""
    while [ "$#" -gt 0 ]; do [ "$1" = -a ] && account=$2; shift; done
    [ -f "$RS_KEYCHAIN/$account" ] && { cat "$RS_KEYCHAIN/$account"; exit 0; }
    exit 44
    ;;
  delete-generic-password)
    account=""
    while [ "$#" -gt 0 ]; do [ "$1" = -a ] && account=$2; shift; done
    [ -n "$account" ] && [ -f "$RS_KEYCHAIN/$account" ] || exit 44
    rm -f "${RS_KEYCHAIN:?}/${account:?}"
    exit 0
    ;;
esac
exit 1
FAKE
chmod +x "$RS/bin/security"
export RS_KEYCHAIN="$RS/keychain"
mkdir -p "$RS_KEYCHAIN"
out=$(secret 'MOUNTAYA_TEST=from-env release_secret MOUNTAYA_TEST "a test value"; printf "<%s>" "$MOUNTAYA_TEST"')
report 'release_secret takes a value the environment holds' "$(printf '%s' "$out" | grep -qx '<from-env>' && echo yes || echo no)" "$out"
printf 'b64*1:%s' "$(printf 'line one\nline two' | base64 | tr -d '\n')" >"$RS_KEYCHAIN/MOUNTAYA_TEST"
out=$(secret 'release_secret MOUNTAYA_TEST "a test value"; printf "<%s>" "$MOUNTAYA_TEST"' | sed '/^· /d')
report 'else the one the Keychain holds, decoded' "$(printf '%s' "$out" | tr '\n' '|' | grep -qx '<line one|line two>' && echo yes || echo no)" "$out"
# A value past what one line of security's input holds, an armored key's size, kept in chunks.
long=$(awk 'BEGIN { for (i = 0; i < 9000; i++) printf "%c", 65 + i % 26 }')
encoded=$(printf '%s' "$long" | base64 | tr -d '\n')
printf 'b64*5:%s' "$(printf '%s' "$encoded" | cut -c1-3000)" >"$RS_KEYCHAIN/MOUNTAYA_TEST"
for index in 2 3 4 5; do printf '%s' "$(printf '%s' "$encoded" | cut -c "$(((index - 1) * 3000 + 1))-$((index * 3000))")" >"$RS_KEYCHAIN/MOUNTAYA_TEST.$index"; done
out=$(secret 'release_secret MOUNTAYA_TEST "a test value"; printf "%s" "$MOUNTAYA_TEST"' | sed '/^· /d')
report 'a long value kept in chunks is read back whole' "$([ "$out" = "$long" ] && echo yes || echo no)" "$(printf '%s' "$out" | wc -c) bytes"
out=$(secret 'works() { echo "refused by the registry"; return 1; }; release_secret MOUNTAYA_TEST "a test value" works')
report 'one that does not work is refused, saying how to forget it, chunks included' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -q 'refused by the registry' && printf '%s' "$out" | grep -q 'security delete-generic-password -s mountaya-release -a "$account"' && printf '%s' "$out" | grep -q 'MOUNTAYA_TEST.2' && echo yes || echo no)" "$out"
rm -f "$RS_KEYCHAIN"/*
out=$(secret 'release_secret MOUNTAYA_TEST "a test value"')
report 'and one nowhere, with no terminal to ask, stops the release' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -q 'is in neither the environment, 1Password nor the Keychain, and nothing can ask for it here' && echo yes || echo no)" "$out"
out=$( (cd "$REL" && CLAUDECODE=1 PATH="$RS/bin:$PATH" bash -c '. scripts/lib/common.sh; . scripts/lib/release.sh; release_confirm "ai 9.9.9" 1' </dev/null 2>&1) )
report 'an agent'"'"'s shell is refused, --yes or not' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -q "This shell is an agent's" && echo yes || echo no)" "$out"
out=$( (cd "$REL" && CLAUDECODE=1 PATH="$RS/bin:$PATH" bash -c '. scripts/lib/common.sh; . scripts/lib/release.sh; release_lock' </dev/null 2>&1) )
report 'and takes no lock' "$([ $? -eq 1 ] && [ ! -e "$REL/.git/mountaya/release.lock" ] && echo yes || echo no)" "$out"

# 1Password, asked after the environment and before the Keychain: op reads op://<vault>/<item>/<field>
# from $RS_OP/<vault>/<item>, and fails for any other.
cat >"$RS/bin/op" <<'FAKE'
#!/bin/sh
[ "$1 $2" = "read --no-newline" ] || exit 1
path=${3#op://}
vault=${path%%/*}
rest=${path#*/}
item=${rest%%/*}
[ -f "$RS_OP/$vault/$item" ] || { echo "[ERROR] could not read $3" >&2; exit 1; }
cat "$RS_OP/$vault/$item"
FAKE
chmod +x "$RS/bin/op"
export RS_OP="$RS/1password"
mkdir -p "$RS_OP/Release" "$RS_OP/Other"
printf 'from-1password' >"$RS_OP/Release/MOUNTAYA_TEST"
printf 'from-keychain' >"$RS_KEYCHAIN/MOUNTAYA_TEST"
out=$(secret 'RELEASE_OP_VAULT=Release release_secret MOUNTAYA_TEST "a test value"; printf "<%s>" "$MOUNTAYA_TEST"')
report 'release_secret takes the value 1Password holds before the Keychain'"'"'s, saying where it came from' "$(printf '%s' "$out" | grep -q '<from-1password>' && printf '%s' "$out" | grep -qF 'MOUNTAYA_TEST, a test value: from 1Password (op://Release/MOUNTAYA_TEST/credential).' && echo yes || echo no)" "$out"
out=$(secret 'MOUNTAYA_TEST=from-env RELEASE_OP_VAULT=Release release_secret MOUNTAYA_TEST "a test value"; printf "<%s>" "$MOUNTAYA_TEST"')
report 'and the environment'"'"'s before 1Password'"'"'s' "$(printf '%s' "$out" | grep -q '<from-env>' && printf '%s' "$out" | grep -qF 'from the environment.' && echo yes || echo no)" "$out"
printf 'from-elsewhere' >"$RS_OP/Other/custom"
out=$(secret 'RELEASE_OP_VAULT=Release RELEASE_OP_MOUNTAYA_TEST=op://Other/custom/password release_secret MOUNTAYA_TEST "a test value"; printf "<%s>" "$MOUNTAYA_TEST"')
report 'RELEASE_OP_<NAME> names a reference of its own' "$(printf '%s' "$out" | grep -q '<from-elsewhere>' && echo yes || echo no)" "$out"
out=$(secret 'RELEASE_OP_VAULT=Elsewhere release_secret MOUNTAYA_TEST "a test value"; printf "<%s>" "$MOUNTAYA_TEST"')
report 'one 1Password cannot give is taken from the Keychain, with a warning saying so' "$(printf '%s' "$out" | grep -q '<from-keychain>' && printf '%s' "$out" | grep -qF '1Password did not give MOUNTAYA_TEST from op://Elsewhere/MOUNTAYA_TEST/credential' && printf '%s' "$out" | grep -qF 'from the Keychain (mountaya-release).' && echo yes || echo no)" "$out"
out=$(secret 'works() { echo "refused by the registry"; return 1; }; RELEASE_OP_VAULT=Release release_secret MOUNTAYA_TEST "a test value" works')
report 'a 1Password value that does not work is refused, saying to fix that item' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'from 1Password (op://Release/MOUNTAYA_TEST/credential), does not work' && printf '%s' "$out" | grep -qF 'Put the right value in that 1Password item' && echo yes || echo no)" "$out"
printf 'x' >"$RS_KEYCHAIN/MOUNTAYA_TEST.2"
printf 'x' >"$RS_KEYCHAIN/MOUNTAYA_TEST.3"
printf 'kept' >"$RS_KEYCHAIN/MOUNTAYA_OTHER"
out=$(secret 'release_forget MOUNTAYA_TEST')
report 'release_forget forgets what the Keychain keeps for a name, chunks included, and nothing else' "$([ ! -e "$RS_KEYCHAIN/MOUNTAYA_TEST" ] && [ ! -e "$RS_KEYCHAIN/MOUNTAYA_TEST.2" ] && [ ! -e "$RS_KEYCHAIN/MOUNTAYA_TEST.3" ] && [ -e "$RS_KEYCHAIN/MOUNTAYA_OTHER" ] && printf '%s' "$out" | grep -qF 'The Keychain keeps no MOUNTAYA_TEST now.' && echo yes || echo no)" "$out"
rm -f "${RS_KEYCHAIN:?}"/*

# adb's first call forks its server, which outlives the release: the device helpers hand it none of
# the credentials release_secret exported, and the release keeps them. The stub logs the environment
# each call gets, and lists an emulator that has booted.
cat >"$RS/bin/adb" <<'FAKE'
#!/bin/sh
env >>"$RS/adb-env"
case "$*" in
  devices) printf 'List of devices attached\nemulator-5554\tdevice\n' ;;
  *getprop*) printf '1\r\n' ;;
esac
exit 0
FAKE
chmod +x "$RS/bin/adb"
: >"$RS/adb-env"
out=$(secret 'export MOUNTAYA_TEST_CREDENTIAL=hush; RELEASE_SECRET_NAMES=MOUNTAYA_TEST_CREDENTIAL; release_emulator_refusal; release_refused test; release_start_emulator; printf "<%s>" "$MOUNTAYA_TEST_CREDENTIAL"')
report 'adb, whose first call forks its server, is handed no credential the release took, and the release keeps them' "$([ -s "$RS/adb-env" ] && ! grep -q MOUNTAYA_TEST_CREDENTIAL "$RS/adb-env" && printf '%s' "$out" | grep -qxF '<hush>' && echo yes || echo no)" "$out $(grep -c . "$RS/adb-env") lines of environment"
rm -f "$RS/bin/adb" "$RS/adb-env"

# release_signing_key, on keys made here, in a keyring of their own: one this repository signs with,
# another, and one that expired. Where gpg is missing, nothing here signs, and its cases skip.
if command -v gpg >/dev/null 2>&1; then
  export GNUPGHOME="$RS/gnupg"
  mkdir -p "$GNUPGHOME"
  chmod 700 "$GNUPGHOME"
  gpg --batch --quiet --passphrase '' --quick-gen-key 'Release Test <release@example.com>' ed25519 sign never 2>/dev/null
  gpg --batch --quiet --passphrase '' --quick-gen-key 'Stale Test <stale@example.com>' ed25519 sign never 2>/dev/null
  gpg --batch --quiet --faked-system-time 20000101T000000 --passphrase '' --quick-gen-key 'Old Test <old@example.com>' ed25519 sign 1d 2>/dev/null
  fingerprint_of() { gpg --batch --with-colons --list-secret-keys "$1" | awk -F: '$1 == "fpr" { print $10; exit }'; }
  armored() { gpg --batch --quiet --pinentry-mode loopback --passphrase '' --armor --export-secret-keys "$1"; }
  RIGHT=$(fingerprint_of release@example.com)
  armored release@example.com >"$RS/right.asc"
  armored stale@example.com >"$RS/stale.asc"
  armored old@example.com >"$RS/old.asc"
  # A keyring of its own, empty: release_signing_key must read the key without importing it.
  export GNUPGHOME="$RS/gnupg-empty"
  mkdir -p "$GNUPGHOME"
  chmod 700 "$GNUPGHOME"
  out=$(secret "RELEASE_SIGNING_FINGERPRINT=$RIGHT release_signing_key \"\$(cat '$RS/right.asc')\"")
  report 'release_signing_key passes the key the repository names, saying its fingerprint and expiry' "$([ $? -eq 0 ] && printf '%s' "$out" | grep -qF "The signing key is $RIGHT, expiring never." && echo yes || echo no)" "$out"
  report 'and imports nothing' "$([ -z "$(gpg --batch --list-secret-keys 2>/dev/null)" ] && echo yes || echo no)"
  out=$(secret "RELEASE_SIGNING_FINGERPRINT=$RIGHT release_signing_key \"\$(cat '$RS/stale.asc')\"")
  report 'and refuses another key, naming the one it expects' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF "It is not the key this repository signs with, $RIGHT." && echo yes || echo no)" "$out"
  out=$(secret "release_signing_key \"\$(cat '$RS/old.asc')\"")
  report 'and one that expired, naming the day' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'It expired on 2000-01-02.' && echo yes || echo no)" "$out"
  out=$(secret 'release_signing_key "not a key"')
  report 'and what is no armored key' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'gpg reads no key from it' && echo yes || echo no)" "$out"
  # The night this was written for: the Keychain kept a key from an earlier release, and the release took it.
  printf 'b64*1:%s' "$(base64 <"$RS/stale.asc" | tr -d '\n')" >"$RS_KEYCHAIN/MOUNTAYA_TEST_KEY"
  out=$(secret "RELEASE_SIGNING_FINGERPRINT=$RIGHT release_secret MOUNTAYA_TEST_KEY 'the signing key' release_signing_key multiline")
  report 'a stale key the Keychain keeps is refused before anything is signed, naming where it came from and how to forget it' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'from the Keychain (mountaya-release), does not work' && printf '%s' "$out" | grep -qF "It is not the key this repository signs with, $RIGHT." && printf '%s' "$out" | grep -qF 'release --forget' && echo yes || echo no)" "$out"
  rm -f "${RS_KEYCHAIN:?}"/*
  unset GNUPGHOME
fi

# The half the SDK releases share, sourced alone in a scratch directory: the command line, the
# version scripts' notes check and writes, the siblings at their pins, the licence, and ci:local once
# per commit with the tree still clean after it.
HP="$RS/helpers"
mkdir -p "$HP/bin"
# helper <dir> <shell>: the shell run in <dir> as scripts/release.sh, with the libraries sourced and
# $HP/bin first on PATH, as a person runs it.
helper() { (cd "$1" && unset CLAUDECODE && PATH="$HP/bin:$PATH" bash -c 'set -euo pipefail; . "$1/scripts/lib/common.sh"; . "$1/scripts/lib/release.sh"; '"$2" scripts/release.sh "$REL" </dev/null 2>&1); }
out=$(helper "$HP" 'release_args "devices forget" 1.2.3 --yes --check --credentials --devices --forget; echo "<$release_version $release_opt_yes $release_opt_check $release_opt_credentials $release_opt_devices $release_opt_forget>"')
report 'release_args reads the version and every option the release offers' "$(printf '%s' "$out" | grep -qx '<1.2.3 1 1 1 1 1>' && echo yes || echo no)" "$out"
out=$(helper "$HP" 'release_args "" --check; echo "<$release_version $release_opt_check $release_opt_yes $release_opt_devices>"')
report 'and needs no version: whether the release does is the script'"'"'s to say' "$(printf '%s' "$out" | grep -qx '< 1 0 0>' && echo yes || echo no)" "$out"
out=$(helper "$HP" 'release_args devices --forget')
report 'an option this release does not offer is refused, naming its --help' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF '`--forget` is no option of the release.' && printf '%s' "$out" | grep -qF 'bash scripts/release.sh --help' && echo yes || echo no)" "$out"
out=$( (cd "$HP" && PATH="$HP/bin:$PATH" bash -c '. "$1/scripts/lib/common.sh"; . "$1/scripts/lib/release.sh"; release_args "" --bogus' scripts/release/release.sh "$REL" </dev/null 2>&1) )
report 'and from a script one folder down, its --help is named from there' "$(printf '%s' "$out" | grep -qF 'bash scripts/release/release.sh --help' && echo yes || echo no)" "$out"
out=$(helper "$HP" 'release_args "" --dry-run')
rc=$?
out2=$(helper "$HP" 'release_args "" --skip-gate')
report 'the retired --dry-run and --skip-gate are refused with what took their place' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qF 'is no option of the release any more' && printf '%s' "$out" | grep -qF 'mise run release <X.Y.Z> --check' && printf '%s' "$out2" | grep -qF '`--skip-gate` is no option of the release any more' && echo yes || echo no)" "$out $out2"
out=$(helper "$HP" 'release_args "" 1.0.0 2.0.0')
report 'and two versions are refused, naming both' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'The release takes one version, and was given `1.0.0` and `2.0.0`.' && echo yes || echo no)" "$out"

out=$(helper "$HP" 'release_notes_ready CHANGELOG.md 1.0.0')
report 'release_notes_ready refuses a missing changelog' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'CHANGELOG.md is missing, so the release would say nothing of what it carries.' && echo yes || echo no)" "$out"
printf '# Changelog\n\n## [Unreleased]\n\n## [0.9.0] - 2026-01-01\n\n- Older.\n' >"$HP/CHANGELOG.md"
out=$(helper "$HP" 'release_notes_ready CHANGELOG.md 1.0.0')
report 'and one with nothing under [Unreleased] and no section of the version' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'CHANGELOG.md has no section for 1.0.0 and nothing under `## [Unreleased]`' && echo yes || echo no)" "$out"
out=$(helper "$HP" 'release_notes_ready CHANGELOG.md 0.9.0 && echo ready')
report 'and passes one that dates the version already, as a run before left it' "$(printf '%s' "$out" | grep -qx ready && echo yes || echo no)" "$out"
printf '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- A fix.\n\n## [0.9.0] - 2026-01-01\n' >"$HP/CHANGELOG.md"
out=$(helper "$HP" 'release_notes_ready CHANGELOG.md 1.0.0 && echo "<$(release_unreleased CHANGELOG.md)>"')
report 'and one with notes under [Unreleased], whose first line release_unreleased reads' "$(printf '%s' "$out" | grep -qx '<### Fixed>' && echo yes || echo no)" "$out"

printf 'version = "0.9.0"\n' >"$HP/version.toml"
chmod 755 "$HP/version.toml"
out=$(helper "$HP" 'release_rewrite version.toml sed s/0.9.0/1.0.0/ version.toml; echo "<$release_written>"')
report 'release_rewrite writes a file where its text changes, keeps its mode and lists it' "$(grep -qx 'version = "1.0.0"' "$HP/version.toml" && [ -x "$HP/version.toml" ] && printf '%s' "$out" | grep -qx '< version.toml>' && echo yes || echo no)" "$out"
touch -t 202001010000 "$HP/version.toml"
out=$(helper "$HP" 'release_rewrite version.toml sed s/0.9.0/1.0.0/ version.toml; echo "<$release_written>"')
report 'and run again leaves it as it is, untouched and unlisted' "$(printf '%s' "$out" | grep -qx '<>' && [ -z "$(find "$HP/version.toml" -newermt '2020-01-02' 2>/dev/null)" ] && echo yes || echo no)" "$out"
out=$(helper "$HP" 'release_rewrite version.toml false')
report 'a command that fails leaves the file as it was, and stops the script' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'Rewriting version.toml failed' && grep -qx 'version = "1.0.0"' "$HP/version.toml" && echo yes || echo no)" "$out"

mkdir -p "$HP/.agents"
printf '#!/bin/sh\n[ "$1" = at-pins ] || exit 2\n[ -e "$HP_STATE/moved" ] || exit 0\necho "../schemas is at 1234567, not at its pin abcdef0."\nexit 1\n' >"$HP/.agents/siblings"
out=$(HP_STATE="$HP" helper "$HP" 'release_siblings_at_pins; release_refused "x 1.0.0"; echo passed')
report 'release_siblings_at_pins passes where every sibling is at its pin' "$(printf '%s' "$out" | grep -qx passed && echo yes || echo no)" "$out"
: >"$HP/moved"
out=$(HP_STATE="$HP" helper "$HP" 'release_siblings_at_pins; release_refused "x 1.0.0"')
report 'and refuses one that is not, with what at-pins said' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'not clean at the commit siblings.lock pins' && printf '%s' "$out" | grep -qF '  ../schemas is at 1234567, not at its pin abcdef0.' && echo yes || echo no)" "$out"

mkdir -p "$RS/sdk-typescript" "$HP/packages/a" "$HP/packages/b"
printf 'The licence.\n' >"$RS/sdk-typescript/LICENSE.txt"
cp "$RS/sdk-typescript/LICENSE.txt" "$HP/LICENSE.txt"
cp "$RS/sdk-typescript/LICENSE.txt" "$HP/packages/a/LICENSE"
printf 'Another licence.\n' >"$HP/packages/b/LICENSE"
out=$(helper "$HP" 'release_licence LICENSE.txt packages/a/LICENSE; release_refused "x 1.0.0"; echo passed')
report 'release_licence passes copies that are sdk-typescript'"'"'s bytes' "$(printf '%s' "$out" | grep -qx passed && echo yes || echo no)" "$out"
out=$(helper "$HP" 'release_licence LICENSE.txt packages/a/LICENSE packages/b/LICENSE; release_refused "x 1.0.0"')
report 'and refuses each copy that is not, naming it' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF "packages/b/LICENSE differs from sdk-typescript's LICENSE.txt" && ! printf '%s' "$out" | grep -qF 'packages/a/LICENSE differs' && echo yes || echo no)" "$out"
out=$(helper "$HP" 'release_licence LICENCE.fr.txt; release_refused "x 1.0.0"')
report 'and a text sdk-typescript lacks, with the command that clones it' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF "$RS/sdk-typescript/LICENCE.fr.txt is missing" && printf '%s' "$out" | grep -qF 'entire repo clone /' && echo yes || echo no)" "$out"

# ci:local, in a clone of its own: mise logs each task with CI and whether a credential reached it,
# fails one where $HP/fail-<task> exists, and leaves a file where $HP/dirty exists.
CL="$HP/clone"
git init -q -b main "$CL"
git -C "$CL" -c user.name=test -c user.email=test@example.com commit -q --allow-empty -m 'feat: First'
cat >"$HP/bin/mise" <<'FAKE'
#!/bin/sh
printf 'mise %s CI=%s secret=%s\n' "$*" "${CI:-}" "${HP_SECRET:-}" >>"$HP_STATE/events"
[ ! -e "$HP_STATE/fail-$2" ] || exit 1
[ "$2" != ci:local ] || [ ! -e "$HP_STATE/dirty" ] || : >left-by-ci-local
exit 0
FAKE
chmod +x "$HP/bin/mise"
# Run as from a person's terminal, where the release runs: CI unset, whatever the job running these
# tests sets (Depot CI sets CI=true), so what the release hands each command is what is read.
local_run() { (unset CI; HP_STATE="$HP" HP_SECRET=hidden helper "$CL" 'starter() { echo started >>"$HP_STATE/events"; }; release_head="$(git rev-parse HEAD)"; '"$1"); }
HEAD_CL=$(git -C "$CL" rev-parse HEAD)
: >"$HP/fail-disk:check"
: >"$HP/events"
out=$(local_run 'release_ci_local starter -u HP_SECRET')
report 'release_ci_local stops where the disk check fails, before the devices and ci:local' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'The disk check stopped the release before ci:local' && [ "$(tr '\n' '|' <"$HP/events")" = 'mise run disk:check CI= secret=|' ] && echo yes || echo no)" "$out $(cat "$HP/events")"
rm -f "$HP/fail-disk:check"
: >"$HP/fail-ci:local"
: >"$HP/events"
out=$(local_run 'release_ci_local starter -u HP_SECRET')
report 'and where ci:local fails, recording nothing as passed' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF "mise run ci:local failed on ${HEAD_CL:0:12}" && [ ! -e "$CL/.git/mountaya/release/ci-local-$HEAD_CL" ] && echo yes || echo no)" "$out"
rm -f "$HP/fail-ci:local"
: >"$HP/dirty"
out=$(local_run 'release_ci_local starter -u HP_SECRET')
report 'and where ci:local passed and left the tree changed, naming what changed' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'mise run ci:local passed and left changes in the tree' && printf '%s' "$out" | grep -qF 'left-by-ci-local' && [ ! -e "$CL/.git/mountaya/release/ci-local-$HEAD_CL" ] && echo yes || echo no)" "$out"
rm -f "$HP/dirty" "$CL/left-by-ci-local"
: >"$HP/events"
out=$(local_run 'release_ci_local starter -u HP_SECRET')
report 'on a clean pass it runs disk:check, starts the devices, then ci:local under CI, none handed the credential, and records it' "$([ $? -eq 0 ] && [ "$(tr '\n' '|' <"$HP/events")" = 'mise run disk:check CI= secret=|started|mise run ci:local CI=true secret=|' ] && [ -e "$CL/.git/mountaya/release/ci-local-$HEAD_CL" ] && printf '%s' "$out" | grep -qF "mise run ci:local passed on ${HEAD_CL:0:12}." && echo yes || echo no)" "$out $(cat "$HP/events")"
: >"$HP/events"
out=$(local_run 'release_ci_local starter')
report 'and run again on the same commit runs nothing' "$([ $? -eq 0 ] && [ ! -s "$HP/events" ] && printf '%s' "$out" | grep -qF "mise run ci:local passed here on ${HEAD_CL:0:12} already: not run again." && echo yes || echo no)" "$out"
out=$(local_run 'release_devices starter; echo after')
report 'release_devices starts nothing once ci:local passed on HEAD, and ends the script' "$([ $? -eq 0 ] && [ ! -s "$HP/events" ] && printf '%s' "$out" | grep -qF 'no device is started' && ! printf '%s' "$out" | grep -qx after && echo yes || echo no)" "$out"
out=$(local_run 'release_version=9.9.9; release_devices starter; echo after')
report 'but where the version commit is still to come, it starts the devices for it, whatever HEAD passed' "$([ $? -eq 0 ] && [ "$(cat "$HP/events")" = started ] && ! printf '%s' "$out" | grep -qx after && echo yes || echo no)" "$out"
: >"$HP/events"
git -C "$CL" tag v9.9.9
out=$(local_run 'release_version=9.9.9; release_devices starter; echo after')
git -C "$CL" tag -d v9.9.9 >/dev/null
report 'and where the version is tagged on HEAD'"'"'s line already, it starts nothing' "$([ $? -eq 0 ] && [ ! -s "$HP/events" ] && printf '%s' "$out" | grep -qF 'no device is started' && echo yes || echo no)" "$out"
rm -rf "$CL/.git/mountaya"
out=$(local_run 'release_devices starter; echo after')
report 'and before it passed, starts the devices and nothing else' "$([ $? -eq 0 ] && [ "$(cat "$HP/events")" = started ] && printf '%s' "$out" | grep -qF 'Every device ci:local runs on is running' && ! printf '%s' "$out" | grep -qx after && echo yes || echo no)" "$out"
rm -f "$HP/bin/mise"

# The devices: a repository's own mise.toml names its simulator and its emulator, and fakes of xcrun,
# adb and emulator stand for Xcode and the Android SDK, their state in $RS_DEV.
export RS_DEV="$RS/devices"
mkdir -p "$RS_DEV" "$RS/sdk"
git -C "$RS/sdk" init -q -b main
printf '[vars]\nios_simulator = "iPhone 18 Pro"\nios_runtime = "27.0"\n\n[tasks."android:emulator"]\nrun = "avdmanager create avd --force --name mountaya-test --package system-images"\n' >"$RS/sdk/mise.toml"
cat >"$RS/bin/xcrun" <<'FAKE'
#!/bin/sh
case "$*" in
  "simctl list devices available --json") cat "$RS_DEV/simulators.json" ;;
  "simctl bootstatus "*" -b")
    printf '%s\n' "$3" >>"$RS_DEV/booted.log"
    [ ! -e "$RS_DEV/boot-fails" ] || exit 1
    ;;
  *) exit 1 ;;
esac
FAKE
cat >"$RS/bin/adb" <<'FAKE'
#!/bin/sh
case "$1" in
  devices)
    echo 'List of devices attached'
    cat "$RS_DEV/emulators" 2>/dev/null
    ;;
  -s) if [ -e "$RS_DEV/booted-$2" ]; then printf '1\r\n'; else printf '\r\n'; fi ;;
esac
FAKE
cat >"$RS/bin/emulator" <<'FAKE'
#!/bin/sh
if [ "$1" = -list-avds ]; then cat "$RS_DEV/avds" 2>/dev/null; exit 0; fi
printf '%s\n' "$*" >>"$RS_DEV/started.log"
[ ! -e "$RS_DEV/emulator-dies" ] || exit 1
printf 'emulator-5554\toffline\n' >"$RS_DEV/emulators"
[ -e "$RS_DEV/never-boots" ] || { sleep 1; printf 'emulator-5554\tdevice\n' >"$RS_DEV/emulators"; : >"$RS_DEV/booted-emulator-5554"; }
sleep 4
FAKE
chmod +x "$RS/bin/xcrun" "$RS/bin/adb" "$RS/bin/emulator"
# device <shell>: the shell run in the SDK, with the libraries sourced, and no device left waiting past 3 seconds.
device() { (cd "$RS/sdk" && unset CLAUDECODE && PATH="$RS/bin:$PATH" RELEASE_DEVICE_WAIT=3 bash -c '. "$1/scripts/lib/common.sh"; . "$1/scripts/lib/release.sh"; '"$1" _ "$REL" </dev/null 2>&1); }
# simulators <runtime> <name> <state>: the one iOS simulator xcrun lists, beside a watch that is booted.
simulators() { printf '{"devices": {"com.apple.CoreSimulator.SimRuntime.iOS-%s": [{"name": "%s", "udid": "UDID-1", "state": "%s"}], "com.apple.CoreSimulator.SimRuntime.watchOS-12-0": [{"name": "Watch", "udid": "W-1", "state": "Booted"}]}}\n' "$1" "$2" "$3" >"$RS_DEV/simulators.json"; }
simulators 27-0 'iPhone 18 Pro' Booted
out=$(device release_start_simulator)
report 'the simulator mise.toml names, booted already, is left as it is' "$([ $? -eq 0 ] && [ ! -e "$RS_DEV/booted.log" ] && echo yes || echo no)" "$out"
simulators 27-0 'iPhone 18 Pro' Shutdown
out=$(device release_start_simulator)
report 'one shut down is booted, and waited for' "$([ $? -eq 0 ] && grep -qx UDID-1 "$RS_DEV/booted.log" && printf '%s' "$out" | grep -qF 'The iOS simulator iPhone 18 Pro is running, and stays so after the release.' && echo yes || echo no)" "$out"
: >"$RS_DEV/booted.log"
simulators 27-0 'iPhone 17' Booted
out=$(device 'release_start_simulator any')
report 'with "any", another iOS simulator booted will do' "$([ $? -eq 0 ] && [ ! -s "$RS_DEV/booted.log" ] && echo yes || echo no)" "$out"
out=$(device release_start_simulator)
report 'without it, Xcode not offering the one mise.toml names stops the release, saying what to install' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'The iOS simulator iPhone 18 Pro (iOS 27.0) is not among those Xcode offers here' && echo yes || echo no)" "$out"
simulators 27-0 'iPhone 18 Pro' Shutdown
: >"$RS_DEV/boot-fails"
out=$(device release_start_simulator)
report 'a simulator that does not boot stops the release before anything is tagged' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'The iOS simulator iPhone 18 Pro did not boot; nothing was tagged or published.' && echo yes || echo no)" "$out"
mv "$RS_DEV/boot-fails" "$RS_DEV/boot-failed"
mv "$RS/sdk/mise.toml" "$RS/sdk/mise.named"
: >"$RS/sdk/mise.toml"
out=$(device release_start_simulator)
report 'and where mise.toml names none, the release says so' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'mise.toml names none to start (ios_simulator, ios_runtime)' && echo yes || echo no)" "$out"
mv "$RS/sdk/mise.named" "$RS/sdk/mise.toml"
printf 'emulator-5554\tdevice\n' >"$RS_DEV/emulators"
: >"$RS_DEV/booted-emulator-5554"
out=$(device release_start_emulator)
report 'an emulator booted already is left as it is' "$([ $? -eq 0 ] && [ ! -e "$RS_DEV/started.log" ] && echo yes || echo no)" "$out"
: >"$RS_DEV/emulators"
mv "$RS_DEV/booted-emulator-5554" "$RS_DEV/was-booted"
printf 'mountaya-test\n' >"$RS_DEV/avds"
out=$(device release_start_emulator)
report 'none running: the AVD android:emulator creates is started, and waited for until it has booted' "$([ $? -eq 0 ] && grep -qx -- '-avd mountaya-test -gpu host' "$RS_DEV/started.log" && printf '%s' "$out" | grep -qF 'The Android emulator emulator-5554 is running, and stays so after the release.' && echo yes || echo no)" "$out"
report 'its output kept in the clone'"'"'s git directory' "$([ -e "$RS/sdk/.git/mountaya/release/emulator.log" ] && echo yes || echo no)"
sleep 4
mv "$RS_DEV/started.log" "$RS_DEV/started.first"
mv "$RS_DEV/booted-emulator-5554" "$RS_DEV/was-booted"
printf 'emulator-5554\toffline\n' >"$RS_DEV/emulators"
( sleep 1; printf 'emulator-5554\tdevice\n' >"$RS_DEV/emulators"; : >"$RS_DEV/booted-emulator-5554" ) &
out=$(device release_start_emulator)
wait
report 'one that is starting is waited for, and no second one started beside it' "$([ ! -e "$RS_DEV/started.log" ] && printf '%s' "$out" | grep -qF 'Waiting for the Android emulator that is starting.' && printf '%s' "$out" | grep -qF 'is running, and stays so' && echo yes || echo no)" "$out"
: >"$RS_DEV/emulators"
mv "$RS_DEV/booted-emulator-5554" "$RS_DEV/was-booted"
: >"$RS_DEV/avds"
out=$(device release_start_emulator)
report 'an AVD that does not exist stops the release, saying how to make it' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'The Android emulator mountaya-test does not exist here' && printf '%s' "$out" | grep -qF 'mise run android:emulator' && echo yes || echo no)" "$out"
printf 'mountaya-test\n' >"$RS_DEV/avds"
: >"$RS_DEV/emulator-dies"
out=$(device release_start_emulator)
report 'an emulator that stops as it starts stops the release, naming its log' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'The Android emulator mountaya-test stopped as it started' && printf '%s' "$out" | grep -qF 'emulator.log' && echo yes || echo no)" "$out"
mv "$RS_DEV/emulator-dies" "$RS_DEV/emulator-died"
: >"$RS_DEV/emulators"
: >"$RS_DEV/never-boots"
out=$(device release_start_emulator)
report 'and one that never boots, after RELEASE_DEVICE_WAIT seconds' "$([ $? -eq 1 ] && printf '%s' "$out" | grep -qF 'The Android emulator has not booted in 3 seconds' && echo yes || echo no)" "$out"
# The stand-in emulator still sleeps: let it end before its directory goes.
sleep 4
rm -rf "$RS"

echo
echo "validate.mjs, as another repository's CI runs it: from a checkout of ai that installed nothing"
BARE=$(cd "$(mktemp -d)" && pwd -P)
mkdir -p "$BARE/ai" "$BARE/consumer"
cp -R "$ROOT/scripts" "$ROOT/workspace" "$ROOT/skills" "$ROOT/plugins" "$ROOT/mcp" "$BARE/ai/"
out=$(cd "$BARE/consumer" && node ../ai/scripts/validate.mjs 2>&1)
rc=$?
report 'it stops on the missing parser and names the install that works from where it runs' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -qF 'Run `npm ci --prefix ../ai`' && echo yes || echo no)" "exit $rc: $out"
rm -rf "$BARE"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
