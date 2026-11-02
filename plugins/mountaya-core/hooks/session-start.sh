#!/usr/bin/env bash
# SessionStart: surface the live model/effort/mode plus a context-budget
# introspection, so silent downgrades or context bloat are visible.
#
# Every value below is DERIVED, never hardcoded. A banner that asserts
# constants silently lies the moment settings change, and a lying banner is
# worse than none.
#
# Sources, in precedence order:
#   mode   .permission_mode from the hook payload (live), else settings.
#   effort $CLAUDE_CODE_EFFORT_LEVEL (wins over everything), else .effortLevel
#          from project then user settings, else the Opus 5 default of `high`.
#   model  .model from project then user settings.
# Caveat: a Zed ACP thread supplies its own model/effort through
# agent_servers.claude-acp and the hook cannot observe them, so those two are
# config-derived rather than live. `mode` is live. Zed is the primary surface
# here, so when its config exists we ALSO derive and print its overrides: a
# banner reporting `xhigh` inside a thread actually running at `max` is a lie.
#
# Matcher source ('startup' | 'resume' | 'clear' | 'compact') tunes how much
# context to inject.
set -eu

INPUT=$(cat 2>/dev/null || echo '{}')
SOURCE=$(echo "$INPUT" | jq -r '.source // "startup"' 2>/dev/null || echo "startup")
BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "no-git")

PROJECT_SETTINGS=".claude/settings.json"
USER_SETTINGS="$HOME/.claude/settings.json"
LOCAL_SETTINGS=".claude/settings.local.json"

# jq_first <filter> <file>...: first non-empty result across the given files.
jq_first() {
  filter="$1"
  shift
  for f in "$@"; do
    [ -f "$f" ] || continue
    val=$(jq -r "$filter // empty" "$f" 2>/dev/null || true)
    if [ -n "$val" ]; then
      printf '%s' "$val"
      return 0
    fi
  done
  return 0
}

MODEL=$(jq_first '.model' "$PROJECT_SETTINGS" "$USER_SETTINGS")
MODEL=${MODEL:-unpinned}

EFFORT="${CLAUDE_CODE_EFFORT_LEVEL:-}"
if [ -z "$EFFORT" ]; then
  EFFORT=$(jq_first '.effortLevel' "$PROJECT_SETTINGS" "$USER_SETTINGS")
fi
EFFORT=${EFFORT:-high}

MODE=$(echo "$INPUT" | jq -r '.permission_mode // empty' 2>/dev/null || true)
if [ -z "$MODE" ]; then
  MODE=$(jq_first '.permissions.defaultMode' "$PROJECT_SETTINGS" "$USER_SETTINGS")
fi
MODE=${MODE:-default}

# Zed ACP overrides. agent_servers.claude-acp.default_config_options wins over
# ~/.claude/settings.json for every Zed thread, and `effort: max` is legal there
# where settings.json rejects it, so the CLI values above are NOT what a Zed
# thread is running. Zed's settings.json is JSONC: strip whole-line `//`
# comments and trailing commas before jq. Any parse failure leaves these empty
# and the banner silently falls back to the CLI-derived values.
ZED_SETTINGS="$HOME/.config/zed/settings.json"
ZED_MODEL=""
ZED_EFFORT=""
ZED_MODE=""
if [ -f "$ZED_SETTINGS" ]; then
  ZED_OPTS=$(
    sed -e 's:^[[:space:]]*//.*$::' "$ZED_SETTINGS" 2>/dev/null |
      perl -0777 -pe 's/,(\s*[}\]])/$1/g' 2>/dev/null |
      jq -c '.agent_servers["claude-acp"].default_config_options // empty' 2>/dev/null || true
  )
  if [ -n "$ZED_OPTS" ]; then
    ZED_MODEL=$(printf '%s' "$ZED_OPTS" | jq -r '.model // empty' 2>/dev/null || true)
    ZED_EFFORT=$(printf '%s' "$ZED_OPTS" | jq -r '.effort // empty' 2>/dev/null || true)
    ZED_MODE=$(printf '%s' "$ZED_OPTS" | jq -r '.mode // empty' 2>/dev/null || true)
  fi
fi

# IDENTITY is the one string every branch below prints, so the banner can never
# report two different things depending on which case matched.
if [ -n "$ZED_MODEL$ZED_EFFORT$ZED_MODE" ]; then
  IDENTITY=$(printf 'zed-acp %s · effort %s · %s-mode (cli fallback %s/%s)' \
    "${ZED_MODEL:-$MODEL}" "${ZED_EFFORT:-$EFFORT}" "${ZED_MODE:-$MODE}" "$MODEL" "$EFFORT")
