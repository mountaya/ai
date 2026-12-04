---
name: mountaya-kotlin-conventions
description: >-
  The Kotlin conventions every Mountaya Kotlin repository shares: the official style guide,
  explicit API mode on every published module, coroutine and Flow discipline, no double-bang, the
  comment vocabulary, no logging, generated types over raw `String`, and `implementation` over
  `api`. Use when writing or reviewing any .kt file, choosing between a suspend function and a
  Flow, naming anything, taking a CoroutineScope, adding a Gradle dependency, or reaching for a
  logger. SKIP for Jetpack Compose composition and layout, which belongs to the repository's own
  `SPEC.md`. SKIP for the layer rules of the file you are in: the module graph, the
  JVM-versus-Android split and the conformance obligation live in that repository's `AGENTS.md`
  and `SPEC.md`, which are always-on there and win where they overlap.
metadata:
  version: "1.1.4"
---

# Mountaya Kotlin conventions

These hold in every Mountaya Kotlin repository. Anything scoped to one tree (the
module graph, which module is pure JVM and which is Android, the conformance
obligation, the release train) lives in that repository's own `AGENTS.md` and
`SPEC.md`.

Every tree here adopts the
[official Kotlin style guide](https://kotlinlang.org/docs/coding-conventions.html).
What follows is where Mountaya is stricter, and why.

## Explicit API mode is on, everywhere a consumer can see

Every published module sets `explicitApi()`. A declaration is `internal` unless
someone needs it, and `public` is a word an author types on purpose.

Without it, a helper added during a refactor is public by default, and it is a
support obligation at the next major before anyone notices it exists. The flag's
whole value is the friction.

Explicit API mode has no per-directory opt-out. A generator writes `public` on
every declaration it prints, so its output, which shares a source set with
hand-written code, is held to the mode like the rest, and the flag stays on for
the whole module.

## Never `!!`

No double-bang in shipped source, tests included. It is an assertion with no
message: it throws at the point of use rather than where the invariant broke.

Narrow instead: a `?.` chain ending in `?:`, a smart cast after a `val` check,
a `requireNotNull(x) { "..." }` that fails with a sentence. In a test, use an
assertion library's unwrap, not a bang. A `checkNotNull(x)` or
`requireNotNull(x)` with no message is a bang under another name ("Required
value was null."): give it its sentence, `checkNotNull(x) { "..." }`, and in a
test unwrap with `assertNotNull(x, "...")`, which `kotlin.test` returns non-null.

Platform types out of Java interop are where the temptation is strongest, and
where a bang is least explicable to a consumer.

## Suspend for one value, Flow for many, and no scope a caller cannot reach

- A network call or any one-shot is a `suspend fun`. A callback API beside it is
  a second surface to keep in step and puts cancellation back on the consumer.
  An engine command that launches into the caller's scope, reports its progress
  through the engine's `StateFlow` and hands each failure to an optional
  `onError` or holds it in that `StateFlow`, as a refusal or an error member of
  its state, is a command on that engine, not a one-shot, and stays
  non-suspending.
- A stream of values is a `Flow`. State a consumer can read synchronously is a
  `StateFlow`: `value` is the snapshot, collection is the subscription. A
  non-suspending callback the repository's `SPEC.md` names is not a second
  surface: an engine told each state inline before its `StateFlow` holds it, a
  hook told of every attempt that cannot hold the call up, a seam's `onError`
  for failures it would otherwise drop, and a seam that pushes each value into a
  sink that may refuse it synchronously, with a `Flow` adapter beside it, as a
  location source hands each position to an engine that throws a refused one
  back to it, which a `Flow` cannot do to its producer.
- **A class takes the `CoroutineScope` its work runs in.** A class that owns a
  scope of its own is a class a consumer cannot cancel, and on Android that is a
  leak across every configuration change. There are two exceptions. One is a
  private scope tied to a resource the class owns and closes: a child of that
  resource's job, such as the calls in flight under an HTTP client the class
  built, cancelled with it when the class is closed, so nothing outlives what the
  consumer closes. The other is a process-wide, deduplicated one-shot that
  several callers wait on: it is sent in no caller's job, so one caller leaving
  never cancels it for the others, and it is bounded by the transport's own
  budget, so it always ends.
- `Dispatchers` are injected, never referenced directly inside a rule. A hard
  `Dispatchers.IO` is untestable and, on a JVM consumer with a small pool, a
  decision made for them.
- Never `GlobalScope`. Never `runBlocking` outside a test or a `main`.

## Comments describe declarations, not history

- **KDoc `/** … */`** on every public declaration of shipped source and of the
  build's own tooling, a build script's top-level `val`s and `fun`s aside (the
  `//` rule below). A test class or a `@Test` function needs none, since its
  name is its description; where it carries a description, that description is
  KDoc.
- A public type's, a public top-level function's and a public top-level
  property's or constant's KDoc opens with its name ("MapEngine is ...",
  "haversineMeters answers ...", "CURSOR_MARKER_GLYPH is ..."; an extension
  operator `invoke` as "invoke, called as `Credential.Secret(key)`, makes ...").
  A public member's opens with a third-person verb ("Returns ...", "Shows ...")
  or, for a property, a constant, a constructor property or a companion, a noun
  phrase ("The ..."). These openings hold alone for the declarations that must
  carry KDoc, as the bullet above scopes them. A test's description, on a test
  class or a `@Test` function, states what it proves and is exempt from them,
  and so is the KDoc of a test source set's helper, double or conformance
  runner, which is public only because a test source set has no explicit API
  mode: it states what the declaration is or what it proves. Every KDoc is in
  the third person present tense and ends with a period.
- **What a declaration declares decides its opening, not where it is nested.**
  A `class`, an `interface` or an `object` declares a type and opens with its
  name, a nested one and each case of a sealed type included. An enum entry
  declares no type of its own: it is a constant of its enum, read through it
  (`NavigationStatus.Idle`) and listed under the enum's entries, so it is a
  member and opens as a noun phrase for the value it stands for, a gerund
  phrase among them, never with its own name. The name an entry would repeat
  is the one the reader has just read, which is why the standard library writes
  `DurationUnit.SECONDS` as "Time unit representing one second." and never
  "SECONDS is ...". An article and the value's own word, "The second." for
  `DurationUnit.Second` or "The bit." for `DataSizeUnit.Bit`, is a noun phrase
  for the value and passes; the bare name as the opening word, "North, ...",
  or as the subject, "Second is ...", is the name and is refused:

  ```kotlin
  /** NavigationStatus is the status a navigation is in, one of a closed set. */
  public enum class NavigationStatus {
      /** Following nothing, and asking for nothing: where a navigation starts. */
      Idle,

      /** The failure of the request for a first route, which leaves no route to follow. */
      Failed,
  }

  /** OrganizationRead is where a map's read of its organization stands. */
  public sealed interface OrganizationRead {
      /** Waiting is a read sent and not yet answered. */
      public object Waiting : OrganizationRead
  }
  ```
- **`//` line comments** inside bodies only, or as a one-line section heading
  between the members of a long body; a declaration is described by its KDoc,
  never by a `//` above it. A `.gradle.kts` script's top level is a body: a `//`
  narrates the configuration that follows it, and a script-level `val` or `fun`
  needs no KDoc, while a class the script declares still takes KDoc.
- **No migration framing.** Never describe what the code was before or how it
  changed: "was previously", "used to be", "no longer does X since", "legacy" in
  our own voice, or a plan phase number. Words such as "no longer" that describe
  state at run time, a credential the client no longer sends, are fine, and a
  third-party specification's own term, MapLibre's "legacy filter" or "legacy
  function", is quoted as that specification writes it. A comment that narrates a
  change is wrong the moment the next change lands, and a reader cannot tell
  which sentence still holds.
- Never an em dash in authored prose.

## Logging: there is none, but one debug report

No `android.util.Log`, no SLF4J, no `println` in a library. The absence is
deliberate; do not introduce one.

Return the error to the caller and let it decide, or accept the silent fail-open
where the operation is genuinely best-effort. A library that logs writes into a
consumer's log stream on a schedule they did not choose, and `android.util.Log`
in a module that is meant to be pure JVM drags the whole Android ecosystem in
behind it.

The one exception is the one the repository's `SPEC.md` requires: a failure a
seam drops because the app handed it no `onError` is logged once with
`Log.w`, in an Android module and only where the app is debuggable
(`FLAG_DEBUGGABLE`), so a developer who forgot the handler sees what the app
missed, and a release build logs nothing. Any other write to a consumer's log is
still refused.

## A domain value takes its domain type, never `String`

Where a generator emits an enum or a wrapper (an activity slug, a role, a
capability, a tool error code), that is the type a signature and a property take.

For a CLOSED vocabulary, an `enum class`. For an OPEN one the contract leaves
extensible, a `@JvmInline value class` over `String` with companion constants:
zero runtime cost, and the compiler still refuses a bare `String`. Reaching for a
`String` because the set might grow is how a closed set stops being checked.

**Never hand-edit a generated file.** Each repository names its generators; an
unreferenced declaration inside one is expected output, not a cleanup
opportunity.

## `implementation` by default; `api` only where a type crosses

An `api` dependency lands on every consumer's compile classpath. Used where
`implementation` would do, it publishes a transitive surface nobody chose and
that nobody can remove without a major.

`api` is correct exactly when a type from that dependency appears in this
module's own public signatures. Otherwise `implementation`.

Serialization in every published module and sample app is
`kotlinx.serialization`, not Gson or Moshi: reflection-free, so it survives R8
without a keep rule and a consumer's minified release build does not need to know
our package names. Build tooling that never reaches a consumer may read JSON with
what Gradle bundles, such as Groovy's `JsonSlurper`.

## The environment is a seam, not a call

The clock (`Instant.now()`, `Clock.System.now()`, `System.currentTimeMillis()`,
`System.nanoTime()`), a random source (`Random`, `UUID.randomUUID()`,
`Uuid.random()`), the default locale and time zone (`Locale.getDefault()`,
`TimeZone.getDefault()`, `TimeZone.currentSystemDefault()`) and stored state
(`SharedPreferences`) are refused outside a declared seam in a library, a rule
or a test harness, whichever call reads them: a published module's code, a
conformance runner and the build's own tooling. An application, a sample app and
a consumer build among them, reads each in its own code, at its composition root
or in the screen that needs it, and hands it down as an argument, so no rule
under it reads the environment.

A rule that reads the environment cannot be held to a fixture and cannot be
reproduced by a second language. `Locale.getDefault()` inside a formatter is the
case that makes a conformance run pass on one machine and fail on another, with
no diff between them.

## Building, formatting and the ABI

- **`./gradlew ktlintCheck` reports; `ktlintFormat` repairs.** Keep them separate.
  A gate that applied fixes would exit 0 with the violation still on the branch.
- **Run the repository's own task**, never a bare per-module one: the repository
  task is the gate and its scope is what CI runs.
- **Gradle caches a green result.** A check that passes immediately after a
  failing one may be replaying the cache; re-run with `--rerun-tasks` before
  believing it.
- **The public ABI is dumped and reviewed**, not assumed. A source-compatible
  change that breaks binary compatibility is the failure a JVM library has and a
  source-distributed one does not.

## Checklist before you call a change done

- [ ] No `!!`, and no `checkNotNull`, `requireNotNull` or `assertNotNull`
      without its message, whether it unwraps a value or only asserts,
      anywhere in the diff.
- [ ] Every new public declaration outside a test source set and a build
      script's top level is deliberate under explicit API mode and has a KDoc,
      opening with its name for a type, nested ones and a sealed type's cases
      included, a top-level function or a top-level property or constant, and
      as a noun phrase for an enum entry, present tense, no migration framing.
- [ ] No class creates a `CoroutineScope` but a private one tied to a resource it
      owns and closes, or one for a deduplicated one-shot sent in no caller's
      job and bounded by the transport's budget; no `GlobalScope`; no
      hard-coded `Dispatchers` inside a rule.
- [ ] No logging but the one debug-only report of a dropped failure the
      repository's `SPEC.md` requires.
- [ ] Every domain value takes its domain type; no bare `String` where a
      generated one exists.
- [ ] No environment read outside a seam in a library, a rule or a harness.
- [ ] Every new dependency is `implementation` unless a type of it is in a public
      signature.
- [ ] The ABI dump is regenerated and reviewed if the public surface moved.
