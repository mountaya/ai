---
name: mountaya-flutter-conventions
description: >-
  The Flutter conventions every Mountaya Flutter repository shares, on top of
  `mountaya-dart-conventions`, which every Flutter file follows too: composition over inheritance,
  no rule in a State that a pure-Dart package could hold, const constructors in Flutter's own
  parameter order, keys only where identity moves, an engine read through a builder, no design
  system and no third-party plugin in a published widget package, and a published package's
  channels through Pigeon only. Use when writing or reviewing any widget, splitting a build
  method, reading an engine's state, reaching for a state-management package or the platform,
  deciding whether something belongs in a widget or a package below it, or adding a dependency to
  a published package. SKIP for plain Dart style, null safety, asynchrony and the comment
  vocabulary (use `mountaya-dart-conventions`). SKIP for the layer rules of the file you are in:
  the package graph and the boundary tests live in the repository's own `AGENTS.md` and `SPEC.md`.
metadata:
  version: "1.1.4"
---

# Mountaya Flutter conventions

These hold in every Mountaya Flutter repository. A Flutter file follows
`mountaya-dart-conventions` too; this skill adds only what changes because a widget tree
is involved, and restates nothing from it.

Anything scoped to one tree (the package graph, which package may import what,
the conformance obligation) lives in that repository's own `AGENTS.md` and
`SPEC.md`.

## A widget holds framework state and nothing else

What may live in a `State`: a pointer drag in progress, a focus node, an
animation controller, an open menu, a scroll offset. Things whose whole lifetime
is this element's.

What may not: a debounce, an abort discipline, a refresh window, a retry, a
cache, a projection, a unit conversion. Each of those is a rule, and a rule in a
`State` is a rule a Swift or Kotlin binding has to rediscover by reading the
widget. Move it into the package below as an engine, a machine with a lifecycle a
caller drives, and let the widget read its state. Where the engine's state is a
Flutter or renderer type, as a widget cache, a laid-out text or a path is, which
the pure package below cannot hold, it is an engine under the binding's renderer
engines instead, where the repository's `SPEC.md` admits them.

A `State` may map a pointer onto its own painting (a stop, a column, a handle
within reach), since that reads the laid-out size and no second binding
rediscovers it: a native slider or view hit-tests itself. The values it maps
onto are the package's: the stops, the columns and the distances come from
below, and the `State` only finds which one the pointer stands on.

A presentation rule no contract fixture states, such as a credit sheet's rows or
the window a navigator shows, is never in a `State` either. Where the
repository's `SPEC.md` refuses such a rule in a Flutter package, its home is the
pure package below, public; where the `SPEC.md` admits renderer rules, it may be
a pure function under the binding's renderer rules.

**The test is STATE, not size.** A four-hundred-line widget that holds two fields
and computes everything it draws through a package below is correct. A
forty-line widget that holds a `Timer` and a pending request is not.

## Compose, never extend

Never subclass a concrete widget to change it. Wrap it, or take a builder.

Subclassing couples to a superclass's `build`, so an upstream change to private
layout breaks a subclass with no compile error and no message: the widget simply
draws differently. Composition fails loudly instead: a missing argument is a
compile error.

A widget extends one of three base classes: `StatelessWidget`, `StatefulWidget`,
or `InheritedWidget` for a package's own scope.

## `const` wherever the arguments allow one

A non-const widget in a list rebuilds its whole subtree when a parent rebuilds. A
route list or a long settings page is exactly where that costs a frame, and the
cost is invisible in a debug build.

Make the constructor `const`, and write `const` at every call site whose
arguments allow it; `prefer_const_constructors` and
`prefer_const_literals_to_create_immutables` hold it. A `const` expression is
canonicalized, so a `const` child written inline is the same instance on every
build, and hoisting it into a `static const` field changes nothing at run time.

## Parameters in Flutter's own order

A constructor reads the way the framework's do: `super.key` first, the `required`
parameters next, the optional ones after them, and `child` or `children` last,
where `sort_child_properties_last` holds every call site too. The subtree then
sits at the end of the call, where the nesting of a `build` puts it, and a widget
that orders its parameters any other way is the one call in the tree that reads
backwards.

## Keys only where identity moves

A `Key` is for telling the framework that two elements at the same position are
different things, or the same thing in a new position: a reorderable list, an
animated switcher, a form field that must keep its state across a rebuild that
changes its type.

A key added "to be safe" on a static child costs a rebuild and says something
false about identity. A `UniqueKey` in a `build` method is worse: it guarantees
the element is discarded and rebuilt on every frame, which is a state loss that
reads as a flicker.

## Split a `build` into widgets, not into methods

A `_buildHeader()` method is not a widget. It rebuilds with its parent whatever
its inputs are, it cannot be `const`, and it is invisible to the devtools
inspector, so the one tool that would show what is rebuilding shows a single
node.

A private `class _Header extends StatelessWidget` costs one more line and gets
all three back.

## An engine is read through a builder, and `build` creates nothing

A headless engine publishes a `Stream` of its state and a synchronous snapshot.
A widget reads it one of three ways:

- a `ValueListenableBuilder` over the package's `asValueListenable()` adapter;
- a `StreamBuilder` given `initialData: engine.state`, so the first frame draws
  the snapshot. Without it, the first frame is `ConnectionState.waiting` with no
  data, a flash of nothing a reader sees on every mount;
