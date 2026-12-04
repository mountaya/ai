---
name: mountaya-swift-conventions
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
  version: "1.1.3"
---

# Mountaya Swift conventions

These hold in every Mountaya Swift repository. Anything scoped to one tree (the
product graph, which target may import what, the conformance obligation, the
release train) lives in that repository's own `AGENTS.md` and `SPEC.md`.

Every tree here adopts the
[Swift API Design Guidelines](https://swift.org/documentation/api-design-guidelines/).
What follows is where Mountaya is stricter, and why.

## Clarity at the point of use, and no type prefixes

Read the call site, not the declaration. `pointAt(meters:on:)` earns its labels;
`point(_:_:)` saves four characters and costs the reader a trip to the
definition to learn which argument is which. The test: an argument after the
first takes a label unless the arguments are interchangeable, a symmetric
relation such as `sameNumber(_:_:)` or `min(_:_:)`; two unlabeled arguments
with different roles, which a literal or a value of one type could fill in
either order, are always labeled, since a swap compiles silently.

A module namespaces, so `MTYItinerary` is an Objective-C habit and is refused. So
is a `Manager`, `Helper` or `Util` suffix: each names what the author could not
name, and the file it sits in grows whatever does not fit elsewhere. The one
exception to the prefix rule is a type whose bare name would shadow a standard
library or platform framework type in every file that imports or belongs to
the module (`MountayaError`, never `Error`; an app's `TrailApp`, never SwiftUI's
`App`), recorded with that sentence in the repository's naming gate, or in its
`SPEC.md` for code the gate does not read, such as an example app.

Acronyms are words in a member: `loadHttpUrl`, never `loadHTTPURL`. A member that
implements a requirement another framework names keeps that framework's spelling
(`makeUIView(context:)`,
`urlSession(_:task:willPerformHTTPRedirection:newRequest:completionHandler:)`, a
delegate's `sourceID:` label), and a member that names a type spells the type as
declared (`isAPIError(_:)`). A platform's name is one word in a member, `ios`,
`macos`.

A type keeps the acronym uppercase where it leads: `URLSession`, following the
standard library. A test suite named after the function it tests keeps that
function's spelling, its first letter raised (`UiColorTests` for `uiColor`,
`PoiStyleOfTests` for `poiStyleOf`).

## Never force-unwrap, never `try!`, never `as!`

None of the three in shipped source, tests included. Each is an assertion with no
message: it traps at the point of use rather than where the invariant broke, and
the crash report names the reader.

Narrow instead: `guard let`, `if case let`, `try` with a typed throw, a
`switch` the compiler demands be exhaustive. In a test, `#require` or
`XCTUnwrap` fails with a message and keeps the suite running.

A generated file's platform types are where the temptation is strongest, and
they are exactly where a trap is least explicable to a consumer.

## `Sendable` is not optional

Every value type a Mountaya module publishes conforms to `Sendable`. A caseless
enum that serves as a namespace holds no value, so none can cross an isolation
boundary, and it is outside this rule.

Every reference type outside a test target, in a library target a product ships,
a tool's target or an example app, is an `actor`, is `@MainActor`-bound, or is a
`final class` whose `Sendable` conformance the compiler checks (constants of
`Sendable` types, or one state behind a lock where a read must be synchronous),
and its doc comment says which. A test's double, a class a test target declares
for its own tests, is outside this rule: no consumer's build compiles it.

Three kinds of type may stay non-`Sendable`, each confined to the one place that
uses it, and each with a doc comment saying so and why:

- An iterator, an `AsyncIteratorProtocol` conformer as the standard library's
  `AsyncStream.Iterator` is, or the state one iterator holds by reference, where
  it is one task's cursor over a reading no other task may share and the task
  iterating it is the only one that touches it. Its `AsyncSequence` is
  `Sendable`.
- One run's state in a command-line tool, such as a code printer's, which no
  task shares.
- A subclass a platform API requires of a framework's non-isolated,
  non-`Sendable` class, such as MapLibre's `MLNPointAnnotation`, confined to the
  actor that makes and reads it. Swift 6 refuses both a main-actor subclass of
  such a class and a checked `Sendable` one, so neither form above is open to it.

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
  queue beside it is a second one. The one place a queue is allowed is where a
  platform API forces it: a synchronous call that can hold its thread for
  seconds, such as `AVSpeechSynthesisVoice(language:)` or the audio session's
  `setCategory` and `setActive`, must not hold a thread of Swift's cooperative
  pool, and a serial queue keeps such calls in the order they were made, which
  two tasks are not promised. A platform API that delivers only on a queue it is
  handed (Network.framework's `NWListener.start(queue:)`) forces one too. Such a
  queue is private, or local to the one function that makes it, says why in its
  doc comment (in a line comment above it, for a local), and is named in the
  repository's `SPEC.md`. A result that queue hands back may reach the main actor
  through `DispatchQueue.main`, whose order is the order it was handed in, where
  two tasks made for the main actor are promised none. A custom `TaskExecutor`
  whose jobs run on the main queue is structured concurrency's own extension
  point, not a second model.

## Comments describe declarations, not history

- **`///` doc comments** on every public declaration. Start with the
  declaration's name; an initializer's starts with "Creates ..." ("Reads ..."
  for a decoder's `init(from:)`), and an operator's states the relation it
  answers ("Two ... are equal where ..."), since neither has a name a sentence
  can start with. Third person present tense, end with a period.
- **`//` line comments** inside a body or an expression only: a function's, an
  accessor's or a closure's body, or a part of an expression no `///` can attach
  to, such as an element of a literal that initializes a constant or an argument
  of an attribute (`@Test(arguments:)`). Never in a declaration's place, which
  takes `///`. Besides those, `// MARK:` section markers, SwiftPM's
  `// swift-tools-version:` line, and a machine-read marker the repository's
  `SPEC.md` names (`// trail: <id>`). A script-mode file's top level,
  a `Package.swift` or a `main.swift`, is its body, so a comment heading it,
  which no `///` could attach to a declaration, is a `//`.
- **No migration framing.** Never "was previously", "used to be", "no longer",
  "legacy", or a plan phase number. A comment that narrates a change is wrong the
  moment the next change lands, and a reader cannot tell which sentence still
  holds. A domain's own term is not framing: the tz database's legacy zone names,
  MapLibre's legacy functions, and "no longer" for runtime state ("a credential
  the client no longer sends").
- Never an em dash in authored prose.

## Logging: there is none, but one debug report

No `os.Logger`, no `print`, no third-party logging in a library. Return the error
to the caller and let it decide, or accept the silent fail-open where the
operation is genuinely best-effort.

A library that logs writes into a consumer's unified log on a schedule they did
not choose, and on Apple platforms that output is visible to anyone with the
device.

The one exception is the one the repository's `SPEC.md` requires: a failure a
seam drops because the app handed it no `onError` is printed once to the
console, under `#if DEBUG` alone, so a developer who forgot the handler sees what
the app missed, and a release build prints nothing. Any other write to a
consumer's output is still refused.

## A domain value takes its domain type, never `String`

Where a generator emits an enum or a wrapper (an activity slug, a role, a
capability, a tool error code), that is the type a signature and a property take.
A generated type that holds only part of a domain's vocabulary is not that
domain's type. A value held as text until one is printed is named in the
repository's `SPEC.md`, with why.

For a CLOSED vocabulary, an `enum: String`. For an OPEN one the contract leaves
extensible, a `RawRepresentable` struct over `String` with static constants,
which is the standard library's own pattern (`Notification.Name`). Reaching for a
bare `String` because the set might grow is how a closed set stops being checked.

**Never hand-edit a generated file.** Each repository names its generators; an
unreferenced declaration inside one is expected output, not a cleanup
opportunity.

## The environment is a seam, not a call

`Date()`, `UUID()`, `Double.random`, `Locale.current`, `TimeZone.current` and
`UserDefaults` are refused outside a declared seam in a library target a product
ships. An app reads the environment once and hands it to the SDK's seams. A test
may read it to test a seam itself, to name scratch files or any other scratch
resource a run must not share with another (a stub host in a process-wide
registry, an address a persistent cache must not have seen), or to bound real
time,
and a test-support target that only tests link may read the clock for a watchdog
that bounds real time and decides no outcome, as a test may; a conformance runner
never reads it.

A rule that reads the environment cannot be held to a fixture and cannot be
reproduced by a second language. `Locale.current` inside a formatter is the
specific case that makes a conformance run pass on one machine and fail on
another, with no diff between them.

## Building and formatting

- `swift build` is the compile check and leaves its artifacts under `.build`,
  which is ignored, so unlike Go and Dart there is nothing to guard at the
  shell here.
- **`swift-format` is the formatter and it is not the gate.** The gate reports;
  the formatter repairs. A gate that applied fixes would exit 0 with the
  violation still on the branch.
- Run the repository's own script, never a bare `swift build` in one target: the
  repository script is the gate and its scope is what CI runs.

## Checklist before you call a change done

- [ ] No `!`, no `try!`, no `as!` anywhere in the diff.
- [ ] Every new public value type is `Sendable`, a caseless namespace enum aside;
      every new reference type outside a test target is an `actor`,
      main-actor-bound, or a `final class` the compiler checks as `Sendable`, and
      its doc comment says which; a non-`Sendable` type is one of the three
      confined kinds, its doc comment saying so.
- [ ] Every new public declaration has a `///` comment naming it, or opening as
      an initializer's or an operator's does, present tense, no migration
      framing.
- [ ] No `print` and no logger in a library target but the one debug-only report
      of a dropped failure the repository's `SPEC.md` requires.
- [ ] No `DispatchQueue` but one a platform API forces, named in `SPEC.md`, and
      the main queue its results come back through.
- [ ] Every domain value takes its domain type; no bare `String` where a
      generated one holds the whole vocabulary, and every value held as text
      named in `SPEC.md` with why.
- [ ] No environment read outside a seam in a shipped library target, none in a
      test-support target but a watchdog's that decides no outcome, and none in a
      conformance runner.
- [ ] No hand edit to a generated file.
- [ ] The repository's own build and test scripts pass.
