---
name: mountaya-typescript-conventions
description: >-
  The TypeScript conventions every Mountaya repository shares: Google style with one deviation
  (double quotes), Zod-first types, no `any`, named exports only, Vite+ never ESLint, and how
  comments and test names are worded. Use when writing or reviewing any .ts/.tsx file, choosing
  between `interface` and `type`, naming anything, or running the lint gate. SKIP for the rule set
  of the file you are in when a repo-local rule (`.agents/rules/*.md`) covers it, because the
  repository's copy is scoped and wins. SKIP for React render/performance (use
  `vercel-react-best-practices`) and component prop-API shape (use `vercel-composition-patterns`).
metadata:
  version: "1.2.0"
---

# Mountaya TypeScript conventions

These hold in every Mountaya TypeScript repository. Anything scoped to one tree (a
repository's module boundaries, its published-naming rules, its dependency-cruiser
configuration) lives in that repository's own `.agents/rules/*.md`, which is
always-on there and silent everywhere else.

Every tree here adopts the [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html):
JSDoc for doc comments, `interface` for object types. **The one deviation from
Google is double quotes** (below). For the full guide as Mountaya applies it,
read the `mountaya-google-typescript` skill.

## Comments: Google (JSDoc)

- **JSDoc `/** … */`** for documentation comments on declarations (exported functions, classes,
  interfaces, types, public consts). Multi-line: `/**` and `*/` on their own lines; single-line:
  `/** text */`. End sentences with a period.
- **`//`** line comments for implementation details inside function bodies.
- **No `/* … */` block comments** in hand-written code; never `/* */` inside a body.

## Comments and test names: write on the code's own terms

Hand-written comments and test names (`describe`/`it`/`test` strings) must read as if the
tree always looked the way it does now. Never reference a prior tree, a framework being
escaped, backward-compat or migration framing, or plan phase numbers ("Phase 2", "Phase 0
smoke test"). Describe what the code does and why, in the present tense.

**The phrases to grep for are "used to", "was previously", "no longer", "had been", "stopped
being" and "until now".** Each of them narrates a change rather than describing the code, and
each is right on the day it is written and wrong forever after: a reader six months later
cannot tell which sentence still holds, and the comment that explains the most is the one most
likely to be stale. Rewrite the sentence so it argues for the shape the code HAS, usually by
naming the alternative and what it would cost: "a set keyed on the via set re-asks on any
mutation" rather than "the memo used to be keyed on the via set".

Two things this does NOT forbid. "Used to" in its purposive sense is ordinary English and stays:
"a fixture used to populate a store" is describing a purpose, not a past. And a rule stated as
the failure it catches is present tense even when it sounds historical: "a pattern that stopped
matching would shrink the scanned set" is a hypothetical, not a memoir.

The only exception is a forward-looking note **critical for a future capability**: a seam
something later will extend. Phrase it as the seam or the intent itself, never as a phase
label or a back-reference.

Comments follow the same conventions as the code they sit in, ordering included: a list that
is alphabetical in the code is alphabetical in the comment that describes it.

## Readability

- Blank line **before** a `return`/`throw` when it is not the only statement in its block.
- Blank line **after** a control-flow block (`if`/`for`/`while`/`switch`/`try`) when more follows.
- Blank line between logical groups (declarations vs. the work that consumes them).
- No blank line at the literal first/last line of a function body (Google). The formatter preserves
  single blank lines, so these survive the lint gate.

## Types: Zod-first

- **Zod is the single source of truth** for any value validated or parsed at runtime, OR shared
  across layers: tool inputs, decoded SSE/LLM payloads, external API result shapes, value enums
  shared across packages, form schemas, URL search params. Derive the type with `z.infer`, never
  hand-write a parallel type. Validate untrusted input at the boundary (`schema.parse`).
- **`interface`** for hand-written object-literal types.
- **`type`** only for: `z.infer<…>` derived types, unions, intersections, tuples, function-type
  aliases, and type queries (`ReturnType<…>`).
- **Generated output is never hand-edited.** Each repository lists its generated files and the
  script that produces them; a `.gen.ts`, a `gen_*.ts` or a `*.d.ts` under a schema directory is
  one of them.
- **No `any`.** Prefer `unknown`, then narrow or parse. No `@ts-ignore`, `@ts-expect-error` or
  `@ts-nocheck`.
- **A domain value takes its domain type, never `string`.** An id, a slug, an activity, a role and
  a currency each have a declared or generated type; a signature or field that says `string`
  where one of those exists throws away the only check that would have caught a swap.

## Naming (Google)

- `lowerCamelCase` for variables/functions/methods/properties; `UpperCamelCase` for
  types/classes/interfaces/enums; `CONSTANT_CASE` ONLY for genuinely-constant primitive/array
  values (schemas, factories, config objects stay `lowerCamelCase`).
- Treat acronyms as words: `loadHttpUrl`, not `loadHTTPURL`.

## Classes and visibility (Google)

- Use the **`private`/`protected` modifier**, never `#private` fields. Never write `public` (it is
  the default).
- **Constructor parameter properties** where they remove plumbing:
  `constructor(private readonly config: Config) {}`.
- `readonly` on every field never reassigned after construction.

## Modules

- **Named exports only.** No default exports, EXCEPT framework-required config files
  (`vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `codegen.ts`).
- `import type` / `export type` for type-only imports/exports (enforced by `verbatimModuleSyntax`).
- No `namespace`. `const`/`let`, never `var`. `===`/`!==` (literal `null` may use `==`).

## Quotes: DOUBLE (the one deviation from Google)

Keep **double quotes** (the formatter's default). Do NOT set `singleQuote: true`. Google rule 49 is
overridden in every Mountaya tree.

## Prose

Never an em dash in authored prose: comments, docs, commit bodies and UI copy alike. Use a
comma, a colon, parentheses or a full stop.

## Lint: Vite+, and `lint` is not `format`

- Where a repository runs **Vite+** (`vite-plus` in its `package.json`), one tool is the toolchain:
  `vp check` formats (Oxfmt) and lints (Oxlint), `vp test` is Vitest, `vp pack` builds a library,
  `vp build` and `vp dev` are Vite, and `vp run` is the task runner. There is no `vite` command.
  Tests import from `vite-plus/test` and configurations from `vite-plus`. `vite-plus` is pinned
  exactly, and `vite` is the core it names, under an alias: one version moves both.
- Lint and tests run through the repository's own `npm run lint` and `npm test`. **Never ESLint**, and
  never a bare `npx vp check` or `npx vp run` as the gate, because the repository script is the gate
  and it is the only invocation whose scope and config match what CI runs. Formatting the one file
  you just wrote is a repair, not a gate, and may call the workspace's `vp fmt` directly.
- **`vp fmt` and `vp lint --fix` write.** In a gate only `vp check` and `vp fmt --check` report.
- **`lint` reports, `format` repairs.** Keep them separate. A gate that applies every safe fix and
  then exits 0 repairs a formatting or import-order violation inside the runner, throws it away
  with the runner, and leaves the violation on the branch. If a generator or a script needs to
  write formatted output, it runs the repository's `format` script, not a narrower subset of it,
  which drifts from the gate on the next format.
- **A task runner caches a green result.** A `lint` that passes immediately after a failing one may be
  replaying the cache: run it again with the cache off (`GATE_CACHE=off` where the repository's gate
  goes through a guard around `vp run`) before believing it.
- **A rule is excused by name and with a reason**: `// oxlint-disable-next-line <rule> -- why`. A
  directive nothing needs is itself an error.
