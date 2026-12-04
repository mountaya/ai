# The repository agent standard

Every Mountaya repository, public or private, code or not, has the same agent setup. A person
or an agent who has worked in one finds everything in the same place in the next.

`scripts/apply.mjs` holds the standard: each rule below is either **rendered** (written by the
generator, so it cannot drift) or **checked** (verified by `apply.mjs --check`, which exits
non-zero on any gap). `apply.mjs --all --check` from this repository checks every sibling, and
reports any git repository that has no manifest at all.

## Files

| Path | Rule | How |
| --- | --- | --- |
| `.agents/manifest.json` | The only hand-written agent configuration. Plugins (`plugins` for Mountaya's, `externalPlugins` by full id, `marketplaces` for their sources), the languages whose conventions it renders (`conventions`), the prefix of its own skills where it is not `mountaya-` (`skillPrefix`), MCP servers (`mcp` from the catalog, `mcpServers` for one only this repository uses), permissions, skills linked from a sibling (`linkedSkills`), the repositories its gate reads beside it (`siblings`), its own setup steps (`setupChecks`), what its install needs that only a person holds, in a gitignored file (`installEnvFile`, `installEnv`), Entire redaction rules (`entire`). How CI runs it: the Depot runner (`runner`, or `"none"` where no Depot runner can build it), what a fresh sandbox runs before the gate (`ciSetup`, after `setup`), the Depot secrets the gate reads (`ciSecrets`), and the jobs that split the gate to run in parallel (`ciJobs`: each a `name` and the `run` command it runs in place of `mise run ci`, and, where it differs, its own `setup` and `runner`). What a push of `main` ships without waiting for a person, which pre-push warns about (`pushWarnings`). In a repository the baseline's `forge.mirrors` names, and in no other, the release tags its GitHub mirror receives (`mirror`: `tags`, each a git refspec glob with one `*`, which matches `/` too). It names the CLIs its scripts run beyond the common ones (`clis`), and a private repository also what a public one may not name (`privateTerms`). The scripts layout: the directories it covers beside `scripts/` (`scriptDirs`), the folders this repository adds to its vocabulary (`scriptFolders`), and the files rendered from ai's `workspace/shared/` (`shared`, each `{ "from": "<path under workspace/shared>", "to": "<path in the repository>" }`). The gate itself is not here: it is `mise.toml`'s `ci` task | checked: present |
| `AGENTS.md` | The entry point for every agent: what the repository is, its commands, the rules that hold everywhere, a "Rules by path" table when it has rules, its skills. It ends with the tooling block | checked: present; block rendered |
| `CLAUDE.md` | First line `@AGENTS.md`. Anything after it is for Claude Code only | rendered when missing; checked |
| `CONTRIBUTING.md` | Ends its onboarding with the "Working with an AI agent" block | block rendered; file created when missing |
| `.agents/README.md` | Says what `.agents/` holds and which skills are own, rendered, vendored or linked | block rendered; file created when missing |
| `.claude/settings.json` | Model, effort, the compaction window, plan mode, marketplaces, plugins, enabled MCP servers and permissions come from the baseline and the manifest, and Brain's hooks are added where missing. Every other hook and key is the repository's | rendered |
| `REVIEW.md` | What a failure looks like in this repository, which a reviewer, an agent's or a person's, reads before a diff. In a public repository it names nothing private | checked: present (warning for now) |
| `.mcp.json`, `.cursor/mcp.json`, `.codex/config.toml` | The same MCP servers for every agent; a file that would declare none does not exist | rendered |
| `.gitignore` | What no repository commits: per-machine agent state, `.DS_Store`, `.env` files (`.env.example` excepted) and a stray `.claude/` below the root. The shared configuration above is never ignored | block rendered; checked |
| `.editorconfig`, `.gitattributes` | Their shared head: editor defaults (UTF-8, LF, two-space indent, tabs in a Makefile) and LF line endings. The repository's own sections and lines follow it and may override it | block rendered |
| `.entire/settings.json` | In a git repository: Entire records Claude Code, Codex and Cursor. Sessions are pushed in every repository, public or private, so `entire search`, `entire experts` and a trail's resume work from any machine, once the baseline's `pushSessions` is on: until the first release it is off and checkpoints stay on the machine; every commit carries its `Entire-Checkpoint` trailer; telemetry and redaction come from the baseline | settings rendered; enablement checked |
| `.agents/setup` | One command that sets a clone up: the Entire CLI and login, the repositories it builds against (the manifest's `siblings`, its linked skills' repositories, `ai`), the git hooks, Entire's recording for every agent, the shared conventions in Claude Code, Codex and Cursor, Brain, mise and the toolchain `mise.toml` pins, the manifest's `setup` run on it, with the values `installEnvFile` holds, and `setupChecks`. What a deploy needs lives in CI, never on a person's machine. It asks before each step, does only what is missing, and is the person's to run; `--check` reports only | rendered |
| `.githooks/` | `pre-commit` runs `mise run ci:quick`: formatting and linting. Where the repository has `siblings`, it first runs `sh .agents/siblings sync`, which stops the commit while any sibling checked out beside it has uncommitted or untracked files or a HEAD no remote branch holds, naming each one, then pins each sibling whose HEAD moved forward and stages `siblings.lock`, so a commit pins what it was tested against. `pre-push` never runs the gate. On a push to `main`, from whichever local branch (it reads the pushed refs git passes on stdin; where a hook before it in the chain read them, each local branch ahead of its upstream stands for them, and it says so), it prints, in orange, each `pushWarnings` entry whose paths the push changes, and a warning never stops a push. Where the repository has `siblings`, it runs `sh .agents/siblings verify` on each pushed commit, which stops the push where the commit carries no lock CI's checkout needs, or where a pin could never reach CI. It runs Entire's own pre-push step where it stands in for it. `install` wires them into `.git/hooks` beside Entire's hooks, never sets `core.hooksPath`, removes what an earlier version installed (`reference-transaction`, the stamps), and removes the pre-push hooks of Entire, Brain or its own that nothing in the chain runs any more | rendered from `mise.toml`'s tasks; installed by rendering in a git work tree, and checked |
| `.depot/workflows/ci.yml` | The gate on Depot CI: `mise run ci` with `CI=true` on every push to Entire, each job a check on the commit. It clones the `siblings` at their pins, runs `setup` and `ciSetup`, and passes `ciSecrets`. With `ciJobs` it is one job per entry, all in parallel and each a check, each on its own `runner` and `setup` where the entry names them; only the first publishes the commit's bundle. A `ciJobs` of one job that is not `mise run ci` splits nothing: CI runs that part of the gate in its place, and `AGENTS.md`, `CONTRIBUTING.md`, the hooks and the workflow name what CI runs and leave the whole gate, `mise run ci`, to where you work. Where a `deploy` task exists it has no push trigger: the repository's hand-written `ship.yml` calls it, then ships, and only a private repository has one | rendered, unless `runner` is `"none"` |
| `.depot/workflows/mirror.yml`, `.agents/mirror` | In a repository the baseline's `forge.mirrors` names, and in no other: on every push of `main` and of a release tag the manifest's `mirror.tags` matches, Depot CI runs `.agents/mirror`, which pushes Entire's `main` to the read-only GitHub mirror's `main`, never forced, and every release tag, never moved or deleted, whichever push started the run, one run at a time, each tag as Entire holds it; then it makes a GitHub Release of every release tag the mirror holds and has none of, named as the tag is, noted with its message past the first line, each paragraph and list item of it joined onto one line (GitHub shows a hard wrap as a line break), the newest version that is no pre-release marked latest, and never edits or deletes one. A mirror that diverged fails the run. The mirror's SSH address is the Depot variable `MIRROR_URL`, its deploy key the secret `MIRROR_DEPLOY_KEY` and the token its Releases are made with the secret `MIRROR_GITHUB_TOKEN`, and the run names the command that sets each one it lacks. GitHub's SSH host keys are the baseline's `forge.githubHostKeys`, written into the run, never fetched; GitHub's API is asked as the token alone, a rate limit or a server error tried again, and a refusal printed with GitHub's answer. Where Depot cannot reach GitHub, a person runs `bash .agents/mirror` from a clone: it fetches Entire's `main` and tags first and pushes over HTTPS as the token, from the environment, 1Password or a hidden prompt | rendered; the `mirror` key checked |
| `siblings.lock`, `.agents/siblings` | The sibling commits CI builds against, one `<repository> <commit>` line each: what a person tested. `sh .agents/siblings pin [<repository>]` writes the current commit of each sibling whose HEAD moved, or of each one named, refusing uncommitted work and a commit no remote branch holds. `sync`, before every commit, first stops the commit while any sibling checked out beside the repository has uncommitted or untracked files or a HEAD no remote branch holds, naming each one with its first uncommitted paths and what to do, whatever the commit does to the lock and whatever `SIBLINGS_ALLOW_DRIFT` names. It then does what `pin` does for the siblings whose HEAD moved forward, and stages the lock; a lock no commit carries yet, as `pin` writes it before the first commit with it, is staged too. It stops on a sibling behind or diverged from its pin, leaves the pins of those `SIBLINGS_ALLOW_DRIFT` names, keeps every pin of a commit that changes the lock itself or concludes a merge, and under `git commit <paths>`, whose index it cannot stage into, stops and says what to run. `verify`, before every push, stops a pushed commit that carries no lock, on which CI's checkout would stop, or whose lock pins a commit no remote branch holds, or, for a sibling on Entire, one its CI never ran on (Depot's run list), so no bundle of it exists; it warns where that run is queued, running, failed or cancelled. `status` shows each pin beside its sibling's HEAD, work, push and CI run. `at-pins`, which a release runs before it tags, stops unless every sibling is checked out beside the repository, has no uncommitted or untracked files and has its HEAD at its pin, naming every one that does not and what to do, so the release tags what CI tested; it reads only the machine, never a remote or Depot, and a repository with siblings and no lock yet is refused with the step that writes it. In every repository, whatever its siblings, `impact` lists the repositories checked out beside it that the work there reaches, and why (uncommitted or untracked files, commits the upstream branch lacks, a HEAD other than the commit a reader pins, a sibling read, or ai, which renders every repository with a manifest), in the order the pins give; `gate` runs, one repository at a time, each one's `mise run ci:quick`, the render check where ai changed and `mise run generate:check` where a sibling it reads is reached, and stops while a release holds its lock. `checkout` fetches them in CI, waiting up to `SIBLINGS_WAIT_SECONDS` for a bundle not published yet, a sibling on Entire as the git bundle its own CI published with `publish` (a Depot CI job's token reaches no other Entire repository). A pin may name an unreleased commit on any branch, which is how unpublished work is tried without a release. Where `runner` is `"none"`, nothing checks a sibling out at its pin: the script renders no `checkout`, `verify` checks only that a remote branch holds each pin, and the gate reads each sibling as it is checked out beside the repository | the script rendered; the lock written by a person and checked against `siblings` |
| `scripts/lib/release.sh` | In every public repository (`forge.mirrors`) with shell scripts under `scripts/`: what its release script shares (baseline `release`). Whether CI finished green on a commit (the `ci.yml` of the newest push run Depot lists, read with jq), where a tag stands on Entire and on the mirror, a version's CHANGELOG.md section, the annotated tag made verbatim, the push of the tag alone, the wait for the mirror (its Depot runs, a failed one stopping the wait with the end of its log), what already passed on a commit, the lock `gate` stops on, the devices a local suite runs on (`release_start_simulator`, `release_start_emulator`, from the repository's own `mise.toml`), and `release_secret`, which takes a credential from the environment, else 1Password, else the macOS Keychain, else a hidden prompt, says where it came from, checks it (`release_signing_key` against the fingerprint the repository names), and never writes it to a file or a command line; `release_forget` clears what the Keychain keeps. Each step reads its state from the remotes and the clone, so a release run again resumes. The half the SDK releases share is here too: the command line (`release_args`: the version, `--yes`, `--check`, `--credentials`, the `--devices` and `--forget` a release offers, the retired flags refused), a version script's notes check and writes (`release_notes_ready`, `release_write`, `release_rewrite`), the siblings at their pins (`release_siblings_at_pins`), the licence held to sdk-typescript's bytes (`release_licence`), `ci:local` once per commit with the tree still clean after it (`release_ci_local`) and `--devices` (`release_devices`) | rendered; the `version` and `release` tasks checked |
| `scripts/lib/upkeep.sh` | In a repository whose manifest sets `upkeep` (a heavy toolchain: the native SDKs): what its disk check, its clean and its prune of the machine's toolchains share. `check_disk` (the free room on the disk the repository's root is on, a first gate's figure and a later one's, `MOUNTAYA_MIN_FREE_GB`, passed under CI), `upkeep_options` (`--all`, `--dry-run`, `--yes`), `remove` (the clean's delete, which never leaves the repository), `prune` (a shared toolchain's, which keeps what `held_open` says a running process holds, read from what lsof prints rather than its exit status), `upkeep_tally`, `human`, `named` over every `../*/mise.toml`, `mise_pin`, `version_of_wrapper`, `xcode_pinned`, and the prunes of mise's installs, of the Android SDK (the newest NDK and build-tools kept) and of the emulator devices | rendered |
| `scripts/lib/common.sh` | How a script prints, stops and checks its tools (`info`, `ok`, `warn`, `die`, `has_cmd`, `require_cmd`, `require_pinned`), in every repository with shell scripts under `scripts/`, at its top or in a folder of it (`scripts/lib/` aside). A script one folder down sources it as `. "$(dirname "$0")/../lib/common.sh"`. Deploy logic stays in the repository that deploys | rendered |
| `scripts/README.md`, and `<dir>/README.md` for each of `scriptDirs` | The catalog: what each folder holds, then each script with its purpose line, the tests listed with the script they test, and the mise tasks whose `run` names it. See "Scripts" below | rendered |
| The manifest's `shared` | A file several repositories share (the lint rules every TypeScript repository runs, the README snippet gate), rendered from its one source under `workspace/shared/` here, with a first comment line, after any shebang, that names that source. Edit the source, never a copy | rendered |
| `README.md` | Has `## Requirements`, `## Setup` and `## Commands`, in that order of reading, wherever there is a `mise.toml`. Requirements names every CLI a script checks for | checked |