else
  IDENTITY=$(printf '%s · effort %s · %s-mode' "$MODEL" "$EFFORT" "$MODE")
fi

MCPS=$(jq_first '.enabledMcpjsonServers | join(" · ")' "$LOCAL_SETTINGS")
MCPS=${MCPS:-none}

# A plugin's MCP servers never appear in enabledMcpjsonServers, so name one only
# when its plugin is enabled in a settings file this session actually reads.
# Listing a server the session does not have is the same failure as hardcoding
# a model string.
CTX_MODE=""
for f in "$PROJECT_SETTINGS" "$LOCAL_SETTINGS" "$USER_SETTINGS"; do
  [ -f "$f" ] || continue
  if jq -e '[(.enabledPlugins // {}) | to_entries[] | select(.key | startswith("context-mode@")) | .value] | any' \
    "$f" >/dev/null 2>&1; then
    CTX_MODE=" · context-mode (plugin)"
    break
  fi
done

# Always-on context budget introspection.
#   rules_count / rules_kb: checked-in rule files and their combined size, over
#     the same set, so the two numbers can never describe different things.
#   skills_count: project-local skill SKILL.md files (triggered, not always-on).
#   active_memory_kb: the always-loaded portion of the auto-memory.
#   plans_active: active plan files (not archived).
# Every one defaults to 0: this hook ships in a plugin enabled in repositories
# that have no rules and no local skills, and a blank where a number belongs
# reads as a broken banner rather than as "none".
RULES_COUNT=$(find -L .claude/rules -maxdepth 1 -name '*.md' 2>/dev/null | wc -l | tr -d ' ')
RULES_COUNT=${RULES_COUNT:-0}
RULES_BYTES=$(find -L .claude/rules -maxdepth 1 -name '*.md' -exec cat {} + 2>/dev/null | wc -c | tr -d ' ')
RULES_KB=$(( (${RULES_BYTES:-0} + 1023) / 1024 ))
SKILLS_COUNT=$(find -L .claude/skills -maxdepth 2 -name 'SKILL.md' 2>/dev/null | wc -l | tr -d ' ')
SKILLS_COUNT=${SKILLS_COUNT:-0}

# Entire hosts the repository, records the session and runs the git hooks, so a
# missing or outdated piece of it is worth a line. Local reads only: the CLI's
# version string, the plugin manifests and this repository's own files. The
# minimums are the ones ai's baseline names (`entire.minimum`); its validator
# fails when the two disagree.
ENTIRE_MIN_CLI=0.12.2
ENTIRE_MIN_BRAIN=0.4.0
ENTIRE_MIN_GRAPH=0.6.0

# older <version> <minimum>: true when version is below minimum.
older() {
  awk -v a="$1" -v b="$2" 'BEGIN { split(a, x, "."); split(b, y, "."); for (i = 1; i <= 3; i++) { if ((x[i] + 0) < (y[i] + 0)) exit 0; if ((x[i] + 0) > (y[i] + 0)) exit 1 } exit 1 }'
}

# versioned <name> <version> <minimum>: "name 1.2.3", flagged when below minimum.
versioned() {
  if [ -z "$2" ]; then
    printf '%s missing' "$1"
  elif older "$2" "$3"; then
    printf '%s %s (needs %s)' "$1" "$2" "$3"
  else
    printf '%s %s' "$1" "$2"
  fi
}

if command -v entire >/dev/null 2>&1; then
  CLI_VERSION=$(entire --version 2>/dev/null | sed -nE 's/^Entire CLI v?([0-9][0-9.]*).*/\1/p' | head -n 1 || true)
  PLUGINS="${ENTIRE_PLUGIN_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/entire/plugins}/pkg"
  BRAIN_VERSION=$(sed -nE 's/^tag:[[:space:]]*v?([0-9][0-9.]*).*/\1/p' "$PLUGINS/brain/manifest.yml" 2>/dev/null | head -n 1 || true)
  GRAPH_VERSION=$(sed -nE 's/^tag:[[:space:]]*v?([0-9][0-9.]*).*/\1/p' "$PLUGINS/graph/manifest.yml" 2>/dev/null | head -n 1 || true)
  ENTIRE_LINE="$(versioned entire "$CLI_VERSION" "$ENTIRE_MIN_CLI") · $(versioned brain "$BRAIN_VERSION" "$ENTIRE_MIN_BRAIN") · $(versioned graph "$GRAPH_VERSION" "$ENTIRE_MIN_GRAPH")"
  if [ -f .entire/settings.json ]; then
    if jq -e '.strategy_options.push_sessions == true' .entire/settings.json >/dev/null 2>&1; then
      ENTIRE_LINE="$ENTIRE_LINE · recording, sessions pushed"
    else
      ENTIRE_LINE="$ENTIRE_LINE · recording, sessions kept local"
    fi
  else
    ENTIRE_LINE="$ENTIRE_LINE · not enabled in this repository"
  fi
