#!/usr/bin/env bash
# Fixture tests for scripts/setup.mjs, the setup every repository's
# `sh .agents/setup` runs. A scratch workspace holds a repository, ../ai (a link to
# this checkout) and fake `entire`, `claude`, `npx`, `codex`, `vendorctl` and `mise`
# executables that log their arguments, and a `git` that fakes only `clone`.
#
# The assertions worth keeping in mind:
#   * --check changes nothing and exits 1 while a step is missing;
#   * --yes does the steps in order: the git hooks before `entire enable`, so Entire
#     chains them, and apply.mjs once every step ran, so what Entire's commands rewrote
#     (its settings, Brain's guide in AGENTS.md) is rendered back;
#     .env.sample before the toolchain, which runs on mise with its values;
#   * a second --yes run calls nothing that changes anything.
#
# Usage: bash scripts/setup.test.sh
# No set -e: a failing case is reported and counted, and the exit status says whether any did.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=lib/common.sh
. "$ROOT/scripts/lib/common.sh"
answer_help "$@"
require_pinned node
require_pinned jq
PASS=0
FAIL=0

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

command -v jq >/dev/null 2>&1 || { echo "jq is required to run these tests"; exit 2; }

# Physical, so a path the setup prints (from its resolved cwd) equals the one tested.
SCRATCH=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$SCRATCH"' EXIT
WORK="$SCRATCH/work"
BIN="$SCRATCH/bin"
LOG="$SCRATCH/calls.log"
REPO="$WORK/sample"
mkdir -p "$WORK" "$BIN" "$SCRATCH/plugins/pkg/brain" "$SCRATCH/plugins/pkg/graph" "$SCRATCH/brains"
: >"$LOG"
REAL_GIT=$(command -v git)
ln -s "$ROOT" "$WORK/ai"
printf 'tag: v%s\n' "$(jq -r '.entire.minimum.brain' "$ROOT/workspace/baseline.json")" >"$SCRATCH/plugins/pkg/brain/manifest.yml"
printf 'tag: v%s\n' "$(jq -r '.entire.minimum.graph' "$ROOT/workspace/baseline.json")" >"$SCRATCH/plugins/pkg/graph/manifest.yml"

# --- Fakes -------------------------------------------------------------------------

cat >"$BIN/entire" <<FAKE
#!/bin/sh
printf 'entire %s\n' "\$*" >>"$LOG"
case "\$1 \${2:-}" in
  "--version "*) echo "Entire CLI $(jq -r '.entire.minimum.cli' "$ROOT/workspace/baseline.json")" ;;
  "auth status") echo "Logged in as test" ;;
  "repo clone") mkdir -p "\$4" ;;
  "enable "*)
    hooks="\$(git rev-parse --git-common-dir)/hooks"
    if grep -qs 'mountaya-ai git hook' "\$hooks/pre-push"; then echo "enable saw the git hooks" >>"$LOG"; fi
    printf '#!/bin/sh\n# Entire CLI hooks\n' >"\$hooks/post-commit"
    mkdir -p .entire
    [ -f .entire/settings.json ] || echo '{"enabled":true}' >.entire/settings.json
    jq '.hooks = {"SessionStart":[{"hooks":[{"type":"command","command":"entire hooks claude-code session-start"}]}]}' .claude/settings.json >.claude/settings.tmp && mv .claude/settings.tmp .claude/settings.json
    ;;
  "agent add") mkdir -p ".\$3"; echo "{\"hooks\":\"entire hooks \$3\"}" >".\$3/hooks.json" ;;
  "disable --uninstall") rm -rf .entire "\$(git rev-parse --git-common-dir)/hooks/post-commit" ;;
  "brain path") echo "$SCRATCH/brains/\$(basename "\$3")" ;;
  "brain setup")
    mkdir -p "$SCRATCH/brains/\$(basename "\$(eval echo \\\${\$#})")"
    # As the real one does: its own agent guide, written into AGENTS.md.
    printf '\n<!-- entire-agent:begin -->\nRead .entire/agent-guide.md first.\n<!-- entire-agent:end -->\n' >>AGENTS.md
    ;;
  "brain workspace")
    case "\$3" in
      list) cat "$SCRATCH/workspaces" 2>/dev/null || echo '[]' ;;
      create) echo '"mountaya"' >"$SCRATCH/workspaces" ;;
      add)
        echo "\$5" >>"$SCRATCH/workspaces"
        # As the real one does: the member, in the workspace's own manifest.
        mkdir -p "$SCRATCH/plugins/data/brain/workspaces/mountaya"
        printf '{"repos":[{"repo_key":"et/mountaya/sample","local_path_hint":"%s"}]}\n' "\$5" >"$SCRATCH/plugins/data/brain/workspaces/mountaya/workspace.json"
        ;;
    esac
    ;;
