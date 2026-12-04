---
name: mountaya-dart-conventions
description: >-
  The Dart conventions every Mountaya Dart repository shares: Effective Dart as Mountaya applies
  it, sound null safety with no `!`, Future and Stream discipline, the comment vocabulary, no
  logging, generated types over raw `String`, the environment behind a seam, dependency ranges, a
  public API written down, and never compiling with the verb that leaves a build artifact. Use when
  writing or reviewing any .dart file, a Flutter file included (`mountaya-flutter-conventions` adds to this
  skill there and replaces none of it), choosing between a class and a record, naming anything,
  reaching for a logger, the clock or a stream, adding a dependency, exporting from a barrel, or
  running the gate. SKIP for the layer rules of the file you are in: package boundaries, the
  conformance obligation and the release train live in the repository's own `AGENTS.md` and
  `SPEC.md`, which are always-on there and win where they overlap.
metadata:
  version: "1.1.4"
---

# Mountaya Dart conventions

These hold in every Mountaya Dart repository, and in every Flutter file there:
`mountaya-flutter-conventions` adds what changes because a widget tree is involved, and
replaces nothing here. Anything scoped to one tree (the package graph, the
boundary rules, the conformance obligation, which module owns which layer) lives
in that repository's own `AGENTS.md` and `SPEC.md`, which are always-on there and
silent everywhere else.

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
runtime with no message either. A `late` local that a test's `setUp` assigns
before each test, `package:test`'s fixture idiom, is admitted; a `late` local
anywhere else is a nullable checked where it is read.

## A `Future` for one value, a `Stream` for many

- A request or any other one-shot returns a `Future`. A callback beside it is a
  second surface to keep in step, and it puts error handling back on the caller.
- A sequence of values is a `Stream`. State a caller may read at any moment is a
  `Stream` plus a synchronous snapshot: the getter is the state now, listening is
  the subscription.
- **Whoever opens a `StreamSubscription` cancels it.** The code that calls
  `listen` holds what it returns and cancels it when its own lifetime ends: it
  awaits the cancel in an async `close`, and writes
  `unawaited(subscription.cancel())` from a synchronous `dispose` or `close`. In
  a test, `addTearDown(subscription.cancel)` is the end-of-test form in every
  kind of test, a `testWidgets` body on the automated `flutter test` binding
  (`AutomatedTestWidgetsFlutterBinding`) included, since the framework runs it
  and awaits what it returns once the body has ended.
  `unawaited(subscription.cancel())` is the form for a cancel written inside a
  fake-zone body before it ends, a synchronous `fakeAsync` body or a
  `testWidgets` body on the automated binding, where the cancel must run inside
  that zone and an `await` would wait on time the body does not move. A
  subscription nobody holds is a listener nobody can stop; it keeps its source
  open and runs its callback after its owner is gone.
- **A fire-and-forget future is written `unawaited(...)`.** A dropped future reads
  the same as a forgotten `await`, and only the explicit call tells a reviewer it
  was a decision. Nobody awaits it, so it catches its own errors. Where the
  future's error is deliberately dropped, `future.ignore()` is the explicit
  spelling; `unawaited(...)` is for a future that handles its own errors.
- **Where a cancel must reach I/O, the stream is built on a `StreamController`**,
  never an `async*` generator. A request in flight or a body being read stops only
  when something tells it to: the controller's `onCancel` aborts it, and `onPause`
  and `onResume` pause and resume the read. A generator observes a cancel only at
  its next `yield`, so the request it is awaiting runs to completion, and the
  future the listener's `cancel()` returns does not complete until it has.

## Comments describe declarations, not history

