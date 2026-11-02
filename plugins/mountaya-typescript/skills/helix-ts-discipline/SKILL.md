---
name: helix-ts-discipline
description: helix.ts library discipline. Use when reaching for an infrastructure primitive, patching a helix.ts package, wiring a `file:` dependency on helix.ts in a workspace, or writing docs, examples and fixtures for the library. Covers "patch helix.ts, never build a bespoke client", the per-importer `file:` declaration rule, OSS-neutral wording, and what the commit message must say. SKIP for general TypeScript style (use `typescript-conventions`) and for helix.go, which has its own discipline where it is used.
metadata:
  version: "1.0.0"
---

# helix.ts library discipline

helix.ts is a standalone OSS library that a Mountaya repository consumes as an
upstream dependency. The Mountaya domain is not visible from helix.ts, and
nothing in helix.ts may assume it.

## Infrastructure primitives: patch helix.ts, never a bespoke client

When you need an infrastructure primitive (SSE streaming, a transport, a
retrying client), patch the helix.ts package and expose it through the
library's own surface. Never write a standalone client inside the consuming
repository.

A second client is a second set of connection handling, retry policy and
failure modes that nothing upstream tests, and every consumer that later needs
the same primitive either reuses the bespoke one or writes a third.

## `file:` dependencies are declared per importer

An external `file:` dependency on helix.ts must be declared in **every**
workspace package that imports it, not only at the workspace root. `"*"`
versioning is for workspace-internal packages and does not resolve a `file:`
target.

Skipping this produces a "package not found" at install time in CI, not at
build time locally: the root install has the dependency, so a developer's
machine resolves it through hoisting and never sees the failure.

## OSS neutrality in docs, examples and fixtures

helix.ts is independent. Keep documentation, examples **and test fixtures**
free of Mountaya domain wording (`usage`, `tiles`, `organizationId`) and use
neutral themes instead (`events`, `pageViews`, `path`). A fixture is as public
as the README: it is the first thing a reader copies.

## What the commit message must say

When a helix.ts change exists to support a feature in a consuming repository,
the commit or PR message names two things: whether a local pin is currently in
place, and the upstream tag the consumer is expected to point at once the
change is published. Without both, the reviewer cannot tell whether the branch
is safe to merge.
