# AGENTS.md

Instructions for any coding agent working in this repository. `README.md` says what the
repository is for; this file says how to change it.

## Layout

| Path | Role | Edit by hand |
| --- | --- | --- |
| `skills/<name>/` | Product skills, read by people integrating Mountaya | yes |
| `skills/_shared/` | The usage-policy block and the Python helper every product skill shares | yes |
| `conventions/<language>/<skill>/` | The language conventions and the SDK parity workflow, rendered into the repositories whose manifest names the language | yes |
| `plugins/<name>/` | Engineering plugins for Mountaya's own repositories: hooks only | yes |
| `mcp/servers.json` | The MCP server catalog | yes |
| `workspace/baseline.json` | What every Mountaya repository's agent setup shares | yes |
| `workspace/STANDARD.md` | The repository agent standard `scripts/apply.mjs` renders and checks | yes, with the script |
| `workspace/shared/` | The one source of each file several repositories share, rendered into each by its manifest's `shared` | yes |
| `scripts/README.md` | The catalog of `scripts/`, from each script's purpose line | never |
| `workspace/product.json`, `VERSION` | Product plugin metadata, the one version | yes |
| `providers/`, `*-plugin/marketplace.json`, `gemini-extension.json` | Built by `scripts/sync.mjs` | never |
| `skills/*/scripts/_mountaya_http.py` | Copied from `skills/_shared/` | never |

## Commands

```bash
mise run sync          # rebuild every derived file
mise run ci            # the gate (mise run check): sync --check, validate, hook, setup and helper tests. Must pass before you report done.
mise run apply         # re-render the agent setup of every sibling repository
mise run apply:check   # what has drifted in any of them, changing nothing
```

`mise tasks` lists every task. A script states its purpose on its first comment line, a test sits
beside it as `<subject>.test.<ext>`, and `scripts/README.md` is rendered from both
(`workspace/STANDARD.md`, "Scripts").

Node, Python and jq, pinned in `mise.toml` (`mise install`), and `bash`. One dependency, `js-yaml`, the YAML parser
`scripts/validate.mjs` reads each skill's frontmatter with, as the skills CLI and every agent read it: `npm ci`
installs it, and `sh .agents/setup` and CI run that before the gate.

## Rules

- **Edit the source, then run `mise run sync`.** A change made in `providers/` is overwritten.
- **One fact, one place.** Authentication, the request conventions (request ids, idempotency,
  conditional writes, paging), rate limits and the 402 codes live in `mountaya-auth`. The Data API
  operations live in `mountaya-data-api`. Another skill links to them by name.
- **Product names follow the website** (`www.mountaya.com`), and products are always named in
  one order: Map Publishing, Embedded Studio, SDKs & Elements, Data API, MCP Server, Tile API.
  That holds for a sentence, a table and a list alike. The order is written once, in
  `workspace/product.json`, and `scripts/validate.mjs` fails a line, table or list that breaks it,
  as it fails a retired product name. Say "agreement", never "plan".
- **A product skill never embeds what the docs already say.** Give the routing table and the
  rules that prevent mistakes, then link to `docs.mountaya.com`. A number that can change is
  labelled as a snapshot with its date.
- **Product skills are read-only by default.** A skill may show how to write through the API, and
  an agent does so only when the user asks for it.
- **A guard goes in the narrowest plugin where its rule always holds.** Add a fixture to
  `scripts/hooks.test.sh` for every guard branch.
- **A change to `skills/_shared/mountaya_http.py` comes with a case in `scripts/http.test.py`.**
  Every skill script sends its requests through it, so what it repeats and waits is tested once.
- **A hook never exits non-zero on bad input.** A failing hook reports an error on every tool
  call for the rest of the session.
- **Bump `VERSION` when a skill or plugin changes.** Consumers only receive an update when the
  version string moves; `mise run sync` stamps it everywhere.
- **Git is read-only for agents.** Use `git diff`, `log`, `show`, `status` and `blame`. A person
  commits and pushes.
- **Prose**: plain sentences, no em dashes, double quotes in TypeScript examples.

## Skill shape