- **`///` doc comments** on every public declaration, as Effective Dart writes
  them: a one-sentence summary first, in the third person present tense, ending
  with a period. A function whose purpose is a side effect opens with a
  third-person verb ("Starts ...", "Closes ..."); one whose purpose is the value
  it returns may open with a noun phrase naming that value ("The rows ..."), or
  "Whether ..." for a boolean, as Effective Dart prefers. A value or a type opens
  with a noun phrase ("The ...", "A ..."), a boolean with "Whether ...". A
  handler or a builder is documented by when it is called: "Called with ...",
  "Called on ...", "Called to build ...", as Flutter's framework documents
  `onPressed` and `builder`. A function-typed field that answers a value, a
  formatter, a reader or a source, is documented as a function whose purpose is
  its value is: a noun phrase naming that value, or a third-person verb, as
  Flutter documents `Autocomplete.displayStringForOption` ("Returns the string to
  display ..."). The summary does not restate the name the reader already sees
  above it.
- **`//` line comments** inside bodies only. A marker a gate reads, an
  `// ignore:` or a step marker such as `// trail: <id>`, is admitted wherever the
  gate looks for it, at declaration level included, and an empty `//` ending
  each row of a collection literal laid out as a table is admitted: without
  them, `dart format` writes the table one entry a line, and one on every row
  keeps the table whole when a row is moved or removed. An empty `//` anywhere
  else is noise, and is removed.
- Comments follow the same conventions as the code they describe, ordering
  included: a list alphabetical in the code is alphabetical in the comment.
- **No migration framing.** Never narrate the code's own history, what the code,
  an API or a name was before or how it changed: "was previously", "used to be",
  "no longer does X" said of the code, "legacy" for this tree's own past, or a
  plan phase number. A comment that narrates a change is a comment that is wrong
  the moment the next change lands, and a reader cannot tell which sentence is
  still true. A sentence about state the program moves through at run time is
  not framing ("a tag the resource no longer carries", "a row the panel no longer
  draws"), and neither is an external format's own term: MapLibre's style
  specification's legacy functions and legacy `{token}` strings, an input a rule
  still reads, are named as that specification names them.
- Never an em dash in authored prose.

Write the reason the code is the way it is, in the present tense, as if the tree
always looked like this.

## Logging: there is none, but one debug report

No `package:logging`, no `print`, no `debugPrint` in a library. The absence is
deliberate; do not introduce one.

When tempted to add observability (a fail-open cache miss, a dropped frame, retry
exhaustion), return the error to the caller and let it decide, or accept the
silent fail-open where the operation is genuinely best-effort. A library that
logs writes into a consumer's output stream on a schedule they did not choose.

`Error` and `Exception` subclasses carrying a message are how a failure travels.

The one exception is the one the repository's `SPEC.md` requires: a failure a
seam drops because the app handed it no `onError` is written once to the console
through `debugPrint`, under `kDebugMode` alone, so a developer who forgot the
handler sees what the app missed, and a profile or release build writes nothing.
It is one call, exempted by the repository's language gate with its sentence;
any other write to a consumer's output is still refused.

## A domain value takes its domain type, never `String`

Where a generator emits an enum or a wrapper (an activity slug, a role, a
capability, a tool error code), that is the type a signature and a field take, at
every layer. A `String` there throws away the only check that would have caught a
swapped argument, and Dart's positional parameters make that swap easy.

`extension type` over `String` is the right spelling for an OPEN vocabulary the
contract leaves extensible; an `enum` is right for a closed one. Reaching for
`String` because the set might grow is how a closed set stops being checked.

**Never hand-edit a generated file.** Each repository names its generators and
what they own; a file under a `generated/` directory, or one carrying the
generated header, is theirs. An unreferenced declaration inside one is expected
output, not a cleanup opportunity.

## Prefer a class over a record at a published boundary

A record is right inside a function and wrong across a package boundary: its
fields are positional or bare names, so adding one is a breaking change with no
deprecation path, and a consumer's pattern match breaks at compile time with no
message about what moved.

A published shape is a class. A published value of two fields or more takes them
as named parameters, `required` where it requires them and `const` where they
allow it; one argument that says what the value is, an exception's first or the
field of a one-field value (`GeoJsonPoint(coordinates)`), may stay positional.

## The environment is a seam, not a call

`DateTime.now()`, `Stopwatch`, `Random`, `Platform`, the ambient locale
(`Intl.defaultLocale`, `Intl.systemLocale`) and platform channels are read only
behind a declared seam, never inside a rule.

A rule that reads the environment cannot be held to a fixture and cannot be
reproduced by a second language. `Intl.defaultLocale` inside a formatter is the
case that makes a conformance run pass on one machine and fail on another, with
no diff between them.

The default clock is `package:clock`'s: `clock.now()` and `clock.stopwatch()`,
never `DateTime.now()`. `Stopwatch()` stands only inside a seam that needs
monotonic time, behind a check that defers to a zone's `clock` where one is set:
`clock.stopwatch()` reads the wall clock, which a change of the device's time
moves. `fake_async` drives that clock and every `Timer` together, so a test moves
time when it says so and checks a debounce or a refresh window without waiting
for one.

## Caret ranges outside, exact pins inside

- **A third-party package is a caret range** (`^1.4.0`). A consumer resolves one
  version of it for their whole application, and an exact pin in a library is a
  conflict with every other package that names it.
- **Packages of one release train pin each other exactly** (`1.4.0`, no caret).
  They are published together, so an exact pin names the set that was tested
  together, where a range lets a consumer mix two releases nobody built.
- **Never `dependency_overrides` in a published package.** Pub ignores a
  dependency's overrides, so one fixes the repository's own resolution and none of
  its consumers': the build that passes here is not the build they get.

## The public API is written down

- **Every published declaration is named in a `show` list**, in the barrel or in
  a topic library the barrel exports whole that holds only `show` exports. A bare
  `export` of a file that declares code publishes whatever the file declares next,
  so a helper added during a refactor is a support obligation before anyone
  notices it exists. `show` is Dart's explicit API mode, and its whole value is the
  friction.
- **The repository keeps a baseline of the public API** and compares it on every
  run. A change to it is reviewed, and a break needs the version bump the
  repository's release rules name.

## Compiling and formatting

- **`dart analyze` is the compile check.** Never compile with the verb that leaves
  an executable in the tree: a stray binary is invisible to every gate and gets
  swept into a commit by the first `git add -A`. A guard in this plugin denies it
  at the shell. Compiling into an ignored `build/` directory,
  `dart compile exe -o build/<name>`, is the one admitted use, for a benchmark
  that measures ahead-of-time code. The guard denies the verb all the same, so a
  person runs that benchmark by hand.
- **`dart format` is the formatter and it is not the gate.** The gate reports; the
  formatter repairs. A gate that applied fixes would exit 0 with the violation
  still on the branch.
- **Run the repository's own task** (`mise run lint`, `mise run ci`), never a bare
  `dart analyze` in one package: the task is the gate, and it is the only
  invocation whose scope matches what CI runs.
- The lint set and the formatter's page width are each repository's own, written
  in its `analysis_options.yaml` and explained in its `SPEC.md`. This skill
  restates neither.

## Checklist before you call a change done

- [ ] No `!`, no `late` on a mutable field, and no `late` local but a test's
      `setUp` fixture, anywhere in the diff.
- [ ] Every `StreamSubscription` is cancelled by the code that opened it; every
      dropped future is `unawaited(...)`, or `.ignore()` where its error is
      deliberately dropped; no `async*` where a cancel must reach I/O.
- [ ] Every new public declaration has a `///` summary sentence in the third
      person present tense, with no migration framing.
- [ ] No `print`, no logging package, and no `debugPrint` but the one debug-only
      report of a dropped failure the repository's `SPEC.md` requires.
- [ ] Every domain value takes its domain type; no bare `String` where a generated
      one exists.
- [ ] No hand edit to a file under a `generated/` directory, or one carrying the
      generated header.
- [ ] No environment read outside a seam; time comes from `package:clock`, and a
      `Stopwatch()` only in a seam that needs monotonic time and defers to a
      zone's `clock`.
- [ ] Third-party dependencies are caret ranges, release-train pins are exact, and
      no published package carries `dependency_overrides`.
- [ ] Every new published name is in a `show` list, the barrel's or that of a
      topic library it exports whole, and the API baseline moved only with the
      bump it needs.
- [ ] The repository's own task passes, not a bare per-package analyze.