## Where repositories live

- **Every Mountaya repository is an Entire-native repository** in the `mountaya` project,
  private to its members: its key is `et/mountaya/<repo>`, and it is cloned with
  `entire repo clone /et/mountaya/<repo>`. The open-source libraries the baseline's `forge.github`
  names stay on GitHub. A repository its `forge.mirrors` names is a public one, mirrored read-only
  to GitHub, where a reader opens it, a package manager that resolves a Git address installs it
  from and a registry's page sends its readers; its source and its changes stay on Entire, and only
  its rendered `mirror.yml` pushes to the mirror. GitHub addresses name the organisation
  `forge.githubWeb` gives, never its former name, `forge.githubFormer`, which GitHub redirects only
  until another account takes it. *Checked: no committed file links a page on Entire, which only a
  member can open, decision records included; none links or clones another repository's GitHub
  address, a mirror's only by its `https` address, and none names the former organisation.*
- **CI runs on Depot, for every push to Entire.** Every repository answers to the same commands:
  `mise run ci` (the gate, run by `.depot/workflows/ci.yml`), `mise run ci:quick` (pre-commit) and,
  where it ships, `mise run deploy`, which the repository's own `ship.yml` runs once the gate passed
  on `main`. CI builds against the sibling commits `siblings.lock` pins, never against a working
  tree, and the hooks keep the lock on what a person tested and pushed. A failing gate does not
  stop a push; it stops what ships. Only a pin CI could never fetch stops a push. *Rendered
  (hooks, workflow); checked (installed, the lock, and a `ci` task wherever a toolchain marker
  says the repository builds).*