- a selecting builder, a `State` that selects a part of the engine's state: it
  listens to the `asValueListenable()` adapter or to the engine's stream from
  `initState`, draws its first frame from `engine.state`, and rebuilds only when
  its selection changes. It is the form for a widget whose part changes less
  often than the state does, such as a panel that reads whether the zoom stands
  below a floor rather than the zoom, where a builder over the whole state would
  draw again on every zoom frame.

**Never create a stream or a future inside `build`.** `build` runs whenever the
framework chooses, so a stream made there is a new subscription on each rebuild,
and a future made there is the request sent again. `StreamBuilder` and
`FutureBuilder` see a new object, drop what they held and start over. Create it
in `initState`, or in `didUpdateWidget` when its input changes, and hold it in the
`State`.

A process-wide once-guard that schedules post-frame work, which a stateless
widget can only trigger from `build`, is admitted: every call after the first
returns at once, so a rebuild starts nothing again.

## No state-management package in a published widget

No `provider`, no `riverpod`, no `bloc`, no `get_it` as a dependency of a package
Mountaya publishes. State arrives as a `Stream` plus a snapshot from the package
below and is read through a builder, as above.

A state-management dependency in a published widget package is an architecture
imposed on every consumer, and two of them in one application is a resolution
conflict the consumer did not cause.

An `InheritedWidget` for the package's own scope is fine: that is the framework's
own mechanism, not a third party's.

## Machine narration is never rendered

A tool result carries a summary and an error written for a model reading a
transcript. Neither reaches a `Text`, a `SnackBar`, a `Tooltip` or a
`semanticsLabel`. A surface resolves the error CODE through the strings bundle.

Rendering narration ships an untranslated English sentence to a reader whose
whole interface is in another language, and no test catches it because the string
is genuinely present.

## What a published widget package brings, and what it does not

**No design system.** A published widget package never imports Material or
Cupertino, whether from `package:flutter` or from Flutter 3.50's `material_ui` and
`cupertino_ui` packages. It draws with `package:flutter/widgets.dart` and its own
painting, and its looks come from its own tokens and the arguments the host
passes. A consumer placing it in a Cupertino app must not inherit a Material
theme from it, and an import is the one place that boundary can be drawn.

**No third-party plugin for a platform capability.** Location, preferences, link
opening and file paths are reached through the package's own seams, written with
Pigeon (below). A plugin from pub carries a native version, and in a published
package that version is pinned on every consumer's app beside the copy they
already chose. The renderer the package binds is the one plugin it takes, because
binding it is the package's reason to exist.

Its `dependencies` are that renderer, the packages below it, and no other
plugin. A pure-Dart package that reaches no platform, `clock` or `meta`, is
fine: it carries no native version. Each seam lives in the highest package that
needs it, so a pure-Dart consumer installs none of them.

## A published package's channel is Pigeon's, and its native side decides nothing

A package Mountaya publishes declares each platform channel once, and Pigeon
prints it for Dart, Swift and Kotlin, through its platform-channel output only:
never its FFI or JNI interop output. Three hand-written codecs of one
message are three copies of it. No channel is `dart:ffi`: a channel carries
values and is faked by a handler in a VM test, where an FFI or JNI binding calls
native code that no VM test can load.

An app's own channel, a sample's included, may be a plain `MethodChannel` whose
native halves reach the platform, reading it or doing what Dart asked, and decide
nothing. No consumer's build carries it, and the app takes no plugin and no
dependency for it.

A seam's native side reads the platform, does what Dart asks of it and converts
values; it decides nothing. A threshold, a filter or a retry written in Swift or Kotlin there is a
rule no fixture reaches and no Dart test runs. A decision the repository's
`SPEC.md` assigns to the native side with its reason, because the channel cannot
carry it per tile or per fix, is admitted with that sentence.

## Checklist before you call a change done

- [ ] Nothing in a `State` that a package below could hold, and no presentation
      rule either; a pointer mapped onto the `State`'s own painting maps onto
      values the package below states.
- [ ] No `extends` on a concrete widget; a widget extends `StatelessWidget`,
      `StatefulWidget`, or `InheritedWidget` for the package's own scope.
- [ ] Every constructor and every call site the arguments allow is `const`;
      `super.key` first, `required` parameters next, `child` or `children` last.
- [ ] No private method called from `build` to split it (`_buildX()`): a
      private widget class instead. A builder handed to a framework or child
      builder parameter is not a split.
- [ ] An engine is read through `ValueListenableBuilder` over
      `asValueListenable()`, a `StreamBuilder` with
      `initialData: engine.state`, or a selecting builder that listens from
      `initState`, draws its first frame from `engine.state` and rebuilds only
      when its selection changes; no stream or future created in `build` but a
      process-wide once-guard's post-frame work.
- [ ] No Material, no Cupertino, no state-management package and no third-party
      platform plugin in a published package.
- [ ] Every platform channel a published package declares is Pigeon's channel
      output; no `dart:ffi`; no decision on a native side but one the
      repository's `SPEC.md` assigns there with its reason.
- [ ] No tool-result summary or error reaching anything a reader sees.
- [ ] The repository's own task passes (`mise run lint`, `mise run ci`), not a
      bare per-package analyze.