esac
exit 0
FAKE

cat >"$BIN/claude" <<FAKE
#!/bin/sh
printf 'claude %s\n' "\$*" >>"$LOG"
case "\$3" in
  list) cat "$SCRATCH/marketplaces" 2>/dev/null ;;
  add) echo "  ❯ mountaya" >>"$SCRATCH/marketplaces" ;;
esac
exit 0
FAKE

cat >"$BIN/git" <<FAKE
#!/bin/sh
if [ "\$1" = clone ]; then printf 'git %s\n' "\$*" >>"$LOG"; mkdir -p "\$3"; exit 0; fi
exec "$REAL_GIT" "\$@"
FAKE

cat >"$BIN/mise" <<FAKE
#!/bin/sh
printf 'mise %s\n' "\$*" >>"$LOG"
if [ "\$1" = --cd ]; then cd "\$2" || exit 1; shift 2; fi
[ "\$1" = exec ] || exit 0
shift
[ "\$1" = -- ] && shift
exec "\$@"
FAKE

for tool in npx codex; do
  printf '#!/bin/sh\nprintf "%s %%s\\n" "$*" >>"%s"\nexit 0\n' "$tool" "$LOG" >"$BIN/$tool"
done
printf '#!/bin/sh\n[ "$1 $2" = "config get" ] && echo secret\nexit 0\n' >"$BIN/vendorctl"
chmod +x "$BIN"/*

# --- The repository ------------------------------------------------------------------

"$REAL_GIT" init -q -b main "$REPO"
"$REAL_GIT" -C "$REPO" remote add origin entire://forge.example/et/mountaya/sample
mkdir -p "$REPO/.agents"
cat >"$REPO/.agents/manifest.json" <<'JSON'
{
  "plugins": [],
  "mcp": [],
  "permissions": { "deny": [], "allow": [] },
  "siblings": ["schemas", "helix.go"],
  "setup": ["echo \"toolchain $FOO_KEY\" >>toolchain.log"],
  "installEnvFile": ".env.sample",
  "installEnv": ["FOO_KEY", "BAR_KEY"],
  "setupChecks": [{ "title": "A vendor profile", "check": "vendorctl config get key", "missing": "no key configured", "fix": "vendorctl init" }]
}
JSON
printf '# sample\n' >"$REPO/AGENTS.md"
printf '# sample\n\n## Requirements\n\n## Setup\n\n## Commands\n' >"$REPO/README.md"
# A repository with a CI workflow pins the baseline's Depot CLI, and one fetching a sibling on Entire its
# oras, both of which apply.mjs --check holds it to.
DEPOT=$(jq -r .toolchain.depot "$ROOT/workspace/baseline.json")
ORAS=$(jq -r .toolchain.oras "$ROOT/workspace/baseline.json")
printf 'min_version = "%s"\n\n[tools]\ndepot = "%s"\njq = "%s"\noras = "%s"\n\n[tasks.ci]\nrun = "true"\n\n[tasks.lint]\nrun = "true"\n\n[tasks.deploy]\nrun = "true"\n' "$(jq -r .toolchain.mise "$ROOT/workspace/baseline.json")" "$DEPOT" "$(jq -r .toolchain.jq "$ROOT/workspace/baseline.json")" "$ORAS" >"$REPO/mise.toml"
printf 'toolchain.log\n.env.*\n' >"$REPO/.git/info/exclude"
node "$ROOT/scripts/apply.mjs" "$REPO" >/dev/null 2>&1

export PATH="$BIN:$PATH" ENTIRE_PLUGIN_DIR="$SCRATCH/plugins" HOME="$SCRATCH"
setup() { (cd "$REPO" && node "$ROOT/scripts/setup.mjs" . "$@") >"$SCRATCH/out" 2>&1; }
changes() { grep -E 'repo clone|git clone|enable|agent add|marketplace add|^npx|brain setup|workspace (create|add)|^mise install|config get' "$LOG" | grep -v 'config get'; }

echo "setup.mjs"
report 'apply.mjs renders .agents/setup' "$([ -f "$REPO/.agents/setup" ] && sh -n "$REPO/.agents/setup" && echo yes || echo no)"

setup --check
rc=$?
report '--check exits 1 while steps are missing' "$([ $rc -eq 1 ] && echo yes || echo no)" "exit $rc"
report '--check lists the missing siblings' "$(grep -q 'missing schemas, helix.go' "$SCRATCH/out" && echo yes || echo no)" "$(cat "$SCRATCH/out")"
report '--check changes nothing' "$([ -z "$(changes)" ] && [ ! -e "$REPO/.env.sample" ] && [ ! -e "$REPO/toolchain.log" ] && echo yes || echo no)" "$(changes)"

# One install value filled in by hand, one left for the setup to add.
printf 'FOO_KEY=bar\n' >"$REPO/.env.sample"

setup --yes
rc=$?
report '--yes sets everything up' "$([ $rc -eq 0 ] && echo yes || echo no)" "exit $rc: $(grep -E '✗|!' "$SCRATCH/out")"
report 'a sibling on Entire is cloned with entire repo clone' "$(grep -q 'entire repo clone /et/mountaya/schemas' "$LOG" && [ -d "$WORK/schemas" ] && echo yes || echo no)" "$(cat "$LOG")"
report 'a sibling on GitHub is cloned with git' "$(grep -q 'git clone https://github.com/mountaya/helix.go.git' "$LOG" && echo yes || echo no)"
report 'the git hooks are in before Entire is turned on' "$(grep -q 'enable saw the git hooks' "$LOG" && echo yes || echo no)"
report 'Entire is turned on for every agent' "$(grep -q 'agent add codex' "$LOG" && grep -q 'agent add cursor' "$LOG" && echo yes || echo no)"
report 'apply.mjs renders the settings back after Entire' "$(jq -e '.commit_linking == "always"' "$REPO/.entire/settings.json" >/dev/null 2>&1 && echo yes || echo no)" "$(cat "$REPO/.entire/settings.json" 2>/dev/null)"
report 'Claude Code gets the marketplace' "$(grep -q "claude plugin marketplace add $WORK/ai" "$LOG" && echo yes || echo no)"
report 'Codex gets Entire'"'"'s skills for the user, and nothing of the repository'"'"'s, which it reads in .agents/skills' "$(grep -q '^npx -y skills add https://github.com/entireio/skills -g -y -a codex' "$LOG" && ! grep -q '^npx -y skills add [^h]' "$LOG" && echo yes || echo no)" "$(grep '^npx' "$LOG")"
report 'and loses the conventions an earlier version installed for the user under their old names' "$(grep -q '^npx -y skills remove -g -y -a codex typescript-conventions .*graph-first retrieve-via-ctx' "$LOG" && echo yes || echo no)" "$(grep '^npx' "$LOG")"
report 'Brain is set up without the token-spending backfill' "$(grep -q 'brain setup --no-backfill --no-daemon' "$LOG" && echo yes || echo no)"
report 'apply.mjs renders AGENTS.md back once every step ran, after Brain wrote its guide into it' "$(! grep -q 'Read .entire/agent-guide.md first' "$REPO/AGENTS.md" && grep -q 'The agent setup matches .agents/manifest.json' "$SCRATCH/out" && echo yes || echo no)" "$(cat "$REPO/AGENTS.md"; grep -A3 'agent setup' "$SCRATCH/out")"
report 'and its own memory section stands in the marker Brain reads, once' "$([ "$(grep -c '<!-- entire-agent:begin -->' "$REPO/AGENTS.md")" = 1 ] && grep -A1 '<!-- entire-agent:begin -->' "$REPO/AGENTS.md" | grep -q '### Memory of past work' && echo yes || echo no)" "$(grep -n 'entire-agent' "$REPO/AGENTS.md")"
report 'the repository joins the mountaya workspace' "$(grep -q "brain workspace add mountaya $REPO" "$LOG" && echo yes || echo no)"
report 'mise installs the pinned toolchain first' "$(grep -q '^mise install' "$LOG" && echo yes || echo no)" "$(grep '^mise' "$LOG")"
report 'the toolchain runs on mise, with the values .env.sample holds' "$(grep -q '^mise exec -- sh -c' "$LOG" && [ "$(cat "$REPO/toolchain.log" 2>/dev/null)" = 'toolchain bar' ] && echo yes || echo no)" "$(cat "$REPO/toolchain.log" 2>/dev/null)"
report 'a manifest setup check runs on the pinned toolchain' "$(grep -q '^mise exec -- sh -c vendorctl config get key' "$LOG" && echo yes || echo no)" "$(grep '^mise exec' "$LOG")"
report '.env.sample gains the names left to fill in' "$(grep -qx 'FOO_KEY=bar' "$REPO/.env.sample" && grep -qx 'BAR_KEY=' "$REPO/.env.sample" 2>/dev/null && echo yes || echo no)" "$(cat "$REPO/.env.sample" 2>/dev/null)"

before=$(changes | wc -l | tr -d ' ')
setup --yes
rc=$?
after=$(changes | wc -l | tr -d ' ')
report 'a second --yes run changes nothing' "$([ $rc -eq 0 ] && [ "$before" = "$after" ] && [ "$(wc -l <"$REPO/toolchain.log" | tr -d ' ')" = 1 ] && echo yes || echo no)" "exit $rc, $before then $after calls"
setup --check
report 'and --check then passes' "$([ $? -eq 0 ] && echo yes || echo no)" "$(grep -E '✗' "$SCRATCH/out")"

# A clone with no origin on Entire has nowhere to push its sessions: --check says how to make one.
"$REAL_GIT" -C "$REPO" remote set-url origin git@example.com:acme/sample.git
setup --check
rc=$?
report 'a clone whose origin is not on Entire is told to create its repository there' "$([ $rc -eq 1 ] && grep -q "origin is git@example.com:acme/sample.git: create the repository with \`entire repo create sample --project mountaya\`" "$SCRATCH/out" && echo yes || echo no)" "exit $rc: $(grep 'origin' "$SCRATCH/out")"
"$REAL_GIT" -C "$REPO" remote set-url origin entire://forge.example/et/mountaya/sample

# Outside a git work tree the stub stops before anything, naming the clone command.
NOGIT="$SCRATCH/nogit"
mkdir -p "$NOGIT/.agents"
cp "$REPO/.agents/setup" "$NOGIT/.agents/setup"
out=$(cd "$NOGIT" && sh .agents/setup --check 2>&1)
rc=$?
report 'outside a git work tree the stub stops and names the clone' "$([ $rc -eq 1 ] && printf '%s' "$out" | grep -q 'entire repo clone /et/mountaya/sample' && echo yes || echo no)" "exit $rc: $out"

# Inside one, it hands over to setup.mjs on ai's pinned Node.
out=$(cd "$REPO" && sh .agents/setup --check 2>&1)
report 'the stub runs the setup from ../ai, on the Node its mise.toml pins' "$(grep -q '^mise --cd .* exec -- node .*/scripts/setup.mjs' "$LOG" && printf '%s' "$out" | grep -q 'sample: checking' && echo yes || echo no)" "$out"

