#!/usr/bin/env bash
# Fixture tests for the PreToolUse guards. Each case pipes a hook payload into a
# guard and asserts the JSON it writes on stdout.
#
# The assertions worth keeping in mind:
#   * a denial carries hookSpecificOutput.permissionDecision == "deny";
#   * a nudge carries additionalContext and NO permissionDecision key, because
#     any decision value (including "allow") replaces the user's permission
#     prompt, and a size hint must never do that;
#   * a read-only command produces no output at all.
#
# Usage: bash scripts/test-hooks.sh
# No set -e: a failing case is reported and counted, and the exit status says whether any did.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=lib/common.sh
. "$ROOT/scripts/lib/common.sh"
answer_help "$@"
require_pinned node
require_pinned npm
require_pinned jq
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
cat >"$REPO/mise.toml" <<'TOML'
min_version = "2026.9.15"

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
chmod +x "$SCRATCH/bin/mise"
manifest() { jq "$1" "$REPO/.agents/manifest.json" >"$SCRATCH/manifest.json" && mv "$SCRATCH/manifest.json" "$REPO/.agents/manifest.json"; }
# apply.mjs reports problems here (no Entire, hooks not yet installed): only the files matter.
render() { node "$ROOT/scripts/apply.mjs" "$REPO" >/dev/null 2>&1; }
render
G() { PATH="$SCRATCH/bin:$PATH" git -C "$REPO" -c user.name=test -c user.email=test@example.com "$@"; }
S() { git -C "$SIBLING" -c user.name=test -c user.email=test@example.com "$@"; }
gates() { grep -c '^mise run ci$' "$SCRATCH/mise.log" 2>/dev/null || true; }
printf 'sibling\n' >"$SIBLING/file"
# The sibling is a repository of its own, which the generator renders the step that publishes it.
mkdir -p "$SIBLING/.agents"
printf '{ "plugins": [], "mcp": [], "permissions": { "deny": [], "allow": [] } }\n' >"$SIBLING/.agents/manifest.json"
printf 'min_version = "2026.9.15"\n\n[tools]\noras = "%s"\n\n[tasks.ci]\nrun = "true"\n' "$(jq -r .toolchain.oras "$ROOT/workspace/baseline.json")" >"$SIBLING/mise.toml"
printf '# sibling\n' >"$SIBLING/AGENTS.md"
node "$ROOT/scripts/apply.mjs" "$SIBLING" >/dev/null 2>&1
S add -A && S commit -q -m sibling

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
# As sdk-typescript had it: Entire's hook, then Brain's at pre-push.pre-entire, Entire's older copy
# that nothing runs, and this hook set aside under a date. It stays installed: the pushes below run
# through this chain, so their warnings prove this hook runs at its end.
rm -f "$H"/pre-push*
entire_hook "$H/pre-push"
brain_hook "$H/pre-push.pre-entire"
entire_unchained "$H/pre-push.pre-entire-brain"
printf '#!/bin/sh\n# mountaya-ai git hook: installed by .githooks/install, runs .githooks/pre-push\n' >"$H/pre-push.pre-entire.20261102T140018Z"
out=$( (cd "$REPO" && sh .githooks/install) 2>&1)
report 'Entire'"'"'s hook first, then Brain'"'"'s: it goes where Brain'"'"'s chains, and its stale copy goes' "$(ours_at pre-push.pre-entire.pre-entire-brain && [ ! -e "$H/pre-push.pre-entire.20261102T140018Z" ] && grep -q '# Entire CLI hooks' "$H/pre-push" && grep -q 'entire-brain push hook' "$H/pre-push.pre-entire" && [ -e "$H/pre-push.pre-entire-brain" ] && echo yes || echo no)" "$out"
out=$( (cd "$REPO" && sh .githooks/install) 2>&1)
report 'run again, it changes nothing' "$(ours_at pre-push.pre-entire.pre-entire-brain && [ "$(ls "$H" | grep -c '^pre-push')" = 4 ] && echo yes || echo no)" "$(ls "$H")"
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
report 'ci.yml gives mise a GitHub token CI holds, never the job'"'"'s, which GitHub refuses' "$(grep -A2 'uses: jdx/mise-action@v2' "$WF" | grep -q 'github_token: ${{ secrets.MISE_GITHUB_TOKEN }}' && ! grep -qF 'github.token' "$WF" && echo yes || echo no)" "$(cat "$WF")"
report 'ci.yml carries the generated marker' "$(grep -q 'Generated by mountayaapp/ai' "$WF" && echo yes || echo no)"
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
printf 'min_version = "2026.9.15"\n\n[tasks.lint]\nrun = "true"\n' >"$REPO/mise.toml"
refused '. + {ciJobs: [{name: "lint", run: "mise run lint"}]}' 'manifest ciJobs splits the CI gate into jobs, and mise.toml has no `ci` task' 'ciJobs without a ci task is refused'
cp "$SCRATCH/mise.default.toml" "$REPO/mise.toml"
cp "$SCRATCH/manifest.default.json" "$REPO/.agents/manifest.json"
render
report 'without ciJobs again, ci.yml is byte for byte the one job it was' "$(cmp -s "$WF" "$SCRATCH/ci.default.yml" && echo yes || echo no)" "$(diff "$SCRATCH/ci.default.yml" "$WF")"
manifest '. + {runner: "none"}'
render
report 'runner "none" renders no workflow' "$([ ! -e "$WF" ] && [ ! -e "$REPO/.depot" ] && echo yes || echo no)"
manifest '. + {runner: "a laptop"}'
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'a runner that is not a Depot label is refused' "$(printf '%s' "$out" | grep -q 'manifest runner must be a Depot CI label' && echo yes || echo no)" "$out"
manifest 'del(.runner)'
printf 'min_version = "2026.9.15"\n\n[tasks.ci]\nrun = "true"\n\n[tasks."ci:quick"]\nrun = "test -f ok"\n\n[tasks.lint]\nrun = "true"\n\n[tasks.deploy]\nrun = "true"\n' >"$REPO/mise.toml"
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
out=$(cd "$REPO" && sh .agents/siblings pin 2>&1)
report 'pin refuses a commit no remote branch holds' "$(printf '%s' "$out" | grep -q 'which no remote branch holds' && [ ! -e "$REPO/siblings.lock" ] && echo yes || echo no)" "$out"
S remote add origin "$REMOTES/schemas"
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
out=$(cd "$CI_HOME/repo" && bundles sh .agents/siblings checkout 2>&1)
report 'a pinned commit with no bundle yet names the run to wait for' "$(printf '%s' "$out" | grep -q "The registry holds no bundle of schemas at $(S rev-parse HEAD)" && printf '%s' "$out" | grep -q 'publishes one for every pushed commit' && echo yes || echo no)" "$out"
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
report 'without siblings there is no .agents/siblings, and a leftover lock is reported' "$([ ! -e "$REPO/.agents/siblings" ] && node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1 | grep -q 'siblings.lock exists, and .agents/manifest.json lists no siblings' && echo yes || echo no)"
rm -f "$REPO/siblings.lock"

