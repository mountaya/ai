---
name: graph-first
description: >-
  Entire Graph first for code structure. Use for ANY structural question ("where is X defined",
  "what calls Y", "how does X reach Y", "what breaks if I change Z") and before editing a symbol,
  so the blast radius is visible while you write. Replaces the grep/read/read chain with one
  `entire graph query`. SKIP when you already know the exact file and line and only need to
  edit it, when the target is generated output or a config or markdown file, and when
  `entire graph` is not installed: fall back to search and reading files.
metadata:
  version: "1.0.0"
---

# Graph First

Entire Graph is a deterministic, local code graph of the checkout: symbols, calls, type uses,
routes, tests and files that change together. It runs offline, needs no index step and no
server, and answers in one command what a search and three reads would. It comes with the
Entire CLI's `graph` plugin; `entire graph agent-guide` prints the reference for the installed
version, and its flags win over anything below.

## Which command

| Question | Command |
|---|---|
| Where is the code for this task? | `entire graph query --profile full "<the task in one sentence>"` |
| What does changing X reach? | `entire graph impact --symbol X` (callers, callees, type consumers, data flow, co-changing files) |
| Who calls X, or what does X call? | `entire graph neighbors --symbol X --relation CALLS --direction in` (or `out`) |
| What is X: its fields and methods? | `entire graph def X` |
| What changed between two refs? | `entire graph diff --base A --head B --json` |
| Did my edit fix or break tests? | `entire graph verify --test "<command>"`, with `--record-baseline` before the edit and `--pre-edit-baseline` after |
| Does it know this language's relations? | `entire graph capabilities --json` |

Graph 0.4 names the locate command `entire graph search --query "..."`; 0.6 and later name it
`query`. When one is not found, use the other and say the plugin needs upgrading.

## Rules of thumb

- **Query before you grep.** The first move on a task that needs finding code is one
  `entire graph query`. Then read the top hit's file around the reported line.
- **Run `impact` before changing a function's or a type's behaviour**, not after: the callers it
  names are the sites a complete change also touches.
- **Treat the answer as evidence, not an oracle.** Read enough of the source to justify the edit,
  and widen the check where aliases, generated code or dynamic dispatch could hide a caller.
- **Verify before stopping.** Run the narrowest test the query's VERIFY line names, or the
  repository's gate.
- **History is Brain's question.** Why a line exists is `entire why <file>:<line>`; what was
  decided before is `entire brain recall`. Graph answers what the code is now.

## When `entire graph` is missing

`entire graph` comes from `entire plugin install graph`, which is the person's to run. Say so
once, then fall back to search and reading files.
