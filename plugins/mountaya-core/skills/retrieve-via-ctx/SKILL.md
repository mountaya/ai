---
name: retrieve-via-ctx
description: Use context-mode tools (ctx_execute, ctx_execute_file, ctx_batch_execute, ctx_fetch_and_index) when processing large CLI output, parsing/filtering JSON, summarizing files, or fetching web pages. Keeps raw bytes in the sandbox; only what your code console.logs enters the conversation. Triggers on "analyze logs", "summarize output", "process data", "parse JSON", "filter results", "extract errors", "fetch docs", "count lines", "page snapshot", "recent commits". SKIP when the context-mode plugin is not installed, since none of these tools exist without it.
metadata:
  version: "1.0.0"
---

# Retrieve via Context Mode

Every byte a tool returns enters conversation memory. The context-mode tools let you compute the answer in a sandbox and surface only the derived bytes.

These tools come from the `context-mode` plugin (`github:mksglu/context-mode`). Without it, fall back to Grep, Read with `offset`/`limit`, and WebFetch.

## Decision table

| Need | Tool |
|---|---|
| Run shell commands + auto-index outputs in parallel | `ctx_batch_execute({commands, queries})` (queries return matching sections in the same round trip) |
| Search anything already indexed (your captures + session memory) | `ctx_search({queries: […]})` |
| Run code over data; only `console.log` enters context | `ctx_execute({language, code})` |
| Analyze / summarize / extract from a file | `ctx_execute_file({path, language, code})` |
| Fetch a URL + index its content | `ctx_fetch_and_index(url)` |
| Recall a past session decision | `ctx_search({sort: "timeline"})` |

## When NOT to use

- About to **Edit** a file → Read (Edit needs exact bytes in the conversation).
- Short fixed output (`git status` on a clean tree, `whoami`, `pwd`) → Bash.
- Mutating state (`git`, `mkdir`, `rm`, `mv`) → Bash.
- File writes → Write / Edit (ctx_execute runs in a subprocess; FS changes are discarded).

## Idioms

- "Find TODOs across the repo" → `ctx_batch_execute({commands: [{label: "todos", command: "rg -n TODO --type ts"}], queries: ["TODOs in frontend"]})`.
- "Parse a 500-line JSON API response and pull out failures" → `ctx_execute({language: "javascript", code: "const data = require('./resp.json'); const fails = data.results.filter(r=>!r.ok); console.log(JSON.stringify(fails, null, 2));"})`.
- "Summarize the contents of a large log file" → `ctx_execute_file({path, language: "javascript", code: "…group by status, log counts…"})`.

## Why this matters

- Lint output, codegen diffs, `go test -v` output, large markdown plans: all over 200 lines. Bash `cat` / `head` / `grep` would pull every byte into context.
- The `pre-bash-guard.sh` hook in this plugin already nudges on `cat`/`tail`/large `head`/recursive `grep` and suggests `ctx_execute_file`. Heed it.