printf 'min_version = "2026.9.15"\n\n[tasks.ci]\nrun = "true"\n\n[tasks.lint]\nrun = "true"\n' >"$REPO/mise.toml"
render
report 'without a ci:quick task there is no pre-commit' "$([ ! -e "$REPO/.githooks/pre-commit" ] && [ -e "$REPO/.githooks/pre-push" ] && echo yes || echo no)"
manifest '. + {ci: {prePush: ["true"]}}'
out=$(node "$ROOT/scripts/apply.mjs" --check "$REPO" 2>&1)
report 'a manifest that still declares ci is refused' "$(printf '%s' "$out" | grep -q 'manifest ci is gone' && echo yes || echo no)" "$out"
rm -rf "$SCRATCH"

# The checks on scripts and requirements, each proved by a failure seeded on purpose.
echo
echo "apply.mjs: scripts, requirements and what stays private"
SEED=$(mktemp -d)
mkdir -p "$SEED/scripts" "$SEED/.agents"
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]}}\n' >"$SEED/.agents/manifest.json"
printf '# seed\n' >"$SEED/AGENTS.md"
printf 'min_version = "2026.9.15"\n\n[tasks.ci]\nrun = "true"\n' >"$SEED/mise.toml"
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
require_pinned make
command -v curl >/dev/null
make all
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
printf '# seed\n\n## Requirements\n\n- make\n' >"$SEED/README.md"
out=$(seed)
report 'a README without the shared sections fails' "$(printf '%s' "$out" | grep -q 'no "## Setup" section' && printf '%s' "$out" | grep -q 'no "## Commands" section' && echo yes || echo no)" "$out"
report 'a CLI a script checks must be in the Requirements' "$(printf '%s' "$out" | grep -q "Requirements does not name curl" && echo yes || echo no)" "$out"
report 'a CLI the Requirements name passes' "$(printf '%s' "$out" | grep -q 'Requirements does not name make' && echo no || echo yes)" "$out"
report 'a repository with a CI workflow and no Depot pin fails' "$(printf '%s' "$out" | grep -q 'mise.toml pins no depot' && echo yes || echo no)" "$out"
printf 'min_version = "2026.9.15"\n\n[tools]\nnode = "%s"\ndepot = "0.0.1"\n\n[tasks.ci]\nrun = "true"\n' "$(jq -r .toolchain.node "$ROOT/workspace/baseline.json")" >"$SEED/mise.toml"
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
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]}}\n' >"$PUBLIC/schemas/.agents/manifest.json"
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