else
  ENTIRE_LINE="entire not installed: nothing here can be cloned or pushed, and this session is not recorded"
fi

# The git hooks: .githooks/install wires them into .git/hooks, where Entire may have
# chained pre-push as pre-push.pre-entire. The gate itself runs in CI. A clone still
# holding the reference-transaction hook an earlier version installed runs the old
# post-push, so it counts as not installed until install removes it.
if [ -f .githooks/install ]; then
  HOOKS_DIR="$(git rev-parse --git-common-dir 2>/dev/null || echo .git)/hooks"
  if grep -qs 'mountaya-ai git hook' "$HOOKS_DIR/reference-transaction"; then
    ENTIRE_LINE="$ENTIRE_LINE · git hooks out of date (sh .githooks/install)"
  elif grep -qs 'mountaya-ai git hook' "$HOOKS_DIR/pre-push" "$HOOKS_DIR/pre-push.pre-entire" "$HOOKS_DIR/pre-commit"; then
    ENTIRE_LINE="$ENTIRE_LINE · git hooks installed"
  else
    ENTIRE_LINE="$ENTIRE_LINE · git hooks NOT installed (sh .githooks/install)"
  fi
fi

PROJECT_SLUG=$(pwd | tr '/.' '--' | sed 's/^-//')
MEMORY_DIR="$HOME/.claude/projects/-$PROJECT_SLUG/memory"
MEMORY_KB=0
if [ -f "$MEMORY_DIR/MEMORY.md" ]; then
  MEMORY_KB=$(du -k "$MEMORY_DIR/MEMORY.md" 2>/dev/null | awk '{print $1}')
fi
PLANS_ACTIVE=$(ls -1 "$HOME/.claude/plans"/*.md 2>/dev/null | wc -l | tr -d ' ')

case "$SOURCE" in
  startup)
    printf '[mountaya] %s · branch %s\n' \
      "$IDENTITY" "$BRANCH" >&2
    printf '[mountaya] context: rules %s files (~%s KB) · skills %s available · memory %s KB · plans %s\n' \
      "$RULES_COUNT" "$RULES_KB" "$SKILLS_COUNT" "$MEMORY_KB" "$PLANS_ACTIVE" >&2
    printf '[mountaya] mcps: %s%s\n' "$MCPS" "$CTX_MODE" >&2
    printf '[mountaya] %s\n' "$ENTIRE_LINE" >&2
    if [ -n "${CLAUDE_CODE_AUTO_COMPACT_WINDOW:-}" ]; then
      printf '[mountaya] auto-compact window: %s (CLAUDE_CODE_AUTO_COMPACT_WINDOW)\n' \
        "$CLAUDE_CODE_AUTO_COMPACT_WINDOW" >&2
    fi
    # 24 KB is the loader's ceiling, not a style preference: past it the file is
    # TRUNCATED and the entries at the bottom are silently absent for the whole
    # session. That is a correctness bug, so the warning names the consequence
    # rather than the number. Raise it only when the loader's limit moves.
    if [ "${MEMORY_KB:-0}" -gt 24 ]; then
      printf '[mountaya] WARN: MEMORY.md is %s KB, over the ~24 KB load ceiling: it is being TRUNCATED and the last entries are absent from this session. Triage now: shorten index lines, move detail into topic files.\n' "$MEMORY_KB" >&2
    fi
    ;;
  resume|compact)
    printf '[mountaya] resumed on %s · %s\n' \
      "$BRANCH" "$IDENTITY" >&2
    printf '[mountaya] context: rules %s files (~%s KB) · skills %s · memory %s KB · plans %s\n' \
      "$RULES_COUNT" "$RULES_KB" "$SKILLS_COUNT" "$MEMORY_KB" "$PLANS_ACTIVE" >&2
    ;;
  clear)
    printf '[mountaya] cleared: %s\n' "$IDENTITY" >&2
    ;;
esac