- **The same commands everywhere.** Beyond those three, `mise run lint`, `test`, `build` and
  `format` wherever they apply, each one line over the repository's own target. `sh .agents/setup`
  is the one documented first step, and `sh .agents/setup --check` the one way to ask what is
  missing. *Checked: a repository with a gate has a `lint` task.*
- **A script checks what it runs.** Before it has any effect, every shell script checks each CLI
  it will run, names the install step and exits non-zero. One in `scripts/` also has
  `set -euo pipefail` (or a `# No set -e:` comment saying why) and answers `--help`. Agent hooks,
  what runs on a server, sourced libraries and a report that never fails are left out. *Checked,
  by reading each script: a heuristic that fails one that forgets.*
- **Internal scripts live in private repositories.** A public repository (the baseline's `public`)
  names no private infrastructure. This repository stays public and generic: what is specific to a
  repository that deploys is in its manifest. *Checked against the `privateTerms` of the private
  manifests beside it, so this repository never holds the list; skipped where none is checked out.*
- **Every tool a repository's commands run is pinned in `mise.toml`**: Node and npm, Go, Java,
  Swift, the linters, the code generators and every CLI a command calls.
  Never an `.nvmrc` beside it, never a `brew install` or a `go install …@latest` in a script or a
  doc. The Go pin is on the release line of the newest `go` line among the repository's `go.mod`
  files, and no older than it. A linter that must be built with that Go comes from mise's `go:`
  backend. Docker Desktop and Xcode are the only tools installed by hand. The git hooks, CI and
  `.agents/setup` run on the pins, so a command never depends on what a shell happens to have.
  Every `mise.toml` sets the baseline's `min_version`, and every one that runs Node pins the
  baseline's Node and npm (`toolchain`): a gate builds its siblings on its own pins, so they
  share one. One with a CI workflow pins the baseline's depot and the jq that reads its answers,
  and every workflow, rendered or written by hand, installs the baseline's mise itself, never the
  latest, so a commit builds in CI with the mise it was proven with. *Rendered (hooks, setup, the
  mise step); checked: a repository with a `package.json`, `go.mod`, SwiftPM or Gradle build and
  no `mise.toml`, an `.nvmrc`, a Go pin that cannot build `go.mod`, a `min_version`, Node, npm,
  depot or jq other than the baseline's, and a workflow's mise step naming no version.*
- **Review happens on Entire trails.** A trail is merged on entire.com or by merging into `main` and
  pushing it: CI runs the gate either way, and where the repository ships, ships the merged commit.

## Scripts

The layout covers a repository's `scripts/` and each directory its manifest's `scriptDirs` names.
A script there is a `.sh`, `.mjs`, `.cjs`, `.js`, `.py` or `.ts` file (a `.d.ts` declaration is
not one). The vocabulary and the size are the baseline's `scripts`.

- **One vocabulary of folders.** A directory holding more than 15 scripts, `lib/` and the tests
  aside, puts every script in a first-level folder: `dev/` (the local loop: run, doctor, setup,
  tunnels, local migrations), `generate/` (writes files from sources, with their drift checks),
  `check/` (the gate's runner and every check, lint and invariant suite), `pack/` (builds what is
  published), `deploy/` (production operations), `release/` (versioning, tagging and publishing),
  `upkeep/` (disk, toolchains, cleaning), `lib/` (sourced or imported helpers only) and `lint/` (the
  lint rules every TypeScript repository shares, rendered from here). Deeper folders are free
  (`check/sdk/`), and a folder holding no script (fixtures, data) may take any name. The manifest's
  `scriptFolders` adds a folder a repository needs. *Checked: a script loose at the top of such a
  directory (`README.md` and data files may stay there), and a first-level folder of scripts outside
  the vocabulary.*
- **A smaller directory may stay flat**, with the same words as name prefixes (`check-…`,
  `generate-…`). Any folder it has follows the vocabulary.
- **Names the checks would skip are refused.** A folder named `build`, `test`, `tests`, `examples`
  or anything else the checks on scripts pass over would take its scripts out of them unseen.
  *Checked.*
- **A test sits beside its subject**, named `<subject>.test.<ext>`. A suite that tests the whole
  repository rather than one script goes in `check/`; a tool that runs tests is `run-*`. *Checked:
  a script named `test-*`.*
- **Every script states its purpose on its first comment line**, after the shebang, a generator's
  marker, a linter's directive, `# USAGE-START`, `set` and the imports: a `#` or `//` line, the first sentence of a leading `/** … */`, or
  a Python docstring. *Checked: a script with none.*
- **The catalog**, each directory's `README.md`, is rendered from those lines: what each folder
  holds, then a table per folder with each script, its purpose (its first sentence, kept to 160
  characters), its tests and the mise tasks whose `run` names it. The tables are laid out as Prettier
  and Oxfmt lay one out, so a formatter that reads the file changes nothing. *Rendered; a stale one is
  drift, and a `README.md` written by hand there is refused rather than overwritten.*
- **A file several repositories share has one source**, under `workspace/shared/` here, rendered
  into each repository its manifest's `shared` names. Its relative imports must hold wherever it
  lands, so the files of one set move together. *Rendered; a copy edited by hand is drift.*

## Rules and skills

- **Rules live in `.agents/rules/`**, each with `paths:` frontmatter naming what it governs.
  `.claude/rules` is a symlink to the directory. A rule without `paths:` would load on every
  task. *Rendered (link); checked (frontmatter).*
- **Skills live in `.agents/skills/<name>/`**, each linked into `.claude/skills/<name>`. Nothing
  under `.claude/skills/` is a real directory. *Rendered; checked.*
- **A skill's `name` equals its directory and it has a `description`.** *Checked.*
- **A skill the repository writes itself is named `mountaya-<name>`** (or the manifest's
  `skillPrefix`), so it reads as ours beside a vendored one, and its `SKILL.md` stays under 500
  lines, with the detail in references beside it. *Checked (warning for now).*
- **A vendored skill is pinned in `skills-lock.json`** and present in `.agents/skills/`.
  *Checked.*
- **A skill another repository owns is linked, not copied** (`linkedSkills`), so the two cannot
  disagree. *Rendered; checked that it resolves.*
- **Conventions a public repository follows ship from this repository**, in `conventions/`, and
  are rendered as copies into each repository whose manifest names their language
  (`conventions`): every agent finds them in the clone, which a public repository's contributor
  has alone. *Rendered; a copy edited by hand is drift.* A convention only private repositories
  follow lives in the private repository that owns it and is linked from the others.
- **Codex and Cursor read the same skills**, from `.agents/skills/`. Nothing a repository holds
  is installed for the user; `.agents/setup` installs only Entire's skills for them, which Claude
  Code gets from Entire's plugin.
- **Prose names files under `.agents/`**, never `.claude/rules/` or `.claude/skills/`, which
  only Claude Code can follow. *Checked in AGENTS.md, CLAUDE.md, CONTRIBUTING.md and README.md.*
- **rtk is a user-level tool.** The block `rtk init` writes never goes into a repository.
  *Checked.*

## Behaviour

- **Git is read-only for an agent.** A person stages, commits and pushes. The deny list is in
  the baseline and `mountaya-core`'s guard enforces it.
- **Entire's repository, trail, account and setup commands are the person's.** An agent reads
  Entire (status, search, why, checkpoints, sessions, trails and their findings, Brain, Graph),
  answers trail findings and records facts with `entire brain remember`. The deny list is in the
  baseline and `mountaya-core`'s guard enforces it.
- **Every agent gets the same tools**: Entire Graph for structure, Entire Brain and checkpoints
  for history, context-mode and rtk where installed. Entire is required; the tooling block of
  `AGENTS.md` says how to install each and what happens without it.
- **A repository's own guards** (a hook that only its toolchain implies) live in its
  `.claude/hooks/` with a fixture test, wired into its own check.

## Standalone repositories

An open-source library anyone may use and contribute to (listed in `workspace/standalone.json`)
follows the same layout, so a maintainer finds everything where they expect it, but a
contributor never needs Mountaya's tooling, accounts or vocabulary to work in it.

| Same as every repository | Different in a standalone one |
| --- | --- |
| `AGENTS.md` is the entry point; `CLAUDE.md` imports it | `AGENTS.md` has no tooling block: the repository needs no tool beyond its toolchain |
| Skills in `.agents/skills/`, rules in `.agents/rules/`, linked into `.claude/` | Its manifest lives here, in `workspace/standalone.json`, not in the repository |
| "Working with an AI agent" in `CONTRIBUTING.md`, the layout block in `.agents/README.md` | Their markers and text name no generator and no Mountaya repository |
| Per-machine agent state is ignored | `.entire/` is ignored too |
| Mountaya's model, effort, plan mode, plugins and git rules for its maintainers | They are rendered into `.claude/settings.local.json`, which a clone never receives; the committed `.claude/settings.json` holds only the permissions the repository's own commands need |
| Entire records maintainer sessions | Entire is not used: the repository lives on GitHub. Nothing of it is installed, neither `.entire/`, its git hooks, any agent's hooks nor its plugin: `apply.mjs --check` fails while any remains and names `entire disable --uninstall --force`, and `setup.mjs` runs it |
| CI runs on Depot, from Entire | It keeps its own CI where it is hosted, on GitHub. Its scripts still check the CLIs they run, with a local check |
| `mise.toml` pins every tool its commands run | Its CI installs them from the same file, so a version is written once |

*Checked:* no file of a standalone repository, its code and documentation as much as its agent
setup, refers to Mountaya's own tooling (this repository, its generator, its plugins, its Entire
project) or names a checkout beside it by a path that leaves the repository (`../<checkout>/…`),
and none of `.mcp.json`, `.cursor/mcp.json` or `.codex/config.toml` exists there.

## Changing the standard

Edit `workspace/baseline.json`, `mcp/servers.json`, `workspace/shared/` or `scripts/apply.mjs`
here, run `mise run apply`, and commit the result in every repository it touched.