# A clone's installer refuses to run anywhere else.
NOGIT=$(mktemp -d)
mkdir -p "$NOGIT/.agents"
printf '{"plugins":[],"mcp":[],"permissions":{"deny":[],"allow":[]}}\n' >"$NOGIT/.agents/manifest.json"
printf 'min_version = "2026.9.15"\n\n[tasks.ci]\nrun = "true"\n' >"$NOGIT/mise.toml"
printf '# scratch\n' >"$NOGIT/AGENTS.md"
node "$ROOT/scripts/apply.mjs" "$NOGIT" >/dev/null 2>&1
out=$(cd "$NOGIT" && sh .githooks/install 2>&1)
rc=$?
report 'outside a git work tree install stops and says why' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -q 'Not in a git work tree' && echo yes || echo no)" "exit $rc: $out"
rm -rf "$NOGIT"

echo
echo "apply.mjs: a standalone repository keeps nothing of Entire"
SA="$SCRATCH/standalone/helix.ts"
mkdir -p "$SA/.claude" "$SA/.entire"
git init -q -b main "$SA"
printf '{"enabled": true}\n' >"$SA/.entire/settings.json"
printf '#!/bin/sh\n# Entire CLI hooks\n' >"$SA/.git/hooks/post-commit"
printf '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"entire hooks claude-code stop"}]}],"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"echo mine"}]}]}}\n' >"$SA/.claude/settings.local.json"
node "$ROOT/scripts/apply.mjs" "$SA" >/dev/null 2>&1
LOCAL="$SA/.claude/settings.local.json"
report 'the overlay loses Entire'"'"'s hooks and keeps the others' "$(jq -e '.hooks | has("Stop") | not' "$LOCAL" >/dev/null && jq -e '.hooks.PreToolUse[0].hooks[0].command == "echo mine"' "$LOCAL" >/dev/null && echo yes || echo no)" "$(cat "$LOCAL")"
report 'and enables neither Entire'"'"'s plugin nor its marketplace' "$(jq -e '(.enabledPlugins | keys | map(select(endswith("@entire-skills"))) | length) == 0 and ((.extraKnownMarketplaces // {}) | has("entire-skills") | not)' "$LOCAL" >/dev/null && echo yes || echo no)" "$(cat "$LOCAL")"
out=$(node "$ROOT/scripts/apply.mjs" --check "$SA" 2>&1)
report '--check names what of Entire remains, and the uninstall' "$(printf '%s' "$out" | grep -q 'Entire is never used in a standalone repository, and .entire/, its git hooks remain: run `entire disable --uninstall --force`' && echo yes || echo no)" "$out"
rm -rf "$SA/.entire" "$SA/.git/hooks/post-commit"
out=$(node "$ROOT/scripts/apply.mjs" --check "$SA" 2>&1)
report 'without it, nothing about Entire is asked, least of all to enable it' "$(printf '%s' "$out" | grep -qi 'entire' && echo no || echo yes)" "$out"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
