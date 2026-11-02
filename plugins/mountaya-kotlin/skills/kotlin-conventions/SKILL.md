---
name: kotlin-conventions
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
  version: "1.0.0"
---

# Mountaya Kotlin conventions

These hold in every Mountaya Kotlin repository. Anything scoped to one tree — the
module graph, which module is pure JVM and which is Android, the conformance
obligation, the release train — lives in that repository's own `AGENTS.md` and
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

A generated directory opts out per-directory rather than by disabling the flag
for the module.

## Never `!!`

No double-bang in shipped source, tests included. It is an assertion with no
message: it throws at the point of use rather than where the invariant broke.

Narrow instead — a `?.` chain ending in `?:`, a smart cast after a `val` check,
a `requireNotNull(x) { "..." }` that fails with a sentence. In a test, use an
assertion library's unwrap, not a bang.

Platform types out of Java interop are where the temptation is strongest, and
where a bang is least explicable to a consumer.

## Suspend for one value, Flow for many, and neither owns a scope

- A network call or any one-shot is a `suspend fun`. A callback API beside it is
  a second surface to keep in step and puts cancellation back on the consumer.
- A stream of values is a `Flow`. State a consumer can read synchronously is a
  `StateFlow`: `value` is the snapshot, collection is the subscription.
- **A class never creates its own `CoroutineScope`.** It takes one. A class that
  owns a scope is a class a consumer cannot cancel, and on Android that is a leak
  across every configuration change.
- `Dispatchers` are injected, never referenced directly inside a rule. A hard
  `Dispatchers.IO` is untestable and, on a JVM consumer with a small pool, a
  decision made for them.
- Never `GlobalScope`. Never `runBlocking` outside a test or a `main`.

## Comments describe declarations, not history

- **KDoc `/** … */`** on every public declaration. Start with the declaration's
  name, third person present tense, end with a period.
- **`//` line comments** inside bodies only.
- **No migration framing.** Never "was previously", "used to be", "no longer",
  "legacy", or a plan phase number. A comment that narrates a change is wrong the
  moment the next change lands, and a reader cannot tell which sentence still
  holds.
- Never an em dash in authored prose.

## Logging: there is none

No `android.util.Log`, no SLF4J, no `println` in a library. The absence is
deliberate; do not introduce one.

Return the error to the caller and let it decide, or accept the silent fail-open
where the operation is genuinely best-effort. A library that logs writes into a
consumer's log stream on a schedule they did not choose, and `android.util.Log`
in a module that is meant to be pure JVM drags the whole Android ecosystem in
behind it.

## A domain value takes its domain type, never `String`

Where a generator emits an enum or a wrapper — an activity slug, a role, a
capability, a tool error code — that is the type a signature and a property take.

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

Serialization is `kotlinx.serialization`, not Gson or Moshi: reflection-free, so
it survives R8 without a keep rule and a consumer's minified release build does
not need to know our package names.

## The environment is a seam, not a call

`Instant.now()`, `Random`, `UUID.randomUUID()`, `Locale.getDefault()`,
`TimeZone.getDefault()` and `SharedPreferences` are refused outside a declared
seam.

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

- [ ] No `!!` anywhere in the diff.
- [ ] Every new public declaration is deliberate under explicit API mode and has
      a KDoc naming it, present tense, no migration framing.
- [ ] No class creates its own `CoroutineScope`; no `GlobalScope`; no hard-coded
      `Dispatchers` inside a rule.
- [ ] No logging of any kind.
- [ ] Every domain value takes its domain type; no bare `String` where a
      generated one exists.
- [ ] No environment read outside a seam.
- [ ] Every new dependency is `implementation` unless a type of it is in a public
      signature.
- [ ] The ABI dump is regenerated and reviewed if the public surface moved.
