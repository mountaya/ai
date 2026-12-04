---
name: mountaya-sdk-parity
description: >-
  How a Mountaya SDK keeps parity with the contract every SDK shares: the shapes and the behaviour
  in mountaya/schemas (`sdk/model.json`, `sdk/SPEC.md`, `sdk/registry.yaml`, `sdk/fixtures/`), the
  conformance runner or scope sentence each capability owes, the registry's published names for
  this language, the conformance report and its `modelDigest`, `CONTRACT-GAPS.md`, and reading a
  specification by section. Use when adding or changing a capability, a runner, a published name
  or a printed type, when a conformance or coverage check fails, when the contract moved and the
  client must be printed again, or before reading `SPEC.md`. SKIP for language style (use this
  repository's own conventions skill), and for changing the contract itself, which is done in
  mountaya/schemas under its own AGENTS.md.
---

# SDK parity

Every Mountaya SDK implements one agreement, written in `mountaya/schemas`, and proves it against
that agreement's JSON. This skill is the workflow around that proof. The repository's `AGENTS.md`
holds its own commands and layout, and wins where the two differ.

## Where the contract is

The contract is read from the sibling checkout `../schemas`, or from wherever
`MOUNTAYA_SCHEMAS_DIR` points.

| What | Where | What it settles |
| --- | --- | --- |
| Shapes | `openapi/*.yaml`, `graphql/data/*.graphqls`, restated as one document in `sdk/model.json` | types, operations, fields: what the generator prints |
| Behaviour | `sdk/SPEC.md`, `sdk/registry.yaml`, `sdk/fixtures/**.json` | retries, credentials, the error ladder, the geo and map rules: what the runners prove |
| Elements data | `sdk/elements/` | the tables the map and the elements draw by |
| Parity | `sdk/PARITY.md` | derived from every SDK's report, never written by hand |

- **A printed file is never edited by hand**, and `model.json` is never where a change is made. A
  wrong shape is a defect in the description it was printed from.
- **No SDK is the reference.** `sdk-typescript` was first, not authoritative. A question that
  neither this repository's `SPEC.md` nor `sdk/SPEC.md` answers is settled in `schemas` and written
  down there, never read off another language.
- **A question the contract leaves open** becomes a row of `CONTRACT-GAPS.md` in `sdk-swift`,
  which the three native SDKs share, saying what each does until the contract answers. A row the
  contract closes is removed. It is never a guess presented as the contract.

## Reading a specification

Both specifications are hundreds of kilobytes. Never read one whole: list its sections, then read
the one you touch.

```bash
grep -n '^## \|^### ' SPEC.md              # this SDK's: scope, products, naming, layout, divergences
grep -n '^## ' ../schemas/sdk/SPEC.md      # the shared one, numbered: credentials, retries, the error ladder, ...
```

Then read from the heading's line with an offset and a limit. A capability's registry entry names
its fixture, and its fixture names the cases: read those rather than the prose when the question is
what a value must be.

## What each capability owes

`sdk/registry.yaml` names every capability by id. For each one, this repository owes exactly one of:

1. **A conformance runner** that loads the capability's fixture and passes every case. A runner
   knows only the JSON it reads, never another SDK.
2. **A scope sentence**: the capability is deliberately out of scope, said in this repository's
   `SPEC.md` under "Deliberate divergences", and this language's registry column says `scoped`.

And, for an entry the registry marks `api: true`, **its published names**: the registry's column
for this language lists each name as this SDK's own API record prints it, and the public API must
declare exactly those names at exactly that place.

A hot path the contract's `hot-paths.yaml` lists for this SDK owes a test titled
`hot-path budget <id>:` (a JVM name writes it `hotPathBudget<Id>`) that asserts its count against a
budget constant declared beside its subject.

The coverage check fails on a capability with neither a runner nor a scope sentence, and on a
published name the API record lacks. It is the first thing to run when the registry moved.

## When the contract moves

A contract change is finished only when every SDK has printed its client again and written its
report against it. In this repository, in this order:

1. **Print again** from the contract: the generator, then its drift check.
2. **Run the fixtures**: the conformance suite alone first, narrowed to the ids you touched where
   the suite allows it, then the coverage check.
3. **Change the public API deliberately**, if the change adds or renames a published name, then
   print the API baseline again. A baseline that moved without a reason is a regression.
4. **Write the report** into the contract checkout (`sdk/reports/<language>.json`). It carries
   `registryVersion` and `modelDigest`: a report against another registry version, or against
   files that digest differently, counts as no report at all, and `schemas`' own check fails it.
   A plain test run never writes into `schemas`; only the report command does.

The native SDKs name these `mise run generate`, `mise run generate:check`, `mise run conformance`,
`mise run ci:coverage`, `mise run api:update` and `mise run conformance:report`. `sdk-typescript`
runs its fixtures with `npm run conformance`, which also writes its report. The exact list, and any
filter a suite takes, is in `AGENTS.md`.

## Never

- **Never edit a fixture to make a test pass.** A disagreement is a defect in this SDK or in the
  contract, and the second is fixed in `schemas` under a new tag.
- **Never rename or reuse a capability id.** Every report is keyed on it.
- **Never edit `PARITY.md`.** It is derived from the reports; a cell edited by hand makes it wrong,
  not the SDK conformant.
- **Never fix one SDK from another's checkout.** A change that reaches the contract and several
  SDKs is made in each repository from inside it, one after the other, each with its own gate, so
  each repository's history and checks see their own work.
