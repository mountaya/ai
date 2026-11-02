---
name: dart-conventions
description: >-
  The Dart conventions every Mountaya Dart repository shares: Effective Dart as Mountaya applies
  it, sound null safety with no `!`, the comment vocabulary, no logging, generated types over raw
  `String`, and never compiling with the verb that leaves a build artifact. Use when writing or
  reviewing any .dart file, choosing between a class and a record, naming anything, reaching for a
  logger, or running the analyze gate. SKIP for anything that imports `package:flutter` (use
  `flutter-conventions`). SKIP for the layer rules of the file you are in: package boundaries, the
  conformance obligation and the release train live in the repository's own `AGENTS.md` and
  `SPEC.md`, which are always-on there and win where they overlap.
metadata:
  version: "1.0.0"
---

# Mountaya Dart conventions

These hold in every Mountaya Dart repository. Anything scoped to one tree — the
package graph, the boundary rules, the conformance obligation, which module owns
which layer — lives in that repository's own `AGENTS.md` and `SPEC.md`, which are
always-on there and silent everywhere else.

Every tree here adopts [Effective Dart](https://dart.dev/effective-dart). What
follows is where Mountaya is stricter than it, and why.

## Null safety is sound, so never reach for `!`

No `!` in shipped source, tests included. A bang is an assertion with no message:
it fails at the point of use rather than at the point the invariant was broken,
and the stack trace names the reader rather than the writer.

Narrow instead. A local `final` after a null check promotes; a `?.` chain ending
in `??` states the fallback where a reader can see it; a sealed class makes the
absent case a branch the compiler demands.

`late` is the same rule in slower motion. `late final` set exactly once in a
constructor body is fine; `late` on a mutable field is a null check deferred to
runtime with no message either.

## Comments describe declarations, not history

- **`///` doc comments** on every public declaration. Start with the declaration's
  name, third person present tense, end with a period.
- **`//` line comments** inside bodies only.
- Comments follow the same conventions as the code they describe, ordering
  included: a list alphabetical in the code is alphabetical in the comment.
- **No migration framing.** Never "was previously", "used to be", "no longer",
  "legacy", or a plan phase number. A comment that narrates a change is a comment
  that is wrong the moment the next change lands, and a reader cannot tell which
  sentence is still true.
- Never an em dash in authored prose.

Write the reason the code is the way it is, in the present tense, as if the tree
always looked like this.

## Logging: there is none

No `package:logging`, no `print`, no `debugPrint` in a library. The absence is
deliberate; do not introduce one.

When tempted to add observability (a fail-open cache miss, a dropped frame, retry
exhaustion), return the error to the caller and let it decide, or accept the
silent fail-open where the operation is genuinely best-effort. A library that
logs writes into a consumer's output stream on a schedule they did not choose.

`Error` and `Exception` subclasses carrying a message are how a failure travels.

## A domain value takes its domain type, never `String`

Where a generator emits an enum or a wrapper — an activity slug, a role, a
capability, a tool error code — that is the type a signature and a field take, at
every layer. A `String` there throws away the only check that would have caught a
swapped argument, and Dart's positional parameters make that swap easy.

`extension type` over `String` is the right spelling for an OPEN vocabulary the
contract leaves extensible; an `enum` is right for a closed one. Reaching for
`String` because the set might grow is how a closed set stops being checked.

**Never hand-edit a generated file.** Each repository names its generators and
what they own; a `.g.dart` is one of them. An unreferenced declaration inside one
is expected output, not a cleanup opportunity.

## Prefer a class over a record at a published boundary

A record is right inside a function and wrong across a package boundary: its
fields are positional or bare names, so adding one is a breaking change with no
deprecation path, and a consumer's pattern match breaks at compile time with no
message about what moved.

A published shape is a class with named parameters, `required` where it is, and
`const` where the fields allow it.

## Compiling and formatting

- **`dart analyze` is the compile check.** Never compile with the verb that leaves
  an executable in the tree — a stray binary is invisible to every gate and gets
  swept into a commit by the first `git add -A`. A guard in this plugin denies it
  at the shell.
- **`dart format` is the formatter and it is not the gate.** The gate reports; the
  formatter repairs. A gate that applied fixes would exit 0 with the violation
  still on the branch.
- Run the repository's own script, never a bare `dart analyze` in one package: the
  repository script is the gate, and it is the only invocation whose scope matches
  what CI runs.
- **`melos` caches a green result.** An analyze that passes immediately after a
  failing one may be replaying the cache.

## Checklist before you call a change done

- [ ] No `!` and no `late` on a mutable field anywhere in the diff.
- [ ] Every new public declaration has a `///` comment naming it, in the present
      tense, with no migration framing.
- [ ] No `print`, no `debugPrint`, no logging package.
- [ ] Every domain value takes its domain type; no bare `String` where a generated
      one exists.
- [ ] No hand edit to a `.g.dart`.
- [ ] The repository's own analyze script passes, not a bare per-package one.
