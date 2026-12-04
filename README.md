# Mountaya AI

Everything public that helps an AI agent build with [Mountaya](https://www.mountaya.com), or
contribute to a Mountaya repository:

- **Agent skills** for the Mountaya products: Map Publishing, Embedded Studio in TypeScript,
  SDKs & Elements in TypeScript, Swift, Kotlin and Dart, the Data API, the MCP Server and the
  Tile API, plus authentication and webhooks.
- **The Mountaya MCP server** configuration for Claude Code, Cursor, Codex and Gemini CLI.
- **Engineering plugins**: the conventions Mountaya's public repositories share
  (TypeScript, Dart, Flutter, Kotlin, Swift) and the tooling policy that goes with them.
- **The workspace generator** that keeps every Mountaya repository's agent setup identical.

Developer documentation lives at [docs.mountaya.com](https://docs.mountaya.com/en).

Read it on GitHub, at <https://github.com/mountaya/ai>: a read-only mirror of the repository, which
lives on Entire. Report a bug in the mirror's issues. A member clones it with
`entire repo clone /et/mountaya/ai` (the [Entire CLI](https://docs.entire.com/installation) and an
Entire login are needed); `<ai-repo>` below stands for the path of a checkout, the mirror's or that one.

## Agent skills

| Skill | Product | Use it to |
| --- | --- | --- |
| `mountaya-auth` | All | Set up publishable keys, secret keys and session tokens; send and retry writes safely; read rate limits and errors. Every other skill relies on it. |
| `mountaya-webhooks` | All | Receive and verify signed webhook events, handle retries, duplicates and ordering, recover missed events, and find what emits each event. |
| `mountaya-map-publishing` | Map Publishing | Publish a read-only interactive map in an iframe. |
| `mountaya-sdk-typescript` | Embedded Studio, SDKs & Elements | Pick and use the `@mountaya/*` packages, from the embedded studio to the API client. |
| `mountaya-sdk-swift` | SDKs & Elements | Add the Swift package to an app on Apple platforms or a Swift server: the client and its admin unit (minting session tokens, running the organization, receiving webhooks), the geo layer, navigation and the map's SwiftUI elements. |
| `mountaya-sdk-kotlin` | SDKs & Elements | Add the Kotlin modules to an Android, Kotlin Multiplatform or JVM build: the client and its admin unit (minting session tokens, running the organization, receiving webhooks), the geo layer, navigation and the map's Compose elements. |
| `mountaya-sdk-dart` | SDKs & Elements | Add the Dart packages to a Flutter app on Android or iOS or a Dart server: the client and its admin unit (minting session tokens, running the organization, receiving webhooks), the geo layer, navigation and the map's Flutter elements. |
| `mountaya-data-api` | Data API | Compute routes, suggestions, isochrones and matrices; geocode; read terrain; analyze geometry. |
| `mountaya-mcp` | MCP Server | Connect an assistant to the Mountaya MCP Server and choose an authentication mode. |
| `mountaya-tile-api` | Tile API | Add Mountaya terrain, trail and weather layers to a MapLibre GL JS map. |

Skills follow the [Agent Skills standard](https://agentskills.io).

### Install

**Any agent**, through the skills CLI:

```bash
npx skills add https://docs.mountaya.com          # every skill
npx skills add https://docs.mountaya.com --skill mountaya-auth --skill mountaya-data-api
```

Skills installed this way do not update themselves. Run `npx skills update -y` to refresh them.

**Claude Code**, as a plugin that also registers the MCP server:

```bash
claude plugin marketplace add <ai-repo>
claude plugin install mountaya@mountaya
```

**Cursor** and **Codex** read `.cursor-plugin/marketplace.json` and
`.codex-plugin/marketplace.json` at the root of this repository. Add `<ai-repo>` as a plugin
source in either tool and install `mountaya`.

**Gemini CLI**, the MCP server only:

```bash
gemini extensions install <ai-repo>
```

### Keys

Skills that call the API read two environment variables:

```bash
export MOUNTAYA_PUBLISHABLE_KEY="pk_..."
export MOUNTAYA_SECRET_KEY="sk_..."
```

Create both in the [Mountaya app](https://app.mountaya.com/organizations), under your
organization's **API keys** tab. The secret key stays on a server: it does one thing, which is
mint short-lived session tokens. `mountaya-auth` explains the rest.

## MCP server

`https://mcp.mountaya.com/` exposes the Data API as read-only tools. `mcp/servers.json` is the
one place its configuration is written; every per-agent file in this repository, and the snippets
inside the `mountaya-mcp` skill, are rendered from it.

## Engineering conventions and plugins

For people working **on** a Mountaya repository.

**The language conventions** are skills in `conventions/`, one folder per language:
`mountaya-typescript-conventions` and `mountaya-google-typescript` (`typescript`),
`mountaya-swift-conventions` (`swift`), `mountaya-kotlin-conventions` (`kotlin`),
`mountaya-dart-conventions` (`dart`), `mountaya-flutter-conventions` (`flutter`), and
`mountaya-sdk-parity` (`sdk`), the parity workflow every SDK repository follows. A repository names
its languages in its manifest's `conventions`, and `scripts/apply.mjs` copies those skills into its
`.agents/skills/`, where Claude Code, Codex and Cursor all read them. A copy rather than a plugin:
a public repository is cloned alone, and its contributors' agents find its conventions in it.

**The plugins** carry what a skill cannot, hooks:

| Plugin | Ships | Enable for |
| --- | --- | --- |
| `mountaya-core` | a session banner that reports Entire's state, a guard that keeps git and Entire's repository, trail and setup commands the person's, and Brain's known dead ends when a tool call fails | every repository |
| `mountaya-dart` | a guard against `dart compile` artifacts | repositories with Dart |

A guard lives in the narrowest plugin where its rule always holds. A guard that fires where its
rule does not hold teaches the reader to ignore guards.

Third-party skills are not redistributed here. Each repository vendors the ones it needs with `npx skills`, which records them in `skills-lock.json`.

## One setup for every repository

A Mountaya repository does not hand-write its agent configuration. It keeps one file,
`.agents/manifest.json`, naming the plugins, conventions and MCP servers it needs and its own permissions:

```json
{
  "plugins": [],
  "conventions": ["typescript"],
  "mcp": ["playwright"],
  "permissions": { "deny": ["Bash(npm publish:*)"], "allow": ["Bash(npm run lint)"] },
  "siblings": ["schemas"]
}
```

Its gate lives beside its toolchain, in `mise.toml`: every repository has a `ci` task (the gate),
a `ci:quick` task (formatting and linting) and the ones that ship a `deploy` task, so
`mise run ci` is the gate in every repository whatever it is written in.

`scripts/apply.mjs` combines it with `workspace/baseline.json` (model, effort, where repositories
live, the git and Entire deny lists, tooling) and `mcp/servers.json`, then renders:

| File | What is managed |
| --- | --- |
| `.claude/settings.json` | Model, effort, the compaction window, marketplaces, plugins, enabled MCP servers, permissions, and Brain's hooks where they are missing. Every other hook and key is left as found. |
| `.agents/skills/mountaya-*` | A copy of each skill of the languages `conventions` names, removed when the manifest stops naming its language |
| `.mcp.json`, `.cursor/mcp.json`, `.codex/config.toml` | The whole file, removed (with a folder it leaves empty) when it would declare no server |
| `.claude/rules`, `.claude/skills/*` | Symlinks into `.agents/rules` and `.agents/skills` |
| `AGENTS.md` | The block between the two `mountaya-ai:tooling` markers. The file itself is required: it is the entry point for every agent. The agent guide `entire brain setup` and `entire graph setup` write is taken out again: the tooling block says the same once |
| `CLAUDE.md` | Created as `@AGENTS.md` when missing; a check fails when it does not start with that import |
| `CONTRIBUTING.md` | The "Working with an AI agent" section between the two `mountaya-ai:contributing` markers, created with the file when missing |
| `.gitignore` | The block every repository ignores: per-machine agent state, `.DS_Store`, `.env` files and stray `.claude/` folders below the root |
| `.editorconfig`, `.gitattributes` | The shared head of each: editor defaults, and LF line endings. A repository's own sections and lines follow it |
| `.entire/settings.json` | Session push (always, but never in a standalone repository), commit linking, telemetry and redaction |
| `.agents/setup` | One command that sets a clone up, from Entire to the toolchain: `sh .agents/setup` (`--check` to report only). It runs `scripts/setup.mjs` from the `ai` checkout beside the repository, installs mise where `mise.toml` pins a toolchain, and runs the manifest's `setup` on it |
| `.githooks/` | From `mise.toml`'s tasks: `pre-commit` (`mise run ci:quick`, after `sh .agents/siblings sync` pins and stages each sibling whose HEAD moved forward), `pre-push` (which on a push to `main`, from any local branch, warns about each of the manifest's `pushWarnings`, and stops a push only where `sh .agents/siblings verify` finds a pin CI could never fetch), and `install`, which wires them beside Entire's own git hooks, removes the hooks of that chain nothing runs any more, and which rendering runs when they are missing |
| `.depot/workflows/ci.yml` | The gate on Depot CI, `mise run ci`, for every push to Entire: one job, or the parallel jobs the manifest's `ciJobs` splits it into, or the part of it a lone `ciJobs` entry runs in its place, the rest left to where you work. A repository that ships has its own `ship.yml`, which calls it first |
| `.depot/workflows/mirror.yml` | In a repository the baseline's `forge.mirrors` names: on every push of `main` and of a release tag (the manifest's `mirror.tags`), Entire's `main` and every release tag pushed to the read-only GitHub mirror, never forced and never deleted, and a GitHub Release made of every release tag that has none, named as the tag is and noted with its message past the first line |
| `.agents/siblings` | Pins the sibling commits CI builds against in `siblings.lock` (`pin`, and `sync` before every commit), stops a push carrying a pin CI could never fetch (`verify`), shows where each pin stands (`status`), stops a release unless every sibling is checked out, clean and at its pin (`at-pins`) and fetches them in CI; in a repository another one reads, publishes each pushed commit, in CI, as the git bundle those fetch (baseline `siblings`) |
| `scripts/lib/common.sh`, `scripts/lib/release.sh`, `scripts/lib/upkeep.sh` | The helpers every shell script under `scripts/` sources; in a public repository, what its release scripts share; and, where the manifest sets `upkeep`, what its disk check, clean and toolchain prune share |
| `scripts/README.md` | The catalog of `scripts/`, and of each directory the manifest's `scriptDirs` names: each script's purpose line, its tests and the mise tasks that run it. A check fails on a script loose in a folder-sized directory, a folder outside the vocabulary, a `test-*` name or a missing purpose line (workspace/STANDARD.md, "Scripts") |
| The manifest's `shared` | Each file several repositories share, from its one source under `workspace/shared/`, its first comment line naming that source |

```bash
node ../ai/scripts/apply.mjs            # from a repository: render it
node ../ai/scripts/apply.mjs --check    # exit 1 on drift
mise run apply                          # from here: every sibling repository
mise run apply:check                    # from here: exit 1 where any has drifted
```

The rendered files are committed, so a contributor who never checks out this repository still
gets a working setup. Every Mountaya repository, public or internal, has the same shape: an internal
contributor and an outside one open the same `AGENTS.md`, get the same settings and read the
same onboarding section. To change something everywhere, edit the baseline and run `mise run apply`.

The full list of what every repository follows, and which of it is rendered or checked, is
[workspace/STANDARD.md](workspace/STANDARD.md).

## Requirements

| Tool | How it is installed | What needs it |
| --- | --- | --- |
| Node, Python (`python3`), jq | pinned in `mise.toml` | The generator, the helpers and their fixture tests, the mirror workflow's push among them |
| npm | comes with Node | The hook fixture tests, and `npm ci`, which installs `js-yaml`, the YAML parser the validator reads each skill's frontmatter with |
| curl | ships with the system | The helpers that fetch over HTTP |

## Setup

```sh
sh .agents/setup           # Entire, mise and the pinned tools, the git hooks, the dependencies
sh .agents/setup --check   # what is missing, changing nothing
```

## Commands

| Command | What it does |
| --- | --- |
| `mise run sync` | Rebuilds every derived file: providers/, the marketplaces and the shared blocks |
| `mise run lint` | The skills, plugins and generated files, validated |
| `mise run test` | The hook, setup, HTTP helper and webhook signature fixture tests |
| `mise run ci:quick` | What pre-commit runs: drift and validation |
| `mise run check` | The gate to run before pushing: drift, validation, then the tests |
| `mise run ci` | The gate CI runs: `mise run check` |
| `mise run apply` | Renders the agent setup of every sibling repository that has a manifest |
| `mise run apply:check` | Fails where any sibling repository's agent setup has drifted |
| `mise run version <X.Y.Z>` | Writes a release into the files (an agent may run it) |
| `mise run release <X.Y.Z>` | Tags the pushed commit CI passed and waits for the mirror (a person's) |

`mise tasks` lists them; [scripts/README.md](scripts/README.md) says what each script is for and
which task runs it.

Pre-commit runs `mise run ci:quick`. Every push to Entire runs `mise run ci` on Depot CI
(`.depot/workflows/ci.yml`), and its result shows as checks on the commit.

## Development

```bash
mise run sync   # rebuild providers/, the marketplaces and the shared blocks
mise run ci     # the gate (mise run check): drift + validation + hook, setup and helper tests
```

`skills/`, `plugins/`, `mcp/`, `workspace/` and `VERSION` are sources. `providers/`, the three
`marketplace.json` files, `gemini-extension.json` and every `_mountaya_http.py` are outputs:
`mise run check` fails if one is edited by hand. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE.md](LICENSE.md). The `mountaya-google-typescript` skill is derived from
the Google TypeScript Style Guide and stays under Apache-2.0, as its frontmatter declares.