echo
echo "setup.mjs: a standalone repository, which lives on GitHub"
SA="$WORK/helix.go"
"$REAL_GIT" init -q -b main "$SA"
mkdir -p "$SA/.entire"
printf '{"enabled":true}\n' >"$SA/.entire/settings.json"
printf '#!/bin/sh\n# Entire CLI hooks\n' >"$SA/.git/hooks/post-commit"
: >"$LOG"
(cd "$SA" && node "$ROOT/scripts/setup.mjs" . --check) >"$SCRATCH/out" 2>&1
report 'it is told what of Entire remains, and asked to install none of it' "$(grep -q 'Entire is not installed here: .entire/, its git hooks remain' "$SCRATCH/out" && ! grep -qE 'Entire CLI|Logged in to Entire|Entire Brain|records every agent' "$SCRATCH/out" && echo yes || echo no)" "$(cat "$SCRATCH/out")"
(cd "$SA" && node "$ROOT/scripts/setup.mjs" . --yes) >"$SCRATCH/out" 2>&1
report '--yes uninstalls Entire there, and never enables it' "$(grep -q 'entire disable --uninstall --force' "$LOG" && ! grep -qE 'entire (enable|agent add|brain|login)' "$LOG" && [ ! -e "$SA/.entire" ] && echo yes || echo no)" "$(cat "$LOG"; cat "$SCRATCH/out")"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
