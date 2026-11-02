---
name: swift-conventions
description: >-
  The Swift conventions every Mountaya Swift repository shares: the API Design Guidelines as
  Mountaya applies them, Sendable and actor discipline under strict concurrency, no force-unwrap
  and no `try!`, the comment vocabulary, no logging, and generated types over raw `String`. Use
  when writing or reviewing any .swift file, naming a method or its argument labels, choosing
  between a struct, an actor and a class, reaching for a logger, or deciding what a target may
  `import`. SKIP for SwiftUI view composition and layout, which belongs to the repository's own
  `SPEC.md`. SKIP for the layer rules of the file you are in: the product graph, the boundary
  tests and the conformance obligation live in that repository's `AGENTS.md` and `SPEC.md`, which
  are always-on there and win where they overlap.
metadata:
  version: "1.0.0"
---

# Mountaya Swift conventions

These hold in every Mountaya Swift repository. Anything scoped to one tree — the
product graph, which target may import what, the conformance obligation, the
release train — lives in that repository's own `AGENTS.md` and `SPEC.md`.

Every tree here adopts the
[Swift API Design Guidelines](https://swift.org/documentation/api-design-guidelines/).
What follows is where Mountaya is stricter, and why.

## Clarity at the point of use, and no type prefixes

Read the call site, not the declaration. `pointAt(meters:on:)` earns its labels;
`point(_:_:)` saves four characters and costs the reader a trip to the
definition to learn which argument is which.

A module namespaces, so `MTYItinerary` is an Objective-C habit and is refused. So
is a `Manager`, `Helper` or `Util` suffix: each names what the author could not
name, and the file it sits in grows whatever does not fit elsewhere.

Acronyms are words in a member: `loadHttpUrl`, never `loadHTTPURL`. A type keeps
the acronym uppercase where it leads: `URLSession`, following the standard
library.

## Never force-unwrap, never `try!`, never `as!`

None of the three in shipped source, tests included. Each is an assertion with no
message: it traps at the point of use rather than where the invariant broke, and
the crash report names the reader.

Narrow instead — `guard let`, `if case let`, `try` with a typed throw, a
`switch` the compiler demands be exhaustive. In a test, `#require` or
`XCTUnwrap` fails with a message and keeps the suite running.

A generated file's platform types are where the temptation is strongest, and
they are exactly where a trap is least explicable to a consumer.

## `Sendable` is not optional

Every value type a Mountaya module publishes conforms to `Sendable`. Every
reference type is an `actor`, or is `@MainActor`-bound and says so in its doc
comment.

A published type that is neither is a concurrency error waiting for a consumer's
strict-concurrency build, and it surfaces in THEIR module as a warning about OUR
type, which they cannot fix.

- Prefer a `struct` over a `class`. A value type is `Sendable` for free when its
  stored properties are.
- Reach for an `actor` when there is genuinely one piece of mutable state with
  more than one writer. An actor around a pure computation is a suspension point
  for nothing.
- `@unchecked Sendable` requires a comment naming the synchronisation that makes
  it true. Without one it is a suppression, not a claim.
- Never `DispatchQueue` for new work. Structured concurrency is the model; a
  queue beside it is a second one.

## Comments describe declarations, not history

- **`///` doc comments** on every public declaration. Start with the
  declaration's name, third person present tense, end with a period.
- **`//` line comments** inside bodies only.
- **No migration framing.** Never "was previously", "used to be", "no longer",
  "legacy", or a plan phase number. A comment that narrates a change is wrong the
  moment the next change lands, and a reader cannot tell which sentence still
  holds.
- Never an em dash in authored prose.

## Logging: there is none

No `os.Logger`, no `print`, no third-party logging in a library. Return the error
to the caller and let it decide, or accept the silent fail-open where the
operation is genuinely best-effort.

A library that logs writes into a consumer's unified log on a schedule they did
not choose, and on Apple platforms that output is visible to anyone with the
device.

## A domain value takes its domain type, never `String`

Where a generator emits an enum or a wrapper — an activity slug, a role, a
capability, a tool error code — that is the type a signature and a property take.

For a CLOSED vocabulary, an `enum: String`. For an OPEN one the contract leaves
extensible, a `RawRepresentable` struct over `String` with static constants,
which is the standard library's own pattern (`Notification.Name`). Reaching for a
bare `String` because the set might grow is how a closed set stops being checked.

**Never hand-edit a generated file.** Each repository names its generators; an
unreferenced declaration inside one is expected output, not a cleanup
opportunity.

## The environment is a seam, not a call

`Date()`, `UUID()`, `Double.random`, `Locale.current`, `TimeZone.current` and
`UserDefaults` are refused outside a declared seam.

A rule that reads the environment cannot be held to a fixture and cannot be
reproduced by a second language. `Locale.current` inside a formatter is the
specific case that makes a conformance run pass on one machine and fail on
another, with no diff between them.

## Building and formatting

- `swift build` is the compile check and leaves its artifacts under `.build`,
  which is ignored — so unlike Go and Dart there is nothing to guard at the
  shell here.
- **`swift-format` is the formatter and it is not the gate.** The gate reports;
  the formatter repairs. A gate that applied fixes would exit 0 with the
  violation still on the branch.
- Run the repository's own script, never a bare `swift build` in one target: the
  repository script is the gate and its scope is what CI runs.

## Checklist before you call a change done

- [ ] No `!`, no `try!`, no `as!` anywhere in the diff.
- [ ] Every new public type is `Sendable`, an `actor`, or documented as
      main-actor-bound.
- [ ] Every new public declaration has a `///` comment naming it, present tense,
      no migration framing.
- [ ] No `print` and no logger.
- [ ] Every domain value takes its domain type; no bare `String` where a
      generated one exists.
- [ ] No environment read outside a seam.
- [ ] No hand edit to a generated file.
- [ ] The repository's own build and test scripts pass.