Every skill here is named `mountaya-<name>`, uniquely across `skills/`, `conventions/` and
`plugins/`, and its `SKILL.md` stays under 500 lines. Frontmatter is `name` (equal to the
directory), `description` (what it covers, then "Use when ...", 80 to 1024 characters; an
engineering skill also says "SKIP for ..." where another skill or none applies) and, where the skill
runs a command, `allowed-tools`. A convention skill is public: it reaches every repository that
renders it, the public ones included, so it names nothing of Mountaya's private repositories. The body is,
in order: a few pinned facts, a routing table, critical rules written as `*Always ...*` or
`*Never ...*` with the reason, and links to the live documentation. Long tables go in
`references/*.md`, each starting with a table of contents and ending with "Traps to avoid".

<!-- mountaya-ai:tooling:begin -->
<!-- Generated by mountaya/ai (scripts/apply.mjs). Edit .agents/manifest.json instead. -->

## Agent tooling

`entire` and `mise` are required; `CONTRIBUTING.md` says how to install them and what else helps. `sh .agents/setup --check` reports what is missing (running it without `--check` is the person's).

- **Code structure:** `entire graph query --profile full "<the task in one sentence>"` finds the code for a task, and `entire graph impact --symbol <name>` shows what a change to a symbol reaches, before you search by hand.

<!-- entire-agent:begin -->
### Memory of past work

- Start a substantial task with `entire brain brief "<task>" --json`, and look for earlier work with `entire search "<topic>" --compact` (across every Mountaya repository: `entire brain workspace query mountaya "<query>"`).
- Before editing a file, `entire brain recall --locus <file>` lists what Brain knows about it (Claude Code is shown it on its own). Before changing a line you do not understand, ask `entire why <file>:<line>`.
- Record a durable decision, gotcha or invariant the code cannot show with `entire brain remember "<fact>" --kind decision|gotcha|invariant`, naming the file or symbol it is about so it surfaces there. `--path` takes a taxonomy path (`architecture.billing.decision`), never a file. Facts about a repository go to Brain, which every agent shares; an agent's own memory holds only the person's preferences.
- Brain and Entire record in the repository a command or session runs in: change a sibling from inside it (`cd ../<repo>`), after reading its AGENTS.md, and record a fact about it from there.
- Brain and checkpoints say what was decided and what failed before. Current source and a passing test outrank both.
<!-- entire-agent:end -->

### Review and CI

- Before you report a change done, run `sh .agents/siblings gate`. It runs the quick gate (`mise run ci:quick`) of every repository checked out beside this one that the change reaches, one at a time, with the render check of each one ai renders where ai changed and `mise run generate:check` where a sibling it reads changed; `sh .agents/siblings impact` lists them first, and why. A change to ai or schemas is done once every repository it reaches passes.
- CI runs on Depot for every push to Entire (`.depot/workflows/ci.yml`): the gate, `mise run ci` (tests and the build), each job a check on the commit. Pre-commit runs formatting and linting (`mise run ci:quick`). Run the gate yourself before you report a change done. `depot ci run list` and `depot ci logs <run>` read CI's runs, and `depot ci run --workflow .depot/workflows/ci.yml` runs CI's own gate on your uncommitted changes, with the Depot CLI `mise.toml` pins (an older one finds no repository behind an `entire://` remote).
- Every push publishes its commit as a git bundle, which the repositories that read this one fetch in CI (`sh .agents/siblings publish`, in CI only).
- A release of this repository runs with the rest of the workspace's, from ../platform (`mise run release`), and is a person's. `mise run version <X.Y.Z>` writes it into the files, and an agent may run it; `mise run release <X.Y.Z>` tags the pushed commit CI passed, publishes what a registry lacks and waits for the mirror, and run again it resumes where it stopped.
- Every push of `main` and of a release tag (`v*`) also reaches the read-only public mirror, https://github.com/mountaya/ai, which Depot CI pushes (`.depot/workflows/mirror.yml`); where it cannot, a person runs `bash .agents/mirror` from a clone, and nothing else writes it. Published metadata and links for readers name the mirror; contributors clone, push and review here.
- Review happens on Entire trails. Read one with `entire trail show <number>` and answer its findings with `entire trail finding` (the `address-findings` skill). Creating, approving and merging a trail is the person's.
- Entire's repository, trail, login and setup commands are the person's too: suggest them, never run them.

Claude Code runs `claude-opus-5-5` at effort `xhigh` with the plugins `mountaya-core@mountaya`, `entire@entire-skills`, all set in `.claude/settings.json`. Entire's own skills (search, recall, explain, review, address-findings) come with `entire@entire-skills` there, and `.agents/setup` installs them for Codex and Cursor.

<!-- mountaya-ai:tooling:end -->
