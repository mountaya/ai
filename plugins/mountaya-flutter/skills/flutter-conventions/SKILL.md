---
name: flutter-conventions
description: >-
  The Flutter conventions every Mountaya Flutter repository shares: composition over inheritance,
  no business logic in a State, const constructors everywhere the arguments allow one, keys only
  where identity moves, and no rule that a pure-Dart package could hold. Use when writing or
  reviewing any widget, splitting a build method, reaching for a state-management package,
  deciding whether something belongs in a widget or a package below it, or adding a dependency to
  a published widget package. SKIP for plain Dart style, null safety and the comment vocabulary
  (use `dart-conventions`), which this skill assumes and does not restate. SKIP for the layer
  rules of the file you are in: the package graph and the boundary tests live in the repository's
  own `AGENTS.md` and `SPEC.md`.
metadata:
  version: "1.0.0"
---

# Mountaya Flutter conventions

These hold in every Mountaya Flutter repository. `dart-conventions` covers the
language and is assumed here; this skill is only what changes because a widget
tree is involved.

Anything scoped to one tree — the package graph, which package may import what,
the conformance obligation — lives in that repository's own `AGENTS.md` and
`SPEC.md`.

## A widget holds framework state and nothing else

What may live in a `State`: a pointer drag in progress, a focus node, an
animation controller, an open menu, a scroll offset. Things whose whole lifetime
is this element's.

What may not: a debounce, an abort discipline, a refresh window, a retry, a
cache, a projection, a unit conversion. Each of those is a rule, and a rule in a
`State` is a rule a Swift or Kotlin binding has to rediscover by reading the
widget. Move it into the package below as an `Engine` — a machine with a
lifecycle a caller drives — and let the widget listen to its stream.

**The test is STATE, not size.** A four-hundred-line widget that holds two fields
and computes everything it draws through a package below is correct. A
forty-line widget that holds a `Timer` and a pending request is not.

## Compose, never extend

Never subclass a concrete widget to change it. Wrap it, or take a builder.

Subclassing couples to a superclass's `build`, so an upstream change to private
layout breaks a subclass with no compile error and no message — the widget simply
draws differently. Composition fails loudly instead: a missing argument is a
compile error.

`StatelessWidget` and `StatefulWidget` are the only two base classes to extend.

## `const` wherever the arguments allow one

A non-const widget in a list rebuilds its whole subtree when a parent rebuilds. A
route list or a long settings page is exactly where that costs a frame, and the
cost is invisible in a debug build.

Make the constructor `const`, hoist a `const` child out of a `build` into a
`static const` field, and take `super.key` as the last parameter.

## Keys only where identity moves

A `Key` is for telling the framework that two elements at the same position are
different things, or the same thing in a new position: a reorderable list, an
animated switcher, a form field that must keep its state across a rebuild that
changes its type.

A key added "to be safe" on a static child costs a rebuild and says something
false about identity. A `UniqueKey` in a `build` method is worse — it guarantees
the element is discarded and rebuilt on every frame, which is a state loss that
reads as a flicker.

## Split a `build` into widgets, not into methods

A `_buildHeader()` method is not a widget. It rebuilds with its parent whatever
its inputs are, it cannot be `const`, and it is invisible to the devtools
inspector — so the one tool that would show what is rebuilding shows a single
node.

A private `class _Header extends StatelessWidget` costs one more line and gets
all three back.

## No state-management package in a published widget

No `provider`, no `riverpod`, no `bloc`, no `get_it` as a dependency of a package
Mountaya publishes. State arrives as a `Stream` plus a snapshot from the package
below and is read with `StreamBuilder` or `ValueListenableBuilder`.

A state-management dependency in a published widget package is an architecture
imposed on every consumer, and two of them in one application is a resolution
conflict the consumer did not cause.

An `InheritedWidget` for the package's own context is fine — that is the
framework's own mechanism, not a third party's.

## Machine narration is never rendered

A tool result carries a summary and an error written for a model reading a
transcript. Neither reaches a `Text`, a `SnackBar`, a `Tooltip` or a
`semanticsLabel`. A surface resolves the error CODE through the strings bundle.

Rendering narration ships an untranslated English sentence to a reader whose
whole interface is in another language, and no test catches it because the string
is genuinely present.

## Dependencies a published widget package may take

The renderer it binds, the design system it brings, and a platform capability a
seam interface below it declares. Nothing else.

Each platform dependency — geolocation, preferences, link opening, file paths —
lives in the highest package that needs it, so a pure-Dart consumer installs none
of them.

## Checklist before you call a change done

- [ ] Nothing in a `State` that a package below could hold.
- [ ] No `extends` on a concrete widget.
- [ ] Every constructor the arguments allow is `const`; `super.key` is last.
- [ ] No `_buildX()` returning a widget — a private widget class instead.
- [ ] No new state-management or platform dependency in a published package.
- [ ] No tool-result summary or error reaching anything a reader sees.
- [ ] The repository's own analyze script passes, not a bare per-package one.
