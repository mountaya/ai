#!/usr/bin/env node
// Renders a repository's agent setup, and checks the parts of the standard it cannot render.
//
// It renders from the repository's `.agents/manifest.json`, the shared baseline
// (`workspace/baseline.json`) and the MCP catalog (`mcp/servers.json`). The standard is
// written out in workspace/STANDARD.md; every rule there is either produced here or
// verified here.
//
// Usage:
//   node scripts/apply.mjs [repo ...]   render the given repositories (default: cwd)
//   node scripts/apply.mjs --all        render every sibling that has a manifest, and
//                                       report every sibling git repository without one
//   node scripts/apply.mjs --check ...  write nothing, exit 1 on drift or a problem
//
// What it renders in a repository:
//   .claude/settings.json   model, effort, the compaction window, marketplaces, plugins, enabled
//                           MCP servers and permissions; Brain's hooks where they are missing,
//                           and every other hook and key left as found
//   .mcp.json, .cursor/mcp.json, .codex/config.toml
//   .claude/rules, .claude/skills/*   symlinks into .agents/
//   .agents/skills/<name>   a symlink to a skill another repository owns (linkedSkills), or a
//                           copy of a language's conventions from ai/conventions (conventions)
//   AGENTS.md, CONTRIBUTING.md, .agents/README.md, .gitignore,
//   .editorconfig, .gitattributes   their marked blocks
//   CLAUDE.md               created as the import when missing
//   .entire/settings.json   session push, commit linking, telemetry and redaction,
//                           when the file exists (never in a standalone repository)
//   .githooks/              pre-commit (the siblings' pins, then `ci:quick`), pre-push (warnings,
//                           and a stop for a pin CI could never fetch) and their installer,
//                           installed into the clone when it is not yet
//   .depot/workflows/ci.yml the gate (`ci`) on Depot CI, for every push to Entire
//   .depot/workflows/mirror.yml   in a repository the baseline mirrors to GitHub: Entire's main and
//                           its release tags pushed to the mirror, on every push of either
//   .agents/siblings        pins the siblings CI builds against (siblings.lock), keeps the pins
//                           on what was tested and pushed, fetches them in CI, and publishes the
//                           bundles of a repository others read
//
// What it checks besides: that Entire records every agent (in a git work tree
// only), and is absent from a standalone one, that no file links a repository on GitHub that lives on Entire, that every
// script checks the CLIs it runs, that a README names them, and that a public
// repository names no private infrastructure.
//
// A standalone repository (listed in workspace/standalone.json) is open source and
// knows nothing of Mountaya. It keeps the same layout, but its manifest lives in
// this repository and what is Mountaya's goes into a file a clone never receives,
// `.claude/settings.local.json`. It lives on GitHub, so Entire is not used there at
// all: no settings, no git hooks, no agent hooks, no plugin. Its committed files carry
// neutral markers and are checked, every one of them, for any reference to Mountaya's tooling
// and any path into a checkout beside it.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  AI,
  ENTIRE_AGENTS,
  ENTIRE_LINK,
  ENTIRE_UNINSTALL,
  entireLeftovers,
  GENERATED,
  GITHUB_FORMER_ORG,
  GITHUB_ORG,
  HOOK_MARK,
  RETIRED_PLUGINS,
  baseline,
  cloneCommand,
  conventionCatalog,
  conventionSkills,
  entireEnableCommand,
  exists,
  gateTasks,
  githubAddresses,
  hookInstalled,
  isGenerated,
  isEntireCommand,
  isGitRepository,
  isStandalone,
  miseTasks,
  onGithub,
  orphanedHooks,
  readerAddress,
  readJson,
  repoKey,
  sq,
  standalone,
  uniq,
} from "./lib/workspace.mjs";

const argv = process.argv.slice(2);
const unknownFlags = argv.filter((arg) => arg.startsWith("--") && !["--check", "--all"].includes(arg));
if (unknownFlags.length > 0) {
  console.error(`unknown flag: ${unknownFlags.join(" ")}`);
  process.exit(2);
}
const CHECK = argv.includes("--check");
const ALL = argv.includes("--all");
const BEGIN = "<!-- mountaya-ai:tooling:begin -->";
const END = "<!-- mountaya-ai:tooling:end -->";
const CONTRIBUTING_BEGIN = "<!-- mountaya-ai:contributing:begin -->";
const CONTRIBUTING_END = "<!-- mountaya-ai:contributing:end -->";
const AGENTS_DIR_BEGIN = "<!-- mountaya-ai:agents-dir:begin -->";
const AGENTS_DIR_END = "<!-- mountaya-ai:agents-dir:end -->";
const IGNORE_BEGIN = "# >>> mountaya-ai: local agent state, rendered by ai/scripts/apply.mjs";
const EDITOR_BEGIN = "# >>> mountaya-ai: editor defaults, rendered by ai/scripts/apply.mjs";
const ATTRIBUTES_BEGIN = "# >>> mountaya-ai: line endings, rendered by ai/scripts/apply.mjs";
const IGNORE_END = "# <<< mountaya-ai";
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

// Marker comments name the generator in a Mountaya repository. In a standalone one
// they name only what the block is, so a contributor never meets the word.
const markers = (repo, name) =>
  isStandalone(repo)
    ? [`<!-- ${name}:begin -->`, `<!-- ${name}:end -->`]
    : [`<!-- mountaya-ai:${name}:begin -->`, `<!-- mountaya-ai:${name}:end -->`];

// What a standalone repository's committed files must never mention: anything
// that only works for someone with access to Mountaya's own setup.
const INTERNAL_TOOLING = [
  /mountaya-ai/i,
  // Under the GitHub organisation's name and its former one, so a leftover is still caught.
  /mountaya(?:app)?\/ai\b/,
  /(^|[\s(`"])\.\.\/ai\b/,
  /@mountaya\b/,
  new RegExp(`github\\.com/(${GITHUB_ORG}|${GITHUB_FORMER_ORG})/(schemas|sdk-[a-z]+)\\b`),
  /entire\.com\/et\/mountaya\b/,
  /\/et\/mountaya\//,
  /apply\.mjs/,
];


const catalog = readJson(path.join(AI, "mcp/servers.json")).servers;

const drift = [];
const problems = [];
const problem = (repo, message) => problems.push(`${path.basename(repo)}/${message}`);
// What the standard asks of a repository but does not yet fail it for: printed, never an exit 1.
// A check starts here while the repositories catch up, then moves to problems.
const warnings = [];
const warn = (repo, message) => warnings.push(`${path.basename(repo)}/${message}`);

function emit(repo, relative, content) {
  const file = path.join(repo, relative);
  const current = exists(file) ? fs.readFileSync(file, "utf8") : null;
  if (current === content) return;
  if (CHECK) {
    drift.push(`${path.basename(repo)}/${relative}`);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  console.log(`  wrote ${relative}`);
}

// Entire and Claude Code both rewrite the JSON files they share with this script,
// each in its own key order. Comparing parsed values keeps a reordering from
// reading as drift, and keeps the two tools from rewriting each other forever.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function remove(repo, relative) {
  const file = path.join(repo, relative);
  if (!exists(file)) return;
  if (CHECK) {
    drift.push(`${path.basename(repo)}/${relative} (must not exist)`);
    return;
  }
  fs.rmSync(file);
  console.log(`  removed ${relative}`);
  if (path.dirname(relative) !== ".") removeEmptyDir(repo, path.dirname(relative));
}

// A folder left with nothing in it, such as `.codex/` once its config.toml is
// removed. Left in place it reads as configuration that is not there.
function removeEmptyDir(repo, relative) {
  const dir = path.join(repo, relative);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() || fs.readdirSync(dir).length > 0) return;
  if (CHECK) {
    drift.push(`${path.basename(repo)}/${relative}/ (empty, must not exist)`);
    return;
  }
  fs.rmdirSync(dir);
  console.log(`  removed empty ${relative}/`);
}

function emitJson(repo, relative, value) {
  const file = path.join(repo, relative);
  if (exists(file) && JSON.stringify(canonical(readJson(file))) === JSON.stringify(canonical(value))) return;
  emit(repo, relative, json(value));
}

// --- MCP servers ---------------------------------------------------------------

// A server the catalog lists is named by `mcp`. A server only one repository
// uses (a vendor's documentation, an internal service) is declared in full by
// that repository's own `mcpServers`, so the public catalog never names it.
function servers(manifest) {
  const own = manifest.mcpServers ?? {};
  for (const name of Object.keys(own)) {
    if (catalog[name]) throw new Error(`MCP server "${name}" is in the catalog: name it in "mcp" instead of declaring it`);
  }
  const names = uniq([...(baseline.mcp ?? []), ...(manifest.mcp ?? []), ...Object.keys(own)]).sort();
  return names.map((name) => {
    const server = own[name] ?? catalog[name];
    if (!server) throw new Error(`unknown MCP server "${name}": add it to mcp/servers.json or declare it in mcpServers`);
    return { name, ...server };
  });
}

// A server marked `claude: "plugin"` reaches Claude Code through a plugin, so it
// stays out of `.mcp.json` and is declared for the other agents only.
const forClaude = (list) => list.filter((server) => server.claude !== "plugin");

function claudeServer(server) {
  if (server.transport === "http") {
    return { type: "http", url: server.url, ...(server.headers ? { headers: server.headers } : {}) };
  }
  return { command: server.command, args: server.args ?? [] };
}

// Cursor expands ${env:NAME}, where Claude Code expands ${NAME}.
function cursorServer(server) {
  if (server.transport === "http") {
    const headers = Object.fromEntries(
      Object.entries(server.headers ?? {}).map(([header, value]) => [header, value.replace(/^\$\{(.+)\}$/, "${env:$1}")]),
    );
    return { url: server.url, ...(server.headers ? { headers } : {}) };
  }
  return { command: server.command, args: server.args ?? [] };
}

function codexToml(list) {
  const lines = [`# ${GENERATED}`, ""];
  for (const server of list) {
    lines.push(`[mcp_servers.${server.name}]`);
    if (server.transport === "http") {
      lines.push(`url = ${JSON.stringify(server.url)}`);
      const env = Object.entries(server.headers ?? {}).map(
        ([header, value]) => `${JSON.stringify(header)} = ${JSON.stringify(value.replace(/^\$\{(.+)\}$/, "$1"))}`,
      );
      if (env.length > 0) lines.push(`env_http_headers = { ${env.join(", ")} }`);
    } else {
      lines.push(`command = ${JSON.stringify(server.command)}`);
      lines.push(`args = ${JSON.stringify(server.args ?? [])}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

// --- Claude Code settings ----------------------------------------------------------

// Plugins are owned outright: the baseline's, the manifest's mountaya plugins
// (`plugins`, by short name) and any other marketplace's (`externalPlugins`, by
// full id). A plugin removed from the manifest therefore leaves the settings
// too, and a plugin installed by hand shows up as drift until it is declared.
function pluginIds(manifest) {
  for (const name of manifest.plugins ?? []) {
    if (name.includes("@")) throw new Error(`manifest plugin "${name}": a plugin from another marketplace goes in "externalPlugins"`);
    if (RETIRED_PLUGINS[name]) {
      throw new Error(`manifest plugin "${name}" was retired: its skills are rendered into the repository now, so name "${RETIRED_PLUGINS[name]}" in "conventions" instead`);
    }
    if (!exists(path.join(AI, "plugins", name, ".claude-plugin/plugin.json"))) throw new Error(`manifest plugin "${name}" is not in ai/plugins/`);
  }
  return uniq([
    ...baseline.plugins,
    ...(manifest.plugins ?? []).map((name) => `${name}@mountaya`),
    ...(manifest.externalPlugins ?? []),
  ]);
}

function marketplaces(manifest) {
  const sources = Object.fromEntries(
    Object.entries(baseline.marketplaces)
      .filter(([, marketplace]) => marketplace.source)
      .map(([name, marketplace]) => [name, { source: marketplace.source }]),
  );
  for (const [name, source] of Object.entries(manifest.marketplaces ?? {})) sources[name] = { source };
  return sources;
}

// A standalone repository commits only what any contributor's agent can use: the
// permissions its own commands need. It never holds Entire's hooks, committed or not:
// Entire is not used there.
function publicSettings(repo, manifest) {
  const relative = ".claude/settings.json";
  const file = path.join(repo, relative);
  const current = exists(file) ? readJson(file) : {};
  const hooks = withoutEntireHooks(current.hooks);
  const allow = manifest.public?.allow ?? [];
  const deny = manifest.public?.deny ?? [];
  if (allow.length === 0 && deny.length === 0 && !hooks) {
    remove(repo, relative);
    return;
  }
  emitJson(repo, relative, {
    $schema: "https://json.schemastore.org/claude-code-settings.json",
    ...(hooks ? { hooks } : {}),
    permissions: { ...(deny.length > 0 ? { deny } : {}), ...(allow.length > 0 ? { allow } : {}) },
  });
}

const isEntireHook = (entry) => (entry.hooks ?? []).some((hook) => isEntireCommand(hook.command));

// Brain's hooks for Claude Code, as `entire brain setup` wires them (baseline `entire.brainHooks`).
// A repository whose Brain was set up before a hook existed lacks it, so each is added where no
// hook of Brain's for the same moment is there yet. One that is there is Brain's, and left as found.
function withBrainHooks(hooks) {
  const next = { ...hooks };
  for (const [event, entries] of Object.entries(baseline.entire.brainHooks.claude)) {
    for (const entry of entries) {
      const mark = entry.hooks[0].command.match(/hook [a-z-]+/)[0];
      const present = (next[event] ?? []).some((current) => (current.hooks ?? []).some((hook) => (hook.command ?? "").includes(mark)));
      if (!present) next[event] = [...(next[event] ?? []), entry];
    }
  }
  return next;
}

function withoutEntireHooks(hooks) {
  if (!hooks) return undefined;
  const kept = Object.fromEntries(
    Object.entries(hooks)
      .map(([event, entries]) => [event, entries.filter((entry) => !isEntireHook(entry))])
      .filter(([, entries]) => entries.length > 0),
  );
  return Object.keys(kept).length > 0 ? kept : undefined;
}

// The marketplace Entire's own Claude Code plugin comes from.
const ENTIRE_MARKETPLACE = "entire-skills";

function settings(repo, manifest, list) {
  const standaloneRepo = isStandalone(repo);
  const relative = standaloneRepo ? ".claude/settings.local.json" : ".claude/settings.json";
  const file = path.join(repo, relative);
  const current = exists(file) ? readJson(file) : {};
  // A standalone repository keeps no Entire hook, even in the overlay: Entire is not used there.
  if (standaloneRepo) current.hooks = withoutEntireHooks(current.hooks);
  const {
    $schema: _schema,
    model: _model,
    effortLevel: _effort,
    autoCompactWindow: _window,
    extraKnownMarketplaces: _marketplaces,
    enabledPlugins: _plugins,
    enabledMcpjsonServers: _mcp,
    hooks,
    permissions,
    ...rest
  } = current;
  // Nor Entire's plugin, whose skills read the checkpoints a standalone repository never has.
  const known = Object.fromEntries(
    Object.entries(marketplaces(manifest)).filter(([name]) => !(standaloneRepo && name === ENTIRE_MARKETPLACE)),
  );
  const plugins = pluginIds(manifest).filter((id) => !(standaloneRepo && id.endsWith(`@${ENTIRE_MARKETPLACE}`)));
  const enabled = forClaude(list).filter((server) => !server.optional).map((server) => server.name);
  const { defaultMode: _mode, deny: _deny, allow: _allow, additionalDirectories: _directories, ...otherPermissions } = permissions ?? {};
  // The checkouts beside this one a session started here may work in (\`cd ../<repo>\` stays there),
  // so Entire records the session in each one it changes. A standalone repository names none.
  const directories = standaloneRepo ? [] : (manifest.additionalDirectories ?? []);
  for (const directory of directories) {
    if (typeof directory !== "string" || !/^\.\.\/[A-Za-z0-9._-]+$/.test(directory)) {
      problem(repo, `.agents/manifest.json: additionalDirectories names ${JSON.stringify(directory)}: each entry is a checkout beside this one, ../<repo>`);
    }
  }

  const next = {
    $schema: "https://json.schemastore.org/claude-code-settings.json",
    model: baseline.claude.model,
    effortLevel: baseline.claude.effortLevel,
    ...(baseline.claude.autoCompactWindow ? { autoCompactWindow: baseline.claude.autoCompactWindow } : {}),
    ...(Object.keys(known).length > 0 ? { extraKnownMarketplaces: known } : {}),
    enabledPlugins: Object.fromEntries(plugins.map((id) => [id, true])),
    ...(enabled.length > 0 ? { enabledMcpjsonServers: enabled } : {}),
    // Brain's hooks belong to a repository that records with Entire; a standalone one has none.
    ...(standaloneRepo ? (hooks ? { hooks } : {}) : { hooks: withBrainHooks(hooks) }),
    permissions: {
      defaultMode: baseline.claude.defaultMode,
      ...(directories.length > 0 ? { additionalDirectories: directories } : {}),
      ...otherPermissions,
      deny: uniq([...baseline.permissions.deny, ...(manifest.permissions?.deny ?? [])]),
      allow: uniq([
        ...baseline.permissions.allow,
        ...(manifest.permissions?.allow ?? []),
        ...forClaude(list).flatMap((server) => server.allow ?? []),
        // The overlay is also where a maintainer's own "always allow" answers land.
        ...(standaloneRepo ? (_allow ?? []) : []),
      ]),
    },
    ...rest,
  };
  emitJson(repo, relative, next);
}

// --- Rules and skills --------------------------------------------------------------

function link(repo, relative, target) {
  const file = path.join(repo, relative);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) {
    if (fs.readlinkSync(file) === target) return;
    if (!CHECK) fs.unlinkSync(file);
  } else if (stat) {
    problem(repo, `${relative} is a real ${stat.isDirectory() ? "directory" : "file"}: move it to ${path.normalize(path.join(path.dirname(relative), target))} first`);
    return;
  }
  if (CHECK) {
    drift.push(`${path.basename(repo)}/${relative} (symlink)`);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.symlinkSync(target, file);
  console.log(`  linked ${relative} -> ${target}`);
}

// A link this script made whose target has since been deleted. Left in place it
// is a skill or a rule directory that no longer resolves, and nothing reports it.
function prune(repo, relative, prefix) {
  const file = path.join(repo, relative);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isSymbolicLink() || !fs.readlinkSync(file).startsWith(prefix) || exists(file)) return;
  if (CHECK) {
    drift.push(`${path.basename(repo)}/${relative} (dangling symlink)`);
    return;
  }
  fs.unlinkSync(file);
  console.log(`  removed dangling ${relative}`);
}

// A skill another repository owns is linked into this one rather than copied, so
// the two can never disagree. The link is relative, so it resolves wherever the
// two checkouts sit side by side.
function linkedSkills(repo, manifest) {
  const wanted = manifest.linkedSkills ?? {};
  for (const [name, target] of Object.entries(wanted)) {
    const relative = path.relative(path.join(repo, ".agents/skills"), path.resolve(repo, target));
    link(repo, `.agents/skills/${name}`, relative);
    if (!exists(path.join(repo, ".agents/skills", name, "SKILL.md"))) {
      problem(repo, `.agents/skills/${name} links to ${target}, which has no SKILL.md: check that repository out beside this one`);
    }
  }
  // A link the manifest no longer names, such as one left by a skill renamed where it lives. Only
  // links are taken out: a real folder here is a skill of this repository's own.
  const skills = path.join(repo, ".agents/skills");
  if (!exists(skills)) return;
  for (const entry of fs.readdirSync(skills, { withFileTypes: true })) {
    if (!entry.isSymbolicLink() || Object.hasOwn(wanted, entry.name)) continue;
    if (CHECK) {
      drift.push(`${path.basename(repo)}/.agents/skills/${entry.name} (a link the manifest no longer names)`);
      continue;
    }
    fs.unlinkSync(path.join(skills, entry.name));
    console.log(`  removed .agents/skills/${entry.name}, a link the manifest no longer names`);
  }
}

// --- Conventions ---------------------------------------------------------------------

// The files under a directory, relative to it, in a stable order.
function filesUnder(dir) {
  const walk = (current) =>
    fs.readdirSync(current, { withFileTypes: true }).flatMap((entry) => {
      const file = path.join(current, entry.name);
      return entry.isDirectory() ? walk(file) : entry.isFile() ? [path.relative(dir, file)] : [];
    });
  return exists(dir) ? walk(dir).sort() : [];
}

function removeTree(repo, relative) {
  const dir = path.join(repo, relative);
  if (!exists(dir)) return;
  if (CHECK) {
    drift.push(`${path.basename(repo)}/${relative}/ (must not exist)`);
    return;
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`  removed ${relative}/`);
}

// The line a rendered SKILL.md carries after its frontmatter, so whoever opens the copy knows
// where to change it. Frontmatter must stay first: a loader reads the file from its first line.
const renderedMark = (skill) => `<!-- Rendered from mountaya/ai, conventions/${skill.language}/${skill.name}/. Edit it there and run \`node ../ai/scripts/apply.mjs\`. -->`;

function renderSkillFile(skill, relative) {
  const text = fs.readFileSync(path.join(skill.dir, relative), "utf8");
  if (relative !== "SKILL.md") return text;
  const end = text.indexOf("\n---\n", 4);
  if (!text.startsWith("---\n") || end < 0) throw new Error(`ai/conventions/${skill.language}/${skill.name}/SKILL.md has no frontmatter`);
  const head = text.slice(0, end + 5);
  return `${head}\n${renderedMark(skill)}\n${text.slice(end + 5).replace(/^\n/, "")}`;
}

// The language conventions a manifest names (`conventions`), copied from ai/conventions into
// .agents/skills/, where Claude Code (through .claude/skills), Codex and Cursor all read them. A
// copy, not a link: a public repository is cloned alone, by people with no ai beside it. A skill
// of a language the manifest no longer names, and a file its source no longer has, are removed.
function conventions(repo, manifest) {
  const languages = manifest.conventions ?? [];
  if (!Array.isArray(languages)) throw new Error('manifest "conventions" must be a list of languages, as ai/conventions names them');
  const catalog = conventionCatalog();
  const known = uniq(catalog.map((skill) => skill.language));
  for (const language of languages) {
    if (!known.includes(language)) problem(repo, `.agents/manifest.json: conventions names "${language}", which ai/conventions does not hold (${known.join(", ")})`);
  }
  if (isStandalone(repo) && languages.length > 0) problem(repo, "a standalone repository renders no conventions: they name Mountaya's tooling");
  const wanted = isStandalone(repo) ? [] : conventionSkills(manifest);
  for (const skill of catalog) {
    const relative = `.agents/skills/${skill.name}`;
    if (!wanted.some((one) => one.name === skill.name)) {
      if (!fs.lstatSync(path.join(repo, relative), { throwIfNoEntry: false })?.isSymbolicLink()) removeTree(repo, relative);
      continue;
    }
    const sources = filesUnder(skill.dir);
    for (const file of sources) emit(repo, `${relative}/${file}`, renderSkillFile(skill, file));
    for (const file of filesUnder(path.join(repo, relative))) {
      if (!sources.includes(file)) remove(repo, `${relative}/${file}`);
    }
  }
}

function links(repo) {
  prune(repo, ".claude/rules", "../.agents/");
  const linked = path.join(repo, ".claude/skills");
  if (exists(linked)) {
    for (const entry of fs.readdirSync(linked)) prune(repo, `.claude/skills/${entry}`, "../../.agents/skills/");
  }
  if (exists(path.join(repo, ".agents/rules"))) link(repo, ".claude/rules", "../.agents/rules");
  const skills = path.join(repo, ".agents/skills");
  if (!exists(skills)) return;
  for (const entry of fs.readdirSync(skills, { withFileTypes: true })) {
    if (entry.isDirectory() || entry.isSymbolicLink()) link(repo, `.claude/skills/${entry.name}`, `../../.agents/skills/${entry.name}`);
  }
}

function frontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  return match ? match[1] : null;
}

// The skills of a repository, by where each comes from: its own, rendered from ai's conventions,
// vendored from a third party (skills-lock.json), or linked from a sibling (linkedSkills).
function skillKinds(repo, manifest) {
  const lock = path.join(repo, "skills-lock.json");
  const vendored = exists(lock) ? Object.keys(readJson(lock).skills ?? {}).sort() : [];
  const linked = Object.keys(manifest.linkedSkills ?? {}).sort();
  const rendered = isStandalone(repo) ? [] : conventionSkills(manifest).map((skill) => skill.name);
  const skills = path.join(repo, ".agents/skills");
  const own = exists(skills)
    ? fs
        .readdirSync(skills)
        .filter((name) => ![...vendored, ...linked, ...rendered].includes(name) && exists(path.join(skills, name, "SKILL.md")))
        .sort()
    : [];
  return { own, rendered, vendored, linked };
}

// The prefix every skill a Mountaya repository writes itself carries, so a reader tells ours from
// a vendored one at a glance. A repository may keep its own (`skillPrefix`); a standalone one has none.
const skillPrefix = (repo, manifest) => (isStandalone(repo) ? null : (manifest.skillPrefix ?? "mountaya-"));
const SKILL_LINES = 500;

// What the loaders need from a rule or a skill, checked here because a mistake
// in either fails silently: a rule with no `paths:` loads on every task, and a
// skill whose name differs from its directory is not found by its name.
function checkRulesAndSkills(repo, manifest) {
  const rules = path.join(repo, ".agents/rules");
  if (exists(rules)) {
    for (const name of fs.readdirSync(rules).filter((file) => file.endsWith(".md"))) {
      const head = frontmatter(fs.readFileSync(path.join(rules, name), "utf8"));
      if (!head || !/^paths:/m.test(head)) problem(repo, `.agents/rules/${name} has no \`paths:\` frontmatter, so Claude Code would load it on every task`);
    }
  }
  const skills = path.join(repo, ".agents/skills");
  const kinds = skillKinds(repo, manifest);
  for (const name of kinds.vendored) {
    if (!exists(path.join(skills, name, "SKILL.md"))) problem(repo, `skills-lock.json pins "${name}", which is not in .agents/skills/`);
  }
  if (exists(skills)) {
    for (const name of fs.readdirSync(skills)) {
      const file = path.join(skills, name, "SKILL.md");
      if (!exists(file)) continue;
      const text = fs.readFileSync(file, "utf8");
      const head = frontmatter(text);
      const declared = head && /^name:\s*["']?([\w-]+)/m.exec(head)?.[1];
      if (declared !== name) problem(repo, `.agents/skills/${name}/SKILL.md declares name "${declared ?? ""}": it must equal its directory`);
      if (!head || !/^description:/m.test(head)) problem(repo, `.agents/skills/${name}/SKILL.md has no description, so no agent can tell when to use it`);
    }
  }
  const prefix = skillPrefix(repo, manifest);
  for (const name of kinds.own) {
    if (prefix && !name.startsWith(prefix)) warn(repo, `.agents/skills/${name}: a skill this repository writes is named ${prefix}<name>, so it reads as ours beside a vendored one`);
    const lines = fs.readFileSync(path.join(skills, name, "SKILL.md"), "utf8").split("\n").length;
    if (lines > SKILL_LINES) warn(repo, `.agents/skills/${name}/SKILL.md is ${lines} lines: keep it under ${SKILL_LINES} and move the detail into references/ beside it`);
  }
  if (!isStandalone(repo) && !exists(path.join(repo, "REVIEW.md"))) {
    warn(repo, "REVIEW.md is missing: a reviewer reads it for what a failure looks like in this repository");
  }
}

// Prose that sends a reader to `.claude/rules/x.md` keeps working through the
// symlink in Claude Code and nowhere else. The path every agent can read is the
// one under `.agents/`.
function checkPaths(repo, manifest) {
  for (const name of ["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "README.md"]) {
    const file = path.join(repo, name);
    if (!exists(file)) continue;
    fs.readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (line.includes("<!-- rtk-instructions")) {
          problem(repo, `${name}:${index + 1} carries the block \`rtk init\` writes: rtk is a user-level tool, described once in the tooling block`);
        }
        if (/\.claude\/(rules|skills)\/[\w-]/.test(line)) {
          problem(repo, `${name}:${index + 1} points into .claude/rules or .claude/skills: name the file under .agents/ instead`);
        }
      });
  }
  checkSkillNames(repo, manifest);
}

// A skill renamed to carry its prefix is still sent for by its old name wherever prose says
// `old-name`, and an agent told to read a skill that does not exist reads none. The old names are
// the repository's own skills without their prefix, so nothing here lists them.
function checkSkillNames(repo, manifest) {
  const prefix = skillPrefix(repo, manifest);
  if (!prefix) return;
  const kinds = skillKinds(repo, manifest);
  const current = new Set([...kinds.own, ...kinds.rendered, ...kinds.vendored, ...kinds.linked]);
  const old = [...kinds.own, ...kinds.rendered]
    .filter((name) => name.startsWith(prefix))
    .map((name) => ({ name, former: name.slice(prefix.length) }))
    .filter(({ former }) => former && !current.has(former));
  if (old.length === 0) return;
  const markdown = (dir) => filesUnder(path.join(repo, dir)).filter((file) => file.endsWith(".md")).map((file) => path.join(dir, file));
  const files = [
    ...["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "README.md", "REVIEW.md"].filter((name) => exists(path.join(repo, name))),
    ...markdown(".agents/rules"),
    ...markdown(".claude/agents"),
    ...kinds.own.flatMap((name) => markdown(`.agents/skills/${name}`)),
  ];
  // A one-word former name (`migrate`, `build`) is also an image, a command or a task, so it is
  // read as the skill only on a line that says "skill"; a hyphenated one is the skill wherever it is.
  const namesSkill = (line, former) =>
    line.includes(`\`${former}\``) && (former.includes("-") || /\bskills?\b/i.test(line));
  for (const relative of files) {
    fs.readFileSync(path.join(repo, relative), "utf8")
      .split("\n")
      .forEach((line, index) => {
        for (const { name, former } of old) {
          if (namesSkill(line, former)) warn(repo, `${relative}:${index + 1} names the skill \`${former}\`, which is \`${name}\` now`);
        }
      });
  }
}

// --- Marked blocks -------------------------------------------------------------------

// Replaces the one block between `begin` and `end`, or adds it when neither
// marker is there: at the end, or at the start where what follows must be able to
// override it (an .editorconfig section, a .gitattributes line). Anything else (a
// marker twice, an end before its begin) is a hand edit gone wrong, and guessing
// which text is the block would delete what sits beside it.
function replaceBlock(repo, relative, current, block, begin, end, { prepend = false } = {}) {
  const begins = current.split(begin).length - 1;
  const ends = current.split(end).length - 1;
  const start = current.indexOf(begin);
  const stop = current.indexOf(end, start);
  if ((begins !== 0 || ends !== 0) && (begins !== 1 || ends !== 1 || stop < start)) {
    problem(repo, `${relative}: its mountaya-ai markers must be exactly one begin followed by one end`);
    return null;
  }
  if (begins === 1) return current.slice(0, start) + block + current.slice(stop + end.length);
  if (!prepend) return `${current.trimEnd()}\n\n${block}\n`;
  return current.trim() === "" ? `${block}\n` : `${block}\n\n${current.trim()}\n`;
}

function toolingBlock(repo, manifest, list) {
  const cell = (text) => text.replaceAll("|", "\\|");
  const required = baseline.tools.filter((tool) => tool.required).map((tool) => `\`${tool.name}\``);
  const rendered = conventionSkills(manifest).map((skill) => `\`${skill.name}\``);
  const lines = [
    BEGIN,
    `<!-- ${GENERATED} -->`,
    "",
    "## Agent tooling",
    "",
    `${required.join(" and ")} are required; \`CONTRIBUTING.md\` says how to install them and what else helps. \`sh .agents/setup --check\` reports what is missing (running it without \`--check\` is the person's).`,
    "",
    ...(hasSkills(repo) || rendered.length > 0
      ? [
          `- **Skills** are in \`.agents/skills/\`, where Codex and Cursor read them and Claude Code reads them through \`.claude/skills/\`.${rendered.length > 0 ? ` ${rendered.join(", ")} ${rendered.length > 1 ? "are" : "is"} rendered from mountaya/ai's \`conventions/\`: change ${rendered.length > 1 ? "them" : "it"} there, never here.` : ""}`,
        ]
      : []),
    "- **Code structure:** `entire graph query --profile full \"<the task in one sentence>\"` finds the code for a task, and `entire graph impact --symbol <name>` shows what a change to a symbol reaches, before you search by hand.",
    "",
  ];
  if (list.length > 0) {
    lines.push(
      "### MCP servers",
      "",
      "Declared in `.mcp.json` (Claude Code), `.cursor/mcp.json` (Cursor) and `.codex/config.toml` (Codex). An optional server is declared for Claude Code only, which leaves it off until you approve it.",
      "",
      "| Server | Purpose | Authentication |",
      "| --- | --- | --- |",
      ...list.map((server) => `| \`${server.name}\`${server.optional ? " (optional)" : ""} | ${cell(server.purpose)} | ${cell(server.auth)} |`),
      "",
    );
  }
  // Brain counts a repository's agents as told about it when AGENTS.md carries its marker, so this
  // section is rendered inside it, and the guide \`entire brain setup\` writes there is taken out
  // again (withoutEntireAgentBlock).
  lines.push(ENTIRE_AGENT_BEGIN, "### Memory of past work", "", ...baseline.memory.map((line) => `- ${line}`), ENTIRE_AGENT_END, "");
  const part = partialCi(manifest);
  lines.push(
    "### Review and CI",
    "",
    "- Before you report a change done, run `sh .agents/siblings gate`. It runs the quick gate (`mise run ci:quick`) of every repository checked out beside this one that the change reaches, one at a time, with the render check of each one ai renders where ai changed and `mise run generate:check` where a sibling it reads changed; `sh .agents/siblings impact` lists them first, and why. A change to ai or schemas is done once every repository it reaches passes.",
    ...(gateTasks(repo).ci
      ? [
          manifest.runner === "none"
            ? "- Pre-commit runs formatting and linting (`mise run ci:quick`). No CI runner can build this repository, so the gate (`mise run ci`: tests and the build) runs where you work: run it yourself before you report a change done."
            : part
              ? `- CI runs on Depot for every push to Entire (\`.depot/workflows/ci.yml\`): ${jobRuns(part)}, part of the gate, as one job, a check on the commit. The whole gate, \`mise run ci\` (tests and the build), runs only where you work. Pre-commit runs formatting and linting (\`mise run ci:quick\`). Run the gate yourself before you report a change done. \`depot ci run list\` and \`depot ci logs <run>\` read CI's runs, and \`depot ci run --workflow .depot/workflows/ci.yml\` runs CI's part on your uncommitted changes, with the Depot CLI \`mise.toml\` pins (an older one finds no repository behind an \`entire://\` remote).`
              : `- CI runs on Depot for every push to Entire (\`.depot/workflows/ci.yml\`): the gate, \`mise run ci\` (tests and the build)${splitGate(manifest)}, each job a check on the commit. Pre-commit runs formatting and linting (\`mise run ci:quick\`). Run the gate yourself before you report a change done. \`depot ci run list\` and \`depot ci logs <run>\` read CI's runs, and \`depot ci run --workflow .depot/workflows/ci.yml\` runs CI's own gate on your uncommitted changes, with the Depot CLI \`mise.toml\` pins (an older one finds no repository behind an \`entire://\` remote).`,
        ]
      : []),
    ...((manifest.siblings ?? []).length > 0
      ? [
          manifest.runner === "none"
            ? "- The gate reads each sibling as it is checked out beside this one, and nothing checks one out at a pin. Pre-commit records each sibling's commit in `siblings.lock`, and stops while a sibling has uncommitted work or a HEAD no remote branch holds; `CONTRIBUTING.md` says the rest, and `sh .agents/siblings status` shows the pins."
            : "- CI builds against the sibling commits `siblings.lock` pins. Pre-commit pins each sibling whose HEAD moved forward, and stops while a sibling has uncommitted work or a HEAD no remote branch holds, so a sibling's change is pushed before the commit that needs it; `CONTRIBUTING.md` says the rest, and `sh .agents/siblings status` shows the pins.",
        ]
      : []),
    ...(publishesBundles(repo) ? ["- Every push publishes its commit as a git bundle, which the repositories that read this one fetch in CI (`sh .agents/siblings publish`, in CI only)."] : []),
    ...(mirrored(repo)
      ? [
          `- A release of this repository runs with the rest of the workspace's, from ../${baseline.release.hub} (\`mise run release\`), and is a person's. \`mise run version <X.Y.Z>\` writes it into the files, and an agent may run it;${miseTasks(repo).has("ci:local") ? " \`mise run ci:local\` is the part of the gate CI cannot run, which the release runs on the commit it tags;" : ""} \`mise run release <X.Y.Z>\` tags the pushed commit CI passed, publishes what a registry lacks and waits for the mirror, and run again it resumes where it stopped.`,
          `- Every push of \`main\` and of a release tag (${manifest.mirror.tags.map((pattern) => `\`${pattern}\``).join(", ")}) also reaches the read-only public mirror, ${mirrorUrl(path.basename(repo))}, which Depot CI pushes (\`.depot/workflows/mirror.yml\`); where it cannot, a person runs \`bash .agents/mirror\` from a clone, and nothing else writes it. Published metadata and links for readers name the mirror; contributors clone, push and review here.`,
        ]
      : []),
    ...(gateTasks(repo).deploy
      ? ["- A push of `main` ships it from CI once the gate passes (`.depot/workflows/ship.yml`, which runs `mise run deploy`). Shipping is a person's: never run `mise run deploy`, `depot ci dispatch` or a re-run yourself."]
      : []),
    "- Review happens on Entire trails. Read one with `entire trail show <number>` and answer its findings with `entire trail finding` (the `address-findings` skill). Creating, approving and merging a trail is the person's.",
    "- Entire's repository, trail, login and setup commands are the person's too: suggest them, never run them.",
    "",
  );
  lines.push(
    `Claude Code runs \`${baseline.claude.model}\` at effort \`${baseline.claude.effortLevel}\` with the plugins ${pluginIds(manifest).map((id) => `\`${id}\``).join(", ")}, all set in \`.claude/settings.json\`. Entire's own skills (search, recall, explain, review, address-findings) come with \`entire@entire-skills\` there, and \`.agents/setup\` installs them for Codex and Cursor.`,
    "",
    END,
  );
  return lines.join("\n");
}

// `entire brain setup` and `entire graph setup` write their own agent guide into
// AGENTS.md and CLAUDE.md between these markers. The tooling block already
// says what it says, and two guides that each tell an
// agent to ask them first produce an agent that follows neither, so the block is
// taken out again. The tooling block's own memory section stands between the same
// markers, which is what tells Brain the repository's agents know of it; it is
// rendered again whole.
const ENTIRE_AGENT_BEGIN = "<!-- entire-agent:begin -->";
const ENTIRE_AGENT_END = "<!-- entire-agent:end -->";
function withoutEntireAgentBlock(text) {
  if (!text.includes(ENTIRE_AGENT_BEGIN)) return text;
  const kept = text.replace(/\n*<!-- entire-agent:begin -->[\s\S]*?<!-- entire-agent:end -->\n*/g, "\n\n").trim();
  return kept.length > 0 ? `${kept}\n` : "";
}

function agentsFile(repo, manifest, list) {
  const file = path.join(repo, "AGENTS.md");
  if (!exists(file)) {
    problem(repo, "AGENTS.md is missing: every repository needs one");
    return;
  }
  const current = withoutEntireAgentBlock(fs.readFileSync(file, "utf8"));
  // The tooling block describes Mountaya's tools; a standalone repository has none.
  if (isStandalone(repo)) {
    emit(repo, "AGENTS.md", current);
    return;
  }
  const next = replaceBlock(repo, "AGENTS.md", current, toolingBlock(repo, manifest, list), BEGIN, END);
  if (next !== null) emit(repo, "AGENTS.md", next);
}

// CLAUDE.md exists so Claude Code finds AGENTS.md: everything shared lives there.
function claudeFile(repo) {
  const file = path.join(repo, "CLAUDE.md");
  const current = exists(file) ? withoutEntireAgentBlock(fs.readFileSync(file, "utf8")) : "";
  if (current === "") {
    emit(repo, "CLAUDE.md", "@AGENTS.md\n");
    return;
  }
  emit(repo, "CLAUDE.md", current);
  if (current.split("\n")[0].trim() !== "@AGENTS.md") {
    problem(repo, 'CLAUDE.md must start with "@AGENTS.md": AGENTS.md is the entry point every agent reads');
  }
}

const hasSkills = (repo) => exists(path.join(repo, ".agents/skills")) && fs.readdirSync(path.join(repo, ".agents/skills")).length > 0;

function standaloneContributingBlock(repo) {
  const [begin, end] = markers(repo, "ai-agents");
  const skills = hasSkills(repo);
  const lines = [
    begin,
    "",
    "## Working with an AI agent",
    "",
    "Any coding agent is welcome here. `AGENTS.md` is the entry point for all of them: read it, or have your agent read it, before the first change.",
    "",
    "| Agent | What it picks up from this repository |",
    "| --- | --- |",
    `| Claude Code | \`CLAUDE.md\`, which imports \`AGENTS.md\`${skills ? "; skills under `.claude/skills/`" : ""} |`,
    `| Codex | \`AGENTS.md\`${skills ? ", `.agents/skills/`" : ""} |`,
    `| Cursor | \`AGENTS.md\`${skills ? ", `.agents/skills/`" : ""} |`,
    "| Any other | `AGENTS.md` and `.agents/` |",
    "",
    "Nothing else is needed: no plugin, no MCP server, no account. Personal agent settings go in `.claude/settings.local.json`, which is never committed.",
    "",
  ];
  if (exists(path.join(repo, ".agents/rules"))) {
    lines.push(
      "**Rules by path.** The rule files under `.agents/rules/` load on their own only in Claude Code. With any other agent, read the rule file the \"Rules by path\" table in `AGENTS.md` lists for a path before you change it.",
      "",
    );
  }
  lines.push(end);
  return lines.join("\n");
}

function contributingBlock(repo, manifest, list) {
  if (isStandalone(repo)) return standaloneContributingBlock(repo);
  // Cursor and Codex get a configuration file only when a required server exists.
  const shared = list.some((server) => !server.optional);
  const lines = [
    CONTRIBUTING_BEGIN,
    `<!-- ${GENERATED} -->`,
    "",
    "## Working with an AI agent",
    "",
    "Any coding agent is welcome here. `AGENTS.md` is the entry point for all of them: read it, or have your agent read it, before the first change.",
    "",
    "| Agent | What it picks up from this repository |",
    "| --- | --- |",
    "| Claude Code | `CLAUDE.md`, which imports `AGENTS.md`; `.claude/settings.json` (model, permissions, plugins, MCP servers); rules and skills under `.claude/` |",
    `| Codex | \`AGENTS.md\`; skills under \`.agents/skills/\`; Entire's hooks in \`.codex/hooks.json\`${shared ? "; MCP servers in \`.codex/config.toml\`" : ""} |`,
    `| Cursor | \`AGENTS.md\`; skills under \`.agents/skills/\`; Entire's hooks in \`.cursor/hooks.json\`${shared ? "; MCP servers in \`.cursor/mcp.json\`" : ""} |`,
    "| Any other | `AGENTS.md` and `.agents/` |",
    "",
    "**Getting the code.** Every Mountaya repository lives on Entire. Install the Entire CLI and log in once per machine, clone this repository, and let `.agents/setup` do the rest. It clones what this repository builds against beside it, `mountaya/ai` included, installs the git hooks, turns Entire's recording on for every agent, gives Codex and Cursor Entire's skills, sets Brain up and installs the toolchain. It asks before each step and does only what is missing, so it is also what to run to update; `--check` reports without changing anything.",
    "",
  ];
  const name = path.basename(repo);
  const tasks = gateTasks(repo);
  const hooks = tasks.ci || tasks.quick;
  lines.push(
    "```bash",
    `${baseline.entire.install.brew} && entire login   # once per machine (Linux: ${baseline.entire.install.script})`,
    cloneCommand(name),
    `cd ${name} && sh .agents/setup`,
    "```",
    "",
    `**Tools.** ${baseline.tools.filter((tool) => tool.required).map((tool) => `\`${tool.name}\``).join(" and ")} are required. Every other tool here is optional, and nothing in the repository fails without it.`,
    "",
    "| Tool | What it does here | Install | Without it |",
    "| --- | --- | --- | --- |",
    ...baseline.tools.map((tool) => `| \`${tool.name}\`${tool.required ? " (required)" : ""} | ${tool.purpose.replaceAll("|", "\\|")} | ${tool.install.replaceAll("|", "\\|")} | ${tool.without.replaceAll("|", "\\|")} |`),
    "",
    "`entire brain setup` without `--no-backfill --no-daemon` installs a background service and spends model tokens distilling past sessions: choose that deliberately. `entire brain workspace watch mountaya` keeps every brain of the workspace fresh and spends none.",
    "",
  );
  const part = partialCi(manifest);
  if (hooks) {
    const ci = tasks.ci && manifest.runner !== "none";
    const parts = [
      ci
        ? part
          ? `**CI runs on Depot.** Every push to Entire runs ${jobRuns(part)}, part of the gate, on Depot CI, and its job shows as a check on the commit in Entire. Run \`depot login\` once, and \`depot ci run list\` and \`depot ci logs <run>\` read its runs from your terminal; \`depot ci run --workflow .depot/workflows/ci.yml\`, with the Depot CLI \`mise.toml\` pins, runs it on your uncommitted changes, without a push. The whole gate, \`mise run ci\` (tests and the build), runs only where you work: run it before you push.`
          : `**CI runs on Depot.** Every push to Entire runs the gate, \`mise run ci\` (tests and the build), on Depot CI${splitGate(manifest)}, and each job shows as a check on the commit in Entire. Run \`depot login\` once, and \`depot ci run list\` and \`depot ci logs <run>\` read its runs from your terminal; \`depot ci run --workflow .depot/workflows/ci.yml\`, with the Depot CLI \`mise.toml\` pins, runs it on your uncommitted changes, without a push.`
        : "**The gate runs where you work.** No CI runner can build this repository, so run `mise run ci` (tests and the build) before you push.",
      ...((manifest.siblings ?? []).length > 0
        ? [
            manifest.runner === "none"
              ? "The gate reads the repositories beside this one as they are checked out, and nothing checks one out at a pin: `pre-commit` stops while any of them has uncommitted or untracked files or a HEAD no remote branch holds, naming each one, then records in `siblings.lock` the commit of each sibling whose HEAD moved forward and stages it, stops on a sibling behind or diverged from its pin, and keeps the pins of a commit that changes the lock itself or concludes a merge (`SIBLINGS_ALLOW_DRIFT=<name> git commit` leaves a pin where it is, never past uncommitted or unpushed work); `pre-push` stops a push whose pin no remote branch holds, `sh .agents/siblings check` checks that the lock names exactly the manifest's siblings, and `sh .agents/siblings at-pins`, which a release runs before it tags, stops unless every sibling is checked out, clean and at its pin."
              : "CI builds against the commits of the repositories beside this one that `siblings.lock` pins, fetched as the bundles each sibling's own CI publishes on every push. `pre-commit` keeps the lock on what you tested: it stops while any sibling checked out beside this one has uncommitted or untracked files or a commit not yet pushed (any branch will do), naming each one, then pins each sibling whose HEAD moved forward and stages `siblings.lock`, and stops on a HEAD behind or diverged from its pin. A commit that changes `siblings.lock` itself, such as a rollback, or concludes a merge keeps the pins it sets, and `SIBLINGS_ALLOW_DRIFT=<name> git commit` leaves a pin where it is, never past uncommitted or unpushed work. `pre-push` stops a push whose commit carries no `siblings.lock`, or whose pin no remote branch holds or its sibling's CI never ran on, and `sh .agents/siblings status` shows where each pin stands. A release runs `sh .agents/siblings at-pins` before it tags, which stops unless every sibling is checked out, clean and at its pin, so the release tags what CI tested. A pin may name an unreleased commit on any branch.",
          ]
        : []),
      ...(publishesBundles(repo) ? ["Every push publishes its commit as a git bundle, which the repositories that read this one fetch in CI: a commit can be pinned there once its run has passed its publish step."] : []),
      ...(mirrored(repo)
        ? [`A push of \`main\` or of a release tag also reaches the read-only public mirror on GitHub, ${mirrorUrl(name)}, from Depot CI: the mirror takes no change of its own, so clone, push and open trails here.`]
        : []),
      ...(tasks.quick ? ["`pre-commit` runs `mise run ci:quick`: formatting and linting, and `git commit --no-verify` skips it."] : []),
      ...(tasks.deploy ? ["A push of `main` ships it once the gate passes, and a trail merged on entire.com ships the same way."] : []),
      ...((manifest.pushWarnings ?? []).length > 0
        ? ["`pre-push` warns, in orange, when a push to `main`, from whichever local branch, carries something that ships without waiting for you, and says what to do; a warning never stops the push."]
        : []),
    ];
    lines.push(parts.join(" "), "");
  }
  lines.push(
    manifest.runner === "none"
      ? "**Review happens on trails.** Push a branch and open a trail with `entire trail create --branch <branch>`; `entire review` runs a multi-agent review of the branch first, if you want one. Merge on entire.com or by merging into `main` and pushing it. Nothing runs the gate after a push, so run `mise run ci` on what you merge before you merge it."
      : part
        ? "**Review happens on trails.** Push a branch and open a trail with `entire trail create --branch <branch>`; `entire review` runs a multi-agent review of the branch first, if you want one. Merge on entire.com or by merging into `main` and pushing it. CI runs only part of the gate either way, so run `mise run ci` on what you merge before you merge it."
        : "**Review happens on trails.** Push a branch and open a trail with `entire trail create --branch <branch>`; `entire review` runs a multi-agent review of the branch first, if you want one. Merge on entire.com or by merging into `main` and pushing it: CI runs the gate either way.",
    "",
  );
  if (Object.keys(manifest.linkedSkills ?? {}).length > 0) {
    const named = Object.entries(manifest.linkedSkills).map(([name, target]) => `\`${name}\` (${path.dirname(target)})`);
    lines.push(`**Skills from a sibling repository.** ${named.join(", ")} ${named.length > 1 ? "are" : "is"} linked, not copied: check that repository out beside this one.`, "");
  }
  if (exists(path.join(repo, ".agents/rules"))) {
    lines.push(
      "**Rules by path.** The rule files under `.agents/rules/` load on their own only in Claude Code. With any other agent, read the rule file the \"Rules by path\" table in `AGENTS.md` lists for a path before you change it.",
      "",
    );
  }
  const rendered = [
    ".claude/settings.json",
    ...(forClaude(list).length > 0 ? [".mcp.json"] : []),
    ...(shared ? [".cursor/mcp.json", ".codex/config.toml"] : []),
    ...(hooks ? [".githooks/"] : []),
    ...(tasks.ci && manifest.runner !== "none" ? [".depot/workflows/ci.yml"] : []),
    ...(mirrored(repo) ? [".depot/workflows/mirror.yml", ".agents/mirror"] : []),
    ...((manifest.siblings ?? []).length > 0 || publishesBundles(repo) ? [".agents/siblings"] : []),
    ".agents/setup",
  ].map((file) => `\`${file}\``);
  lines.push(
    "**Rules every agent follows here.**",
    "",
    "- Git is read-only for an agent: it reads diffs, logs and status, and a person commits and pushes.",
    "- Entire's repository, trail, login and setup commands are yours. An agent reads trails, checkpoints and Brain, answers trail findings and records facts with `entire brain remember`; it suggests everything else.",
    `- ${rendered.slice(0, -1).join(", ")} and ${rendered.at(-1)} are rendered from \`.agents/manifest.json\`. Change the manifest and run \`node ../ai/scripts/apply.mjs\`, never the files themselves.`,
    "- Personal settings go in `.claude/settings.local.json`, which is never committed.",
    "",
  );
  if (list.length > 0) {
    lines.push("**MCP servers** this repository declares, and how to authenticate each, are listed in `AGENTS.md`.", "");
  }
  lines.push(
    baseline.entire.pushSessions
      ? "**Recorded sessions.** Entire records your agent sessions as checkpoints and pushes them with your commits, where everyone who can read this repository can read them: that is what lets `entire search`, `entire experts` and a trail's resume work from any machine. Secrets and personal data are redacted on a best-effort basis. To keep yours on your machine, run `entire configure --local --skip-push-sessions` once."
      : "**Recorded sessions.** Entire records your agent sessions as checkpoints on your machine. Until the first release they are not pushed (`push_sessions: false`), so nothing recorded before it reaches a remote; after it, they will be pushed with your commits, where everyone who can read this repository can read them.",
    "",
    CONTRIBUTING_END,
  );
  return lines.join("\n");
}

function contributingFile(repo, manifest, list) {
  const file = path.join(repo, "CONTRIBUTING.md");
  const current = exists(file)
    ? fs.readFileSync(file, "utf8")
    : "# Contributing\n\nThe commands to build and test, and the rules a change follows, are in `AGENTS.md`.\n";
  const [begin, end] = isStandalone(repo) ? markers(repo, "ai-agents") : [CONTRIBUTING_BEGIN, CONTRIBUTING_END];
  const next = replaceBlock(repo, "CONTRIBUTING.md", current, contributingBlock(repo, manifest, list), begin, end);
  if (next !== null) emit(repo, "CONTRIBUTING.md", next);
}

function agentsDirBlock(repo, manifest) {
  const { own, rendered, vendored, linked } = skillKinds(repo, manifest);
  const skills = path.join(repo, ".agents/skills");
  const list = (names) => (names.length > 0 ? names.map((name) => `\`${name}\``).join(", ") : "none");
  const standaloneRepo = isStandalone(repo);
  const [begin, end] = standaloneRepo ? markers(repo, "agents-dir") : [AGENTS_DIR_BEGIN, AGENTS_DIR_END];
  return [
    begin,
    ...(standaloneRepo ? [] : [`<!-- ${GENERATED} -->`]),
    "",
    "## Layout",
    "",
    "| Path | What it holds |",
    "| --- | --- |",
    ...(standaloneRepo
      ? []
      : [
          manifest.runner === "none"
            ? "| `manifest.json` | The only hand-written agent configuration: plugins, MCP servers, permissions, the siblings a clone needs, and that no CI runner can build this repository (its gate is the `ci` and `ci:quick` tasks of `mise.toml`). `node ../ai/scripts/apply.mjs` renders the rest from it. |"
            : "| `manifest.json` | The only hand-written agent configuration: plugins, MCP servers, permissions, the siblings a clone needs, how CI runs (its gate and deploy are the `ci`, `ci:quick` and `deploy` tasks of `mise.toml`). `node ../ai/scripts/apply.mjs` renders the rest from it. |",
          "| `setup` | Sets a clone up to be worked in, asking before each step: `sh .agents/setup` (`--check` to report only). Rendered. |",
          ...((manifest.siblings ?? []).length > 0
            ? [
                manifest.runner === "none"
                  ? "| `siblings` | Records in `siblings.lock` the commit of each sibling checked out beside this one: pre-commit stops while any of them has uncommitted work or an unpushed HEAD, then records each one whose HEAD moved forward (`sync`), pre-push stops a push whose pin no remote branch holds (`verify`), `status`, `pin` and `check` show, move and check the pins by hand, and a release runs `at-pins` before it tags, which stops unless every sibling is checked out, clean and at its pin. Rendered. |"
                  : "| `siblings` | Pins the sibling commits CI builds against in `siblings.lock`: pre-commit stops while any sibling has uncommitted work or an unpushed HEAD, then pins each sibling whose HEAD moved forward (`sync`), pre-push stops a push carrying no lock or a pin CI could never fetch (`verify`), `status` and `pin` show and move the pins by hand, and a release runs `at-pins` before it tags, which stops unless every sibling is checked out, clean and at its pin. Fetches them in CI from the bundles each sibling's CI publishes. Rendered. |",
              ]
            : publishesBundles(repo)
              ? ["| `siblings` | Publishes each pushed commit, in CI, as the bundle the repositories that read this one fetch. Rendered. |"]
              : []),
        ]),
    ...(exists(path.join(repo, ".agents/rules"))
      ? ["| `rules/` | Rules that apply to some paths, each naming them in its `paths:` frontmatter. Linked into `.claude/rules`. |"]
      : []),
    ...(exists(skills) ? ["| `skills/` | Skills, read here by Codex and Cursor and linked one by one into `.claude/skills/` for Claude Code. |"] : []),
    "",
    `- **Own skills**, written for this repository: ${list(own)}.`,
    ...(standaloneRepo || rendered.length === 0
      ? []
      : [`- **Rendered skills**, the language conventions every Mountaya repository shares, copied from \`conventions/\` in mountaya/ai: ${list(rendered)}. Change them there, never here: the next render puts the copy back.`]),
    `- **Vendored skills**, third-party and pinned by \`skills-lock.json\`: ${list(vendored)}. Refresh them with \`npx skills update\`; never edit one in place without saying so here.`,
    ...(standaloneRepo ? [] : [`- **Linked skills**, owned by a sibling repository: ${list(linked)}.`]),
    "",
    standaloneRepo
      ? "To vendor a skill, install it with `npx skills add <source> --skill <name>` so it lands in `skills/<name>/` and in `skills-lock.json`, then link it: `ln -s ../../.agents/skills/<name> .claude/skills/<name>`."
      : "To vendor a skill, install it with `npx skills add <source> --skill <name>` so it lands in `skills/<name>/` and in `skills-lock.json`, then run `node ../ai/scripts/apply.mjs` to link it.",
    "",
    end,
  ].join("\n");
}

function agentsDirReadme(repo, manifest) {
  const relative = ".agents/README.md";
  const file = path.join(repo, relative);
  const current = exists(file) ? fs.readFileSync(file, "utf8") : "# .agents\n\nThe agent setup of this repository, read by every coding agent.\n";
  const [begin, end] = isStandalone(repo) ? markers(repo, "agents-dir") : [AGENTS_DIR_BEGIN, AGENTS_DIR_END];
  const next = replaceBlock(repo, relative, current, agentsDirBlock(repo, manifest), begin, end);
  if (next !== null) emit(repo, relative, next);
}

function gitignore(repo) {
  const file = path.join(repo, ".gitignore");
  const current = exists(file) ? fs.readFileSync(file, "utf8") : "";
  // A standalone repository also keeps Entire's directory out: a maintainer
  // records sessions there, a contributor never needs to know.
  const [begin, end] = isStandalone(repo) ? ["# >>> local agent state", "# <<< local agent state"] : [IGNORE_BEGIN, IGNORE_END];
  const entries = isStandalone(repo) ? [...baseline.gitignore, ".entire/"] : baseline.gitignore;
  const block = [begin, ...entries, end].join("\n");
  const next = replaceBlock(repo, ".gitignore", current, block, begin, end);
  if (next !== null) emit(repo, ".gitignore", next.startsWith("\n") ? next.trimStart() : next);
  // A blanket ignore of the shared half would keep it from ever reaching a contributor.
  for (const line of current.split("\n").map((entry) => entry.trim())) {
    if ([".claude", ".claude/", ".agents", ".agents/", ".mcp.json", ".cursor/", ".codex/"].includes(line)) {
      problem(repo, `.gitignore ignores "${line}", which holds shared agent configuration: ignore only the local files the block lists`);
    }
  }
}

// The editor defaults and the line endings every repository shares, from the
// baseline. Each goes first in its file, so the repository's own sections and
// lines after it can override it.
function sharedHead(repo, relative, begin, lines) {
  const file = path.join(repo, relative);
  const current = exists(file) ? fs.readFileSync(file, "utf8") : "";
  const name = path.basename(relative).replace(/^\./, "");
  const [open, close] = isStandalone(repo) ? [`# >>> ${name}`, `# <<< ${name}`] : [begin, IGNORE_END];
  const next = replaceBlock(repo, relative, current, [open, ...lines, close].join("\n"), open, close, { prepend: true });
  if (next !== null) emit(repo, relative, next);
}

const editorconfig = (repo) => sharedHead(repo, ".editorconfig", EDITOR_BEGIN, baseline.editorconfig);
const gitattributes = (repo) => sharedHead(repo, ".gitattributes", ATTRIBUTES_BEGIN, baseline.gitattributes);

// The checkouts beside a repository, by folder name: read from the folder it sits in, so no list of
// them is kept here.
const checkoutsBeside = (repo) =>
  fs
    .readdirSync(path.dirname(repo), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== path.basename(repo) && exists(path.join(path.dirname(repo), entry.name, ".git")))
    .map((entry) => entry.name);

// A relative path in a line of file that leaves the repository for one of checkouts (`../<checkout>/…`).
// A path that resolves to something of the repository itself is its own, such as an OpenAPI
// description's `$ref: ../schemas/…` beside a checkout of the same name.
const CHECKOUT_PATH = /(?<![\w./-])\.\.\/([\w.-]+)[^\s`'"()<>[\]]*/g;
const checkoutPaths = (repo, file, line, checkouts) =>
  [...line.matchAll(CHECKOUT_PATH)]
    .filter(([token, name]) => {
      if (!checkouts.includes(name)) return false;
      const resolved = path.resolve(path.dirname(file), token.replace(/[#:].*$/, ""));
      return !(resolved.startsWith(repo + path.sep) && exists(resolved));
    })
    .map(([token]) => token);

// Every file of a standalone repository, its code and documentation as much as its agent setup, is
// read for what a contributor does not have: Mountaya's own tooling, and the checkouts beside it.
function checkStandalone(repo) {
  if (exists(path.join(repo, ".agents/manifest.json"))) {
    problem(repo, ".agents/manifest.json must not exist in a standalone repository: its manifest is in ai/workspace/standalone.json");
  }
  const checkouts = checkoutsBeside(repo);
  for (const relative of trackedFiles(repo)) {
    const file = path.join(repo, relative);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) continue;
    const text = fs.readFileSync(file, "utf8");
    if (text.includes("\0")) continue;
    text.split("\n").forEach((line, index) => {
      if (INTERNAL_TOOLING.some((pattern) => pattern.test(line))) {
        problem(repo, `${relative}:${index + 1} refers to Mountaya's own tooling, which a contributor to an open-source repository does not have`);
      }
      for (const token of checkoutPaths(repo, file, line, checkouts)) {
        problem(repo, `${relative}:${index + 1} names ${token}, a checkout beside this repository, which a contributor to an open-source repository does not have`);
      }
    });
  }
}

// --- Entire ----------------------------------------------------------------------------

// Entire is set up once per repository, by its own CLI, for each agent it can
// record. The settings it writes are then normalized below.
function entire(repo, manifest) {
  if (!isGitRepository(repo)) return;
  // A standalone repository lives on GitHub, outside Entire: nothing of Entire may be
  // installed there, and nothing here installs it.
  if (isStandalone(repo)) {
    const left = entireLeftovers(repo);
    if (left.length > 0) problem(repo, `Entire is never used in a standalone repository, and ${left.join(", ")} remain: run \`${ENTIRE_UNINSTALL}\``);
    return;
  }
  const relative = ".entire/settings.json";
  const file = path.join(repo, relative);
  // A Mountaya repository pushes its checkpoints while the baseline says so (it holds
  // them back until the first release).
  const push = baseline.entire.pushSessions;
  const enable = entireEnableCommand(repo);
  if (!exists(file)) {
    problem(repo, `${relative} is missing: run \`${enable}\``);
    return;
  }
  for (const [agent, hooks] of Object.entries(ENTIRE_AGENTS)) {
    const target = path.join(repo, hooks);
    if (!exists(target) || !fs.readFileSync(target, "utf8").includes(`entire hooks ${agent}`)) {
      problem(repo, `Entire records no ${agent} session here: run \`entire agent add ${agent}\``);
    }
  }
  const current = readJson(file);
  // The redaction rules are owned outright: the baseline's plus the manifest's.
  // A rule removed from either has to disappear from the repository too, which a
  // merge with what is on disk would never do.
  // Commit linking is "always" so every commit carries its Entire-Checkpoint
  // trailer: `entire why`, `blame` and `experts` start from that trailer.
  const next = {
    ...current,
    commit_linking: baseline.entire.commitLinking,
    strategy_options: { ...current.strategy_options, push_sessions: push },
    telemetry: baseline.entire.telemetry,
    redaction: {
      ...current.redaction,
      betterleaks: { ...current.redaction?.betterleaks, ...baseline.entire.redaction.betterleaks },
      pii: { ...current.redaction?.pii, ...baseline.entire.redaction.pii },
      custom_redactions: {
        ...baseline.entire.redaction.custom_redactions,
        ...manifest.entire?.customRedactions,
      },
    },
  };
  emitJson(repo, relative, next);
}

// --- Git hooks and CI ----------------------------------------------------------------------

// Every repository's checks are the same three mise tasks, run in two places:
//   ci:quick   formatting and linting, run by pre-commit on the machine that commits
//   ci         tests and build, the gate, run by Depot CI on every push to Entire
//              (.depot/workflows/ci.yml, rendered here)
//   deploy     what ships main, run by the repository's own .depot/workflows/ship.yml
//              once the gate passed. That file is written by hand, in a private
//              repository, because it names what it ships to.
// The tasks are the repository's own, in its mise.toml, so `mise run ci` is the
// gate in every repository whatever it is written in.
//
// CI checks the repository out alone. The repositories its gate reads beside it (the
// manifest's `siblings`) are fetched at the commits siblings.lock pins, which a person
// writes with `sh .agents/siblings pin`, so a run is reproducible and a revert restores
// what it pinned. A sibling on Entire arrives as the git bundle its own CI published
// (baseline `siblings`), because a job's token reaches no other Entire repository.
// The lock is what a person tested: pre-commit re-pins each sibling checked out beside the
// clone whose HEAD moved forward and stages the lock (`sh .agents/siblings sync`), leaving the
// pins of a commit that changes the lock itself or concludes a merge, and pre-push stops a push
// carrying a pin no remote branch holds or no sibling CI run published (`verify`).
//
// The hooks live in `.githooks/` and `.githooks/install` wires them into
// `.git/hooks`. core.hooksPath is never set: Entire keeps its own hooks in
// `.git/hooks`, chains a hook it finds there as `<hook>.pre-entire` (its own runs
// first), and records nothing once git looks for hooks anywhere else.

// Hooks an earlier version installed into .git/hooks, which `.githooks/install` now removes.
const STALE_HOOKS = ["reference-transaction"];

// The line a hook prints and stops on when mise is missing.
function requireMise(hook) {
  return [
    "if ! command -v mise >/dev/null 2>&1; then",
    `  printf '[${hook}] mise is not installed, and the checks run on the toolchain mise.toml pins: run \`sh .agents/setup\`.\\n' >&2`,
    "  exit 1",
    "fi",
  ];
}

// The line a script that only makes sense in a clone starts with. Outside one,
// `cd "$(git rev-parse --show-toplevel)"` fails quietly and the script carries
// on from wherever it was started.
function toTopLevel(outside) {
  return [`top=$(git rev-parse --show-toplevel 2>/dev/null) || { printf '%s\\n' ${sq(outside)} >&2; exit 1; }`, 'cd "$top"'];
}

function preCommitHook(manifest) {
  const siblings = (manifest.siblings ?? []).length > 0;
  return [
    "#!/bin/sh",
    `# ${GENERATED}`,
    "#",
    "# Formatting and linting, on every commit: `mise run ci:quick`. Tests and the build",
    ...(manifest.runner === "none"
      ? ["# are the gate, `mise run ci`, which no CI runner can run here: run it before you push."]
      : partialCi(manifest)
        ? ["# are the gate, `mise run ci`, of which CI runs only part on every push", "# (.depot/workflows/ci.yml): run the gate before you push."]
        : ["# run in CI on every push (.depot/workflows/ci.yml)."]),
    ...(siblings
      ? [
          "# Before that check, `sh .agents/siblings sync` stops the commit while any sibling checked out",
          "# beside this one has uncommitted or untracked files or a HEAD no remote branch holds, naming",
          "# each one and what to do; SIBLINGS_ALLOW_DRIFT never lifts that. It then pins in siblings.lock",
          "# each sibling whose HEAD moved forward, and stages the lock, so a commit pins the sibling",
          "# commits it was tested against. It stops on a HEAD behind or diverged from its pin; it keeps",
          "# every pin of a commit that changes siblings.lock itself or concludes a merge; and",
          "# SIBLINGS_ALLOW_DRIFT=<name>[,<name>] leaves a pin where it is.",
        ]
      : []),
    "# .git/hooks/pre-commit runs this file once `sh .githooks/install` has wired it; Entire",
    "# never uses that hook. `git commit --no-verify` skips it.",
    "set -eu",
    'cd "$(git rev-parse --show-toplevel)"',
    ...requireMise("pre-commit"),
    "",
    ...(siblings
      ? [
          "sh .agents/siblings sync </dev/null || {",
          "  printf '[pre-commit] the sibling check above stopped this commit, so nothing was committed.\\n' >&2",
          "  exit 1",
          "}",
          "",
        ]
      : []),
    "# Its stdin is closed, so nothing it runs waits on the terminal.",
    "mise run ci:quick </dev/null || {",
    "  printf '[pre-commit] a check failed, so nothing was committed.\\n' >&2",
    "  exit 1",
    "}",
    "",
  ].join("\n");
}

// What a push to main is about to ship without a person in the loop, from the manifest's
// `pushWarnings`: each names paths and says what to do about a change under them. Only a
// private repository has any, so `ai` names no private path.
function pushWarningLines(manifest) {
  const warnings = manifest.pushWarnings ?? [];
  if (warnings.length === 0) return [];
  return [
    "# warn: on a push to main, from whichever local branch, what CI/CD ships without waiting for",
    "# a person, in orange. The range is what the push sends: from the commit the remote's main is",
    "# at, or $remote/main where the remote has no main or this clone lacks it, to the pushed",
    "# commit. It only ever prints.",
    "warn() {",
    '  if [ -t 2 ] && [ -z "${NO_COLOR:-}" ]; then on=$(printf \'\\033[38;5;208m\'); off=$(printf \'\\033[0m\'); else on=""; off=""; fi',
    "  printf '%s\\n' \"$refs\" | while read -r _ sha remote_ref remote_sha; do",
    '    [ "$remote_ref" = refs/heads/main ] || continue',
    '    case "$sha" in *[!0]*) ;; *) continue ;; esac',
    '    case "$remote_sha" in *[!0]*) base=$remote_sha ;; *) base="" ;; esac',
    '    if [ -z "$base" ] || ! git cat-file -e "$base^{commit}" 2>/dev/null; then',
    '      base=$(git rev-parse -q --verify "refs/remotes/$remote/main") || base=$(git rev-parse -q --verify refs/remotes/origin/main) || continue',
    "    fi",
    ...warnings.flatMap((warning) => [
      `    files=$(git diff --name-only${warning.change === "added" ? " --diff-filter=A" : ""} "$base...$sha" -- ${warning.paths.map(sq).join(" ")} 2>/dev/null)`,
      '    if [ -n "$files" ]; then',
      `      printf '%s! %s%s\\n' "$on" ${sq(warning.title)} "$off" >&2`,
      "      printf '%s\\n' \"$files\" | sed 's/^/    /' >&2",
      `      printf '%s  %s%s\\n' "$on" ${sq(warning.message)} "$off" >&2`,
      "    fi",
    ]),
    "  done",
    "}",
    "warn || true",
    "",
  ];
}

function prePushHook(manifest) {
  const warnings = manifest.pushWarnings ?? [];
  const siblings = (manifest.siblings ?? []).length > 0;
  const none = manifest.runner === "none";
  // The pushed refs are read only where something looks at them; elsewhere stdin is left to Entire.
  const reads = warnings.length > 0 || siblings;
  return [
    "#!/bin/sh",
    `# ${GENERATED}`,
    "#",
    ...(none
      ? ["# Never runs the gate. No CI runner can build this repository, so the gate, `mise run ci`,", "# runs only where you work: run it before you push."]
      : partialCi(manifest)
        ? ["# Never runs the gate. CI runs part of it once the push lands (.depot/workflows/ci.yml), and the", "# whole gate, `mise run ci`, runs only where you work: run it before you push."]
        : ["# Never runs the gate: that runs in CI once the push lands (.depot/workflows/ci.yml)."]),
    ...(warnings.length > 0
      ? [
          `# On a push to main it warns about what ships without waiting for a person: ${warnings.map((warning) => warning.paths.join(", ")).join("; ")}.`,
          "# A warning never stops a push.",
        ]
      : []),
    ...(siblings
      ? none
        ? [
            "# It stops a push only where siblings.lock, in a pushed commit, pins a sibling commit no",
            "# remote branch holds, which no other clone could fetch: `sh .agents/siblings verify`.",
          ]
        : [
            "# It stops a push only where a pushed commit carries no siblings.lock, or one that pins a",
            "# sibling commit CI could never fetch: one no remote branch holds, or one its sibling's CI",
            "# never ran on, so no bundle of it exists (`sh .agents/siblings verify`).",
          ]
      : ["# It never stops a push."]),
    "# .git/hooks/pre-push runs this file, directly or chained by Entire as",
    "# pre-push.pre-entire; `sh .githooks/install` sets that up. `git push --no-verify` skips it.",
    ...(reads
      ? [
          "# Arguments: <remote> <url>. Stdin: a line per pushed ref, <local ref> <local commit>",
          "# <remote ref> <remote commit>, which Entire's step leaves in place and this one hands on.",
          "# Where a hook before this one read them, each local branch ahead of its upstream stands for",
          "# them, and the hook says so.",
          `# No set -e: a failure here never stops the push${siblings ? `; only ${none ? "a pin no remote branch holds" : "a missing lock or a pin CI could never fetch"} does` : ""}.`,
        ]
      : ["# Arguments: <remote> <url>. Stdin carries the pushed refs and is left to Entire.", "# No set -e: a failure here must never stop the push."]),
    'cd "$(git rev-parse --show-toplevel)" || exit 0',
    "",
    ...(reads
      ? [
          ...(warnings.length > 0 ? ["remote=${1:-origin}"] : []),
          "zero=0000000000000000000000000000000000000000",
          "# What a push may send, where git's list of pushed refs is not there to read: each local branch",
          "# ahead of its upstream, pushed to the branch it tracks; the current branch where it tracks none;",
          "# and HEAD where it is detached.",
          "local_refs() {",
          "  current=$(git symbolic-ref -q HEAD) || current=\"\"",
          "  git for-each-ref --format='%(refname)%09%(objectname)%09%(upstream:remoteref)%09%(upstream)%09%(upstream:track)' refs/heads/ |",
          "    awk -F '\\t' -v current=\"$current\" '$3 != \"\" && $5 ~ /ahead/ { print $1, $2, $3, $4; next } $1 == current && $3 == \"\" { print $1, $2, $1, \"-\" }' |",
          "    while read -r ref sha remote_ref upstream; do",
          "      base=$zero",
          '      [ "$upstream" = - ] || base=$(git rev-parse -q --verify "$upstream") || base=$zero',
          "      printf '%s %s %s %s\\n' \"$ref\" \"$sha\" \"$remote_ref\" \"$base\"",
          "    done",
          "  if [ -z \"$current\" ] && head=$(git rev-parse -q --verify HEAD); then printf 'HEAD %s HEAD %s\\n' \"$head\" \"$zero\"; fi",
          "}",
          "# The pushed refs, as git writes them on stdin. As .git/hooks/pre-push itself, this file reads",
          "# them from git alone, and none means nothing is pushed. At the end of the chain Entire and Brain",
          "# build, a hook before it could read them first: there, and run by hand, local_refs stands for",
          "# an empty list, and the hook says so.",
          'if [ -t 0 ]; then pushed=""; else pushed=$(cat); fi',
          "refs=$pushed",
          'if [ -z "$refs" ] && [ "${MOUNTAYA_HOOK_NAME:-}" != pre-push ]; then',
          "  refs=$(local_refs)",
          "  [ -z \"$refs\" ] || printf '[pre-push] The refs this push sends did not reach this hook, so each local branch ahead of its upstream stands for them.\\n' >&2",
          "fi",
          "",
        ]
      : []),
    ...pushWarningLines(manifest),
    ...(siblings
      ? [
          "# siblings.lock, as each pushed commit holds it.",
          "commits=$(printf '%s\\n' \"$refs\" | awk 'NF >= 2 && $2 ~ /[1-9a-f]/ { print $2 }' | sort -u)",
          "# shellcheck disable=SC2086 # one word per commit",
          'if [ -n "$commits" ] && ! sh .agents/siblings verify $commits </dev/null; then',
          none
            ? "  printf '[pre-push] siblings.lock pins a sibling commit no remote branch holds, so nothing was pushed. `git push --no-verify` pushes anyway.\\n' >&2"
            : "  printf '[pre-push] the sibling check above stopped this push, so nothing was pushed. `git push --no-verify` pushes anyway.\\n' >&2",
          "  exit 1",
          "fi",
          "",
        ]
      : []),
    "# Installed in place of Entire's own pre-push, this hook runs Entire's step itself",
    "# until Entire chains it, on the next agent session or `entire enable`.",
    'if [ "${MOUNTAYA_HOOK_NAME:-}" = pre-push ] && [ -f .entire/settings.json ] && command -v entire >/dev/null 2>&1; then',
    ...(reads
      ? ["  # With the pushed refs on its stdin, as git wrote them.", "  if [ -n \"$pushed\" ]; then printf '%s\\n' \"$pushed\"; fi | entire hooks git pre-push \"${1:-origin}\"", "  exit $?"]
      : ['  exec entire hooks git pre-push "${1:-origin}"']),
    "fi",
    "exit 0",
    "",
  ].join("\n");
}

// The siblings on Entire, which CI never clones: a Depot CI job's token reaches only the
// repository it runs for, and Entire answers git with no token at all. Each one's own CI
// publishes every pushed commit as a git bundle to Depot's registry instead, which every
// job of the organisation reaches with the token Depot CI injects (baseline `siblings`).
const siblingsOnEntire = (manifest) => (manifest.siblings ?? []).filter((name) => !onGithub(name));
// Whether this repository's CI publishes its bundles: another repository reads it.
const publishesBundles = (repo) => baseline.siblings.published.includes(path.basename(repo));
// Whether this repository has a read-only mirror on GitHub, which its mirror.yml pushes to, and its address.
const mirrored = (repo) => baseline.forge.mirrors.includes(path.basename(repo));
const mirrorUrl = (name) => `${baseline.forge.githubWeb}/${name}`;
// The mirror's address on GitHub's REST API, where its Releases are made.
const mirrorApi = (name) => `${baseline.forge.githubWeb.replace(/^https:\/\/github\.com\//, "https://api.github.com/repos/")}/${name}`;
// A release tag pattern of the manifest's `mirror.tags`: a git refspec glob, whose one `*` matches
// `/` too, of the characters a tag, a GitHub filter and a single-quoted shell word all take as written.
const tagPattern = (pattern) =>
  typeof pattern === "string" &&
  /^[A-Za-z0-9@._/*-]+$/.test(pattern) &&
  pattern.split("*").length === 2 &&
  spawnSync("git", ["check-ref-format", "--refspec-pattern", `refs/tags/${pattern}`]).status === 0;
// How the docs name a gate the manifest's `ciJobs` splits; nothing where it is one job.
const splitGate = (manifest) =>
  manifest.ciJobs ? `, split into jobs that run in parallel (${manifest.ciJobs.map((job) => `\`${job.name}\``).join(", ")})` : "";
// The job CI runs in the gate's place where it runs part of the gate alone: a `ciJobs` of one job
// that is not `mise run ci`, since one job splits nothing (sdk-swift's `mise run ci:linux`, which
// leaves what needs Xcode to the gate). Every file that says what CI runs then names that job's
// command and leaves the whole gate to where you work. Null where CI runs the gate, as one job or
// as the jobs `ciJobs` splits it into.
const partialCi = (manifest) => (manifest.ciJobs?.length === 1 && manifest.ciJobs[0].run.trim() !== "mise run ci" ? manifest.ciJobs[0] : null);
// How the docs name what a job runs: its command, where it is one line Markdown can quote, else the job.
const jobRuns = (job) => (/[\n`]/.test(job.run.trim()) ? `the \`${job.name}\` job's command` : `\`${job.run.trim()}\``);
// What a step that reaches the bundles needs: the job's token, and where the bundles are.
const bundleEnv = () => [
  "        env:",
  "          DEPOT_TOKEN: ${{ secrets.DEPOT_TOKEN }}",
  `          ${baseline.siblings.registryVariable}: \${{ vars.${baseline.siblings.registryVariable} }}`,
];

// The mise step of every workflow. The action hands mise `github.token` unless told
// otherwise, and on Depot CI that is Entire's job token: GitHub's API refuses it (401), so
// a tool installed from a GitHub release fails. MISE_GITHUB_TOKEN, a GitHub token CI may
// hold, raises GitHub's rate limit; without it mise asks GitHub anonymously. The action
// installs the baseline's mise, never the latest: a mise released after a commit may not
// install what that commit pins, and CI would then fail on a commit that built before.
const miseStep = [
  "      - uses: jdx/mise-action@v2",
  "        with:",
  `          version: ${baseline.toolchain.mise}`,
  "          github_token: ${{ secrets.MISE_GITHUB_TOKEN }}",
];

// checkWorkflowMise: every workflow this repository writes by hand installs the baseline's mise too,
// as the rendered ones do (miseStep): a `jdx/mise-action` step without that `version:` takes the latest.
function checkWorkflowMise(repo) {
  const dir = path.join(repo, ".depot/workflows");
  if (!exists(dir)) return;
  for (const file of fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name))) {
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    if (isGenerated(text)) continue;
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      if (!/^\s*(-\s+)?uses:\s*jdx\/mise-action@/.test(line)) return;
      const step = lines.slice(index + 1, index + 6).join("\n");
      if (!new RegExp(`^\\s+version:\\s*"?${baseline.toolchain.mise.replaceAll(".", "\\.")}"?\\s*$`, "m").test(step)) {
        problem(repo, `.depot/workflows/${file}:${index + 1} installs mise with no \`version: ${baseline.toolchain.mise}\`, so CI takes whatever mise released last (ai/workspace/baseline.json \`toolchain\`)`);
      }
    });
  }
}

// A step's `run:`. A command YAML reads back exactly as written stands plain after it: one
// line that starts with a letter, holds no `: ` or ` #` and is no YAML keyword. Any other
// is a literal block, which YAML takes as it is.
function runStep(command) {
  const plain = /^[A-Za-z](?:[^\n]*[^\s:])?$/.test(command) && !/:\s|\s#|\t/.test(command) && !/^(y|n|yes|no|true|false|on|off|null)$/i.test(command);
  return plain ? [`        run: ${command}`] : ["        run: |", ...command.split("\n").map((line) => (line === "" ? "" : `          ${line}`))];
}

// .depot/workflows/ci.yml: the gate on every push. A repository that ships has its own
// ship.yml, which calls this one first, so this one has no push trigger there. Without
// `ciJobs` the gate is one job, `gate`, running `mise run ci`; with it, one job per entry,
// all in parallel, and a lone entry that is not `mise run ci` runs part of the gate alone.
function ciWorkflow(repo, manifest, tasks) {
  const siblings = manifest.siblings ?? [];
  const entire = siblingsOnEntire(manifest);
  const publishes = publishesBundles(repo);
  const secrets = manifest.ciSecrets ?? [];
  const setup = [...(manifest.setup ?? []), ...(manifest.ciSetup ?? [])];
  const secretEnv = secrets.map((name) => `          ${name}: \${{ secrets.${name} }}`);
  const split = manifest.ciJobs !== undefined;
  const jobs = manifest.ciJobs ?? [{ name: "gate", run: "mise run ci" }];
  const job = (entry, index) => {
    const commands = entry.setup ?? setup;
    return [
      `  ${entry.name}:`,
      `    runs-on: ${entry.runner ?? manifest.runner ?? "depot-ubuntu-24.04"}`,
      "    timeout-minutes: 90",
      "    # Every step, setup included, runs as CI: a check that tolerates a missing input on a laptop insists here.",
      "    env:",
      '      CI: "true"',
      "    steps:",
      "      - uses: actions/checkout@v4",
      "        with:",
      "          fetch-depth: 0",
      ...miseStep,
      // Before the gate, so a commit whose own gate fails can still be pinned and tried
      // elsewhere, and in the first job alone, so a commit is published once.
      ...(publishes && index === 0
        ? ["      - name: This commit, as the bundle the repositories that read this one fetch", "        run: sh .agents/siblings publish", ...bundleEnv()]
        : []),
      ...(siblings.length > 0
        ? ["      - name: Siblings, at the commits siblings.lock pins", "        run: sh .agents/siblings checkout", ...(entire.length > 0 ? bundleEnv() : [])]
        : []),
      ...(commands.length > 0
        ? ["      - name: Setup", "        run: |", ...commands.map((command) => `          ${command}`), ...(secretEnv.length > 0 ? ["        env:", ...secretEnv] : [])]
        : []),
      "      - name: Gate",
      ...runStep(entry.run),
      ...(secretEnv.length > 0 ? ["        env:", ...secretEnv] : []),
    ];
  };
  const part = partialCi(manifest);
  return [
    `# ${GENERATED}`,
    "#",
    ...(part
      ? [
          `# Part of the gate on Depot CI, as one job, a check on the commit in Entire: ${jobRuns(part)}.`,
          "# The whole gate, `mise run ci` (tests and the build), runs only where you work. Pre-commit runs",
          "# `mise run ci:quick` where the commit is made.",
        ]
      : split
        ? [
            `# The gate on Depot CI, as ${jobs.length === 1 ? "one job, a check" : `${jobs.length} jobs that run in parallel, each a check`} on the commit in Entire.`,
            `# ${jobs.length === 1 ? "It runs" : "Together they run"} what \`mise run ci\` (tests and the build) runs locally. Pre-commit runs`,
            "# `mise run ci:quick` where the commit is made.",
          ]
        : [
            "# The gate, `mise run ci` (tests and the build), on Depot CI. Each job's result shows as a",
            "# check on the commit in Entire. Pre-commit runs `mise run ci:quick` where the commit is made.",
          ]),
    ...(tasks.deploy ? ["# .depot/workflows/ship.yml calls this before it ships, so it has no push trigger of its own."] : []),
    ...(publishes
      ? [
          split
            ? `# Every pushed commit is published as a git bundle, by the \`${jobs[0].name}\` job alone, which the repositories that read this one fetch.`
            : "# Every pushed commit is published as a git bundle, which the repositories that read this one fetch.",
        ]
      : []),
    ...(siblings.length > 0 ? ["# The repositories the gate reads beside this one are fetched at the commits siblings.lock pins."] : []),
    "name: ci",
    "on:",
    ...(tasks.deploy ? [] : ["  push:", '    branches: ["**"]', "  workflow_dispatch: {}"]),
    "  workflow_call: {}",
    "permissions:",
    "  contents: read",
    "jobs:",
    ...jobs.flatMap(job),
    "",
  ].join("\n");
}

// .agents/mirror: pushes a repository the baseline's `forge.mirrors` names to its read-only public
// mirror on GitHub. Entire pushes to no mirror and GitHub pulls from nowhere, so Depot CI runs it
// (mirror.yml), on every push of main and of a release tag: Entire's main and every release tag,
// whichever push started the run, so a run its concurrency group drops while it waits loses nothing.
// It never forces and never deletes, so a mirror that diverged fails the run for a person to look at.
// Where Depot cannot reach GitHub, a person runs it from a clone, as the workflow would. In CI the
// mirror's SSH address is a Depot variable, never named in a committed file, and GitHub's host keys
// are the ones the baseline holds, never fetched: a key GitHub replaces fails the run closed.
function mirrorScript(repo, manifest) {
  const name = path.basename(repo);
  const { tags } = manifest.mirror;
  const shown = tags.join(", ");
  // Entire's release tags are fetched into a namespace of the clone's own, emptied first, so no ref
  // there is ever forced, and pushed from there.
  const fetched = tags.map((pattern) => `'refs/tags/${pattern}:refs/mirror/entire/${pattern}'`).join(" ");
  const pushed = tags.map((pattern) => `'refs/mirror/entire/${pattern}:refs/tags/${pattern}'`).join(" ");
  // Depot names a repository on Entire by its project and name when it scopes a secret or a variable.
  const scoped = `${path.basename(baseline.forge.project)}/${name}`;
  const hostKeys = baseline.forge.githubHostKeys.map((key) => `  'github.com ${key}'`).join(" \\\n");
  return String.raw`#!/usr/bin/env bash
# ${GENERATED}
#
# Pushes this repository's main and every release tag (${shown}) from Entire to its read-only public
# mirror, ${mirrorUrl(name)}, never forced and never deleted, then makes a GitHub Release of every
# release tag that has none, named as the tag is and noted with its message past the first line.
# .depot/workflows/mirror.yml runs it on every push of main and of a release tag. Should Depot not
# reach GitHub, run it yourself from a clone, as the workflow would:
#
#   bash .agents/mirror
#
# In CI (CI set) it pushes over SSH, with the deploy key MIRROR_DEPLOY_KEY to the address MIRROR_URL,
# trusting only GitHub's published host keys. Run by hand, from a terminal, it fetches Entire's main
# first, then pushes over HTTPS as MIRROR_GITHUB_TOKEN, a GitHub token that may write the mirror's
# contents: from the environment, else 1Password (RELEASE_OP_MIRROR_GITHUB_TOKEN, or the item
# MIRROR_GITHUB_TOKEN of the vault RELEASE_OP_VAULT, as a release reads its credentials), else asked
# for with the input hidden. The token never stands on a command line, and GitHub is asked as the
# token alone, never anonymously. The release tags pushed are Entire's, read into a namespace apart
# from the clone's own tags, which are never pushed, changed or released.
set -euo pipefail
case "${"$"}{1:-}" in
  -h | --help)
    sed -n '4,19p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
esac
# problem <what> [<next step>...]: what is wrong, and each thing to do about it.
problem() {
  printf '✗ %s\n' "$1" >&2
  shift
  for step in "$@"; do printf '  %s\n' "$step" >&2; done
}
for tool in git curl python3; do
  command -v "$tool" >/dev/null 2>&1 || {
    problem "$tool is not installed, and the mirror is pushed and its Releases made with it."
    exit 1
  }
done
ci="${"$"}{CI:-}"
if [ -n "$ci" ]; then
  missing=no
  if [ -z "${"$"}{MIRROR_URL:-}" ]; then
    problem "MIRROR_URL is not set: the Depot CI variable holding the mirror's SSH address." "depot ci vars add MIRROR_URL --repo ${scoped} --value '<the SSH address of ${mirrorUrl(name)}>'"
    missing=yes
  fi
  if [ -z "${"$"}{MIRROR_DEPLOY_KEY:-}" ]; then
    problem "MIRROR_DEPLOY_KEY is not set: the Depot CI secret holding the private half of the mirror's deploy key, which may write." "depot ci secrets add MIRROR_DEPLOY_KEY --repo ${scoped} < <the private key's file>"
    missing=yes
  fi
  if [ "$missing" = yes ]; then
    echo "Then re-run this run: it pushes whatever the mirror still lacks." >&2
    exit 1
  fi
else
  if [ -n "${"$"}{CLAUDECODE:-}" ]; then
    problem "This shell is an agent's (CLAUDECODE is set), and pushing to the mirror is a person's." "Run it yourself, from your own terminal."
    exit 1
  fi
  if [ ! -t 0 ] || [ ! -t 1 ]; then
    problem "Run by hand, pushing to the mirror is a person's, from a terminal, and this shell has none." "Run it yourself, from your own terminal. CI runs it with CI set."
    exit 1
  fi
  MIRROR_URL="${"$"}{MIRROR_URL:-${mirrorUrl(name)}.git}"
  git fetch --quiet --no-tags origin || {
    problem "Entire's main could not be fetched from origin." "Check that this is a clone of the repository on Entire, and that you are logged in (entire login)."
    exit 1
  }
  if [ -z "${"$"}{MIRROR_GITHUB_TOKEN:-}" ]; then
    reference="${"$"}{RELEASE_OP_MIRROR_GITHUB_TOKEN:-}"
    if [ -z "$reference" ] && [ -n "${"$"}{RELEASE_OP_VAULT:-}" ]; then reference="op://$RELEASE_OP_VAULT/MIRROR_GITHUB_TOKEN/credential"; fi
    if [ -n "$reference" ] && command -v op >/dev/null 2>&1; then
      MIRROR_GITHUB_TOKEN="$(op read --no-newline "$reference" 2>/dev/null || true)"
    fi
  fi
  if [ -z "${"$"}{MIRROR_GITHUB_TOKEN:-}" ]; then
    printf 'MIRROR_GITHUB_TOKEN, a GitHub token that may write the contents of %s: ' '${mirrorUrl(name)}' >&2
    trap 'stty echo; exit 130' INT TERM
    stty -echo
    IFS= read -r MIRROR_GITHUB_TOKEN || true
    stty echo
    trap - INT TERM
    printf '\n' >&2
  fi
  if [ -z "${"$"}{MIRROR_GITHUB_TOKEN:-}" ]; then
    problem "No GitHub token was given, and the mirror is pushed as it."
    exit 1
  fi
  export MIRROR_GITHUB_TOKEN
fi
main=$(git rev-parse -q --verify refs/remotes/origin/main) || {
  problem "This checkout has no origin/main, so Entire's main is not known here." "Re-run this run: its checkout fetches every branch."
  exit 1
}
ssh_dir=$(mktemp -d)
# Entire's release tags are read into a namespace of this clone's own, apart from its tags: a tag made
# here alone, or moved here, is never pushed, never changed and gets no Release. The namespace is
# emptied before the tags are read and once the run ends.
entire=refs/mirror/entire
forget_entire() { git for-each-ref --format='%(refname)' "$entire" | while read -r ref; do git update-ref -d "$ref"; done; }
trap 'rm -rf "$ssh_dir"; forget_entire' EXIT
if [ -n "$ci" ]; then
  printf '%s\n' "$MIRROR_DEPLOY_KEY" >"$ssh_dir/key"
  chmod 600 "$ssh_dir/key"
  # GitHub's host keys, as GitHub publishes them (ai/workspace/baseline.json, forge.githubHostKeys),
  # written here rather than fetched at each run: a key GitHub replaces fails the run closed, and
  # nothing waits on GitHub's API answering a request with no token.
  printf '%s\n' \
${hostKeys} >"$ssh_dir/known_hosts"
  export GIT_SSH_COMMAND="ssh -i $ssh_dir/key -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$ssh_dir/known_hosts"
else
  # By hand the push goes over HTTPS as the token, handed to git in its environment, off the command line.
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
  GIT_CONFIG_VALUE_0="Authorization: Basic $(printf 'x-access-token:%s' "$MIRROR_GITHUB_TOKEN" | base64 | tr -d '\n')"
  export GIT_CONFIG_VALUE_0
fi
failed=no
# Never forced: a mirror whose main holds a commit Entire's main does not stops here.
if git push "$MIRROR_URL" "$main:refs/heads/main"; then
  echo "The mirror's main is at $main, where Entire's main is."
else
  problem "The mirror refused main at $main. Where git says rejected above, the mirror's main holds commits Entire's main does not: it diverged, and this script never forces it." \
    "Compare the two before anything is overwritten: nothing but mirror.yml and this script push to the mirror."
  failed=yes
fi
# Every release tag as Entire holds it, whatever the clone's own tags hold: a run a tag started holds
# that tag as its checkout leaves it, pointing at the commit rather than at the annotated tag Entire
# holds, and a clone run by hand may hold a tag Entire never had, or another object under its name.
forget_entire
git fetch --quiet --no-tags origin ${fetched} || {
  problem "Entire's release tags could not be read." "Run it again."
  exit 1
}
# Every release tag, never moved and never deleted: a tag the mirror holds at another commit stops here.
if git push "$MIRROR_URL" ${pushed}; then
  echo "The mirror holds every release tag (${shown})."
else
  problem "The mirror refused a release tag. Where git says rejected above, the mirror holds that tag at another commit than Entire does, and this script never moves a tag there." \
    "A published tag stays where it is: release a new version instead of moving one."
  failed=yes
fi
# A GitHub Release for every release tag the mirror holds as Entire does and has none of, oldest
# version first: named as the tag is and noted with its message past the first line, the newest
# version that is no pre-release marked latest, and never edited or deleted once made. In CI the refs
# are pushed above first, so the mirror never waits on this token, which nothing else reads there.
if [ -z "${"$"}{MIRROR_GITHUB_TOKEN:-}" ]; then
  problem "MIRROR_GITHUB_TOKEN is not set: the Depot CI secret holding a GitHub token that may write the contents of ${mirrorUrl(name)}, as a Release needs." "depot ci secrets add MIRROR_GITHUB_TOKEN --repo ${scoped} < <the token's file>" "Then re-run this run: it makes every Release the mirror still lacks."
  exit 1
fi
printf 'Authorization: Bearer %s\n' "$MIRROR_GITHUB_TOKEN" >"$ssh_dir/github-auth"
# github <curl argument>...: a call to GitHub's API as the token, which stays off the command line, its
# answer on standard output. A rate limit or a server error is tried again, four times at most and
# MIRROR_BACKOFF_SECONDS (5) times the square of the try apart; any other refusal is not. Where GitHub
# refuses, its status and the start of its answer are printed, which is what says why; a 422 saying
# what was asked for exists already returns 2, and prints nothing.
github() {
  local try=1 status pause="${"$"}{MIRROR_BACKOFF_SECONDS:-5}"
  while :; do
    status=$(curl --silent --show-error -o "$ssh_dir/answer" -D "$ssh_dir/headers" -w '%{http_code}' -H @"$ssh_dir/github-auth" -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28' "$@") || status=000
    case "$status" in
      2??)
        cat "$ssh_dir/answer"
        return 0
        ;;
      429 | 5?? | 000) ;;
      403) grep -qiE '^(x-ratelimit-remaining: *0|retry-after:)' "$ssh_dir/headers" 2>/dev/null || grep -qi 'rate limit' "$ssh_dir/answer" 2>/dev/null || try=4 ;;
      # What is there already: a Release a try made though GitHub's answer was lost, then tried again.
      422) if grep -q '"already_exists"' "$ssh_dir/answer" 2>/dev/null; then return 2; fi; try=4 ;;
      *) try=4 ;;
    esac
    if [ "$try" -ge 4 ]; then
      printf 'GitHub answered %s: %s\n' "$status" "$(head -c 600 "$ssh_dir/answer" 2>/dev/null | tr '\n' ' ')" >&2
      return 1
    fi
    sleep $((pause * try * try))
    try=$((try + 1))
  done
}
api=${mirrorApi(name)}
# The tag of every Release GitHub has, drafts included, a hundred a page.
: >"$ssh_dir/released"
page=1
while :; do
  github "$api/releases?per_page=100&page=$page" >"$ssh_dir/page" || {
    problem "GitHub did not list the Releases of ${mirrorUrl(name)} as MIRROR_GITHUB_TOKEN, as it says above." "Check that the token has not expired and may write that repository's contents, then run it again."
    exit 1
  }
  python3 -c 'import json, sys; [print(release["tag_name"]) for release in json.load(open(sys.argv[1]))]' "$ssh_dir/page" >"$ssh_dir/names"
  cat "$ssh_dir/names" >>"$ssh_dir/released"
  [ "$(wc -l <"$ssh_dir/names")" -ge 100 ] || break
  page=$((page + 1))
done
git ls-remote --tags "$MIRROR_URL" >"$ssh_dir/mirrored"
# Every release tag Entire holds, oldest version first: a tag's version is what follows its last @, or its v.
git for-each-ref --format='%(refname:lstrip=3)' "$entire" | while read -r tag; do
  version=${"$"}{tag##*@}
  printf '%s\t%s\n' "${"$"}{version#v}" "$tag"
done | sort -V -k1,1 | cut -f2 >"$ssh_dir/tags"
# The newest version that is no pre-release, which GitHub shows as the latest.
newest=""
while read -r tag; do
  version=${"$"}{tag##*@}
  case "${"$"}{version#v}" in *-*) ;; *) newest=$tag ;; esac
done <"$ssh_dir/tags"
while read -r tag; do
  grep -qxF "$tag" "$ssh_dir/released" && continue
  object=$(git rev-parse "$entire/$tag")
  # A tag the mirror refused above, holding it at another object, gets no Release here.
  grep -qxF "$(printf '%s\trefs/tags/%s' "$object" "$tag")" "$ssh_dir/mirrored" || continue
  version=${"$"}{tag##*@}
  case "${"$"}{version#v}" in *-*) prerelease=true ;; *) prerelease=false ;; esac
  if [ "$tag" = "$newest" ]; then latest=true; else latest=false; fi
  # An annotated tag's message past its first line; a lightweight tag has none of its own.
  if [ "$(git cat-file -t "$object")" = tag ]; then
    git for-each-ref --format='%(contents:body)' "$entire/$tag" >"$ssh_dir/notes"
  else
    : >"$ssh_dir/notes"
  fi
  # The notes keep the hard wraps of the changelog they come from, which GitHub shows as line breaks:
  # each paragraph and list item is joined onto one line, and headings, list markers, tables, quotes
  # and fenced code stay as written.
  python3 -c '
import json, re, sys
tag, notes, prerelease, latest = sys.argv[1:]
starts = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s|^\s*(?:#|\||>)")
kept = re.compile(r"^\s*(?:#|\||>|${"```"})")
lines, fenced = [], False
for line in open(notes).read().strip().split("\n"):
    fence = line.lstrip().startswith("${"```"}")
    if lines and not fenced and not fence and line.strip() and lines[-1].strip() and not starts.match(line) and not kept.match(lines[-1]):
        lines[-1] = lines[-1].rstrip() + " " + line.strip()
    else:
        lines.append(line)
    if fence:
        fenced = not fenced
print(json.dumps({"tag_name": tag, "name": tag, "body": "\n".join(lines), "prerelease": prerelease == "true", "make_latest": latest}))
' "$tag" "$ssh_dir/notes" "$prerelease" "$latest" >"$ssh_dir/release"
  made=0
  github -H 'Content-Type: application/json' --data-binary @"$ssh_dir/release" "$api/releases" >/dev/null || made=$?
  if [ "$made" -eq 0 ]; then
    echo "The mirror has a Release of $tag."
  elif [ "$made" -eq 2 ]; then
    echo "The mirror has a Release of $tag: GitHub holds one already, made by a try whose answer was lost, or by another run."
  else
    problem "GitHub refused the Release of $tag, as it says above." "Check that MIRROR_GITHUB_TOKEN may write the contents of ${mirrorUrl(name)}, then run it again: it makes every Release the mirror still lacks."
    failed=yes
  fi
done <"$ssh_dir/tags"
[ "$failed" = no ]
`;
}

// .depot/workflows/mirror.yml: runs .agents/mirror on Depot CI on every push of main and of a release
// tag, with the deploy key, the token and the mirror's address it reads.
function mirrorWorkflow(repo, manifest) {
  const name = path.basename(repo);
  const { tags } = manifest.mirror;
  const shown = tags.join(", ");
  // A git refspec's `*` matches `/` too, and a GitHub filter's `**` does: the run starts for every
  // tag it pushes.
  const filters = tags.map((pattern) => JSON.stringify(pattern.replace("*", "**"))).join(", ");
  return [
    `# ${GENERATED}`,
    "#",
    "# The read-only public mirror of this repository on GitHub, kept by Depot CI:",
    `# ${mirrorUrl(name)}. On every push of main and of a release tag (${shown}), .agents/mirror pushes`,
    "# Entire's main to the mirror's main, never forced, and every release tag, never moved or deleted,",
    "# then makes a GitHub Release of every release tag that has none, named as the tag is.",
    "# Whichever push starts it, it pushes everything, so a run dropped while it waits behind another",
    "# loses nothing. Nothing else pushes to the mirror, save a person running .agents/mirror where Depot",
    "# cannot reach GitHub, and a mirror that diverged fails the run rather than being overwritten.",
    "#",
    "# Depot secrets and variables it reads, each limited to this repository:",
    "#   secrets    MIRROR_DEPLOY_KEY, the private half of the mirror's deploy key, which may write",
    "#              MIRROR_GITHUB_TOKEN, a GitHub token that may write the mirror's contents, for its Releases",
    "#   variables  MIRROR_URL, the mirror's SSH address",
    "name: mirror",
    "on:",
    "  push:",
    '    branches: ["main"]',
    `    tags: [${filters}]`,
    "# One run at a time, and none cancelled once it runs: each pushes main and every release tag as",
    "# Entire holds them when it starts.",
    "concurrency:",
    `  group: mirror-${name}`,
    "  cancel-in-progress: false",
    "permissions:",
    "  contents: read",
    "jobs:",
    "  mirror:",
    "    runs-on: depot-ubuntu-24.04",
    "    timeout-minutes: 10",
    "    steps:",
    "      - uses: actions/checkout@v4",
    "        with:",
    "          # Every branch and tag, so Entire's main and every release tag are here whichever push this is.",
    "          fetch-depth: 0",
    "      - name: Entire's main and every release tag, to the mirror, and a Release of each",
    "        env:",
    "          CI: \"true\"",
    "          MIRROR_DEPLOY_KEY: ${{ secrets.MIRROR_DEPLOY_KEY }}",
    "          MIRROR_GITHUB_TOKEN: ${{ secrets.MIRROR_GITHUB_TOKEN }}",
    "          MIRROR_URL: ${{ vars.MIRROR_URL }}",
    ...runStep("bash .agents/mirror"),
    "",
  ].join("\n");
}

// .agents/siblings: pins the siblings a gate reads and fetches them in CI, and publishes
// this repository's bundles where another repository reads it. pre-commit keeps the pins on
// the sibling commits a commit was tested against (`sync`), and pre-push stops a push carrying
// a pin CI could never fetch (`verify`). Where the manifest says no runner can build this
// repository, nothing fetches a sibling at its pin: the script pins, checks and keeps the pins
// on pushed commits, and the gate reads each sibling as it is checked out beside this one.
// The repositories of the workspace, in the baseline's order: every public and private one.
const workspaceNames = () => uniq([...baseline.public, ...baseline.private]);

// `impact` and `gate`, in every repository's .agents/siblings: what the work checked out beside this
// one reaches, and the quick gate of each repository it reaches, one at a time. They read every
// repository of the workspace checked out beside this one, and each one's siblings.lock for the
// pins between them, so the graph is the one the checkouts hold, never a copy rendered here.
function workspaceShell(repo) {
  return String.raw`# --- impact and gate: what the work checked out beside this repository reaches -------------------

workspace=${sq(workspaceNames().join(" "))}
here=${sq(path.basename(repo))}

# ws_dir <name>: where <name> is checked out: this clone for its own name, else beside the main
# worktree of this one, so a linked worktree (an agent's, under .claude/worktrees/) finds them too.
ws_base=$(dirname "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")")
ws_dir() { if [ "$1" = "$here" ]; then echo .; else echo "$ws_base/$1"; fi; }
ws_there() { [ -e "$(ws_dir "$1")/.git" ]; }
# ws_git <name> <git args...>: git in that clone, with none of the GIT_* variables a hook sets.
ws_git() {
  ws_git_dir=$(ws_dir "$1")
  shift
  (
    unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE GIT_PREFIX
    git --no-pager -C "$ws_git_dir" "$@"
  )
}
# ws_pins <name>: each "<sibling> <commit>" the siblings.lock of <name> pins, and ws_reads the siblings alone.
ws_pins() {
  ws_pins_file="$(ws_dir "$1")/siblings.lock"
  [ ! -f "$ws_pins_file" ] || awk '!/^#/ && NF == 2 { print $1, $2 }' "$ws_pins_file"
}
ws_reads() { ws_pins "$1" | awk '{ print $1 }'; }
ws_plural() { if [ "$1" = 1 ]; then echo "1 $2"; else echo "$1 $2s"; fi; }
# ws_task <name> <task>: whether the mise.toml of <name> declares the task.
ws_task() { [ -f "$(ws_dir "$1")/mise.toml" ] && grep -Eq "^\[tasks\.(\"$2\"|$2)\][[:space:]]*$" "$(ws_dir "$1")/mise.toml"; }
# ws_note <name> <why>: one reason <name> is reached, written once. ws_mark <name> <list> adds it to
# the list, once, and ws_has <name> <list> says whether the list holds it.
ws_note() { grep -qxF -- "$2" "$ws_tmp/$1" 2>/dev/null || printf '%s\n' "$2" >>"$ws_tmp/$1"; }
ws_mark() { grep -qxF -- "$1" "$ws_tmp/.$2" 2>/dev/null || printf '%s\n' "$1" >>"$ws_tmp/.$2"; }
ws_has() { grep -qxF -- "$1" "$ws_tmp/.$2" 2>/dev/null; }

# ws_scan: what the work checked out here reaches, into $ws_tmp. A repository is changed where it
# has uncommitted or untracked files, commits its upstream branch lacks, or a HEAD other than the
# commit a repository reading it pins (.changed). It reaches every repository that reads it, and
# a change to ai every repository ai renders (.reached), in the order their pins give (.order).
# .missing lists those not checked out beside this one.
ws_scan() {
  ws_tmp=$(mktemp -d)
  trap 'rm -rf "$ws_tmp"' EXIT
  : >"$ws_tmp/.changed"
  : >"$ws_tmp/.missing"
  : >"$ws_tmp/.order"
  for name in $workspace; do
    if ! ws_there "$name"; then
      echo "$name" >>"$ws_tmp/.missing"
      continue
    fi
    n=$(ws_git "$name" --no-optional-locks status --porcelain --untracked-files=normal 2>/dev/null | wc -l | tr -d ' ')
    if [ "$n" -gt 0 ]; then
      ws_note "$name" "$(ws_plural "$n" file) uncommitted or untracked"
      ws_mark "$name" changed
    fi
    if upstream=$(ws_git "$name" rev-parse -q --verify '@{upstream}' 2>/dev/null); then
      n=$(ws_git "$name" rev-list --count "$upstream..HEAD" 2>/dev/null) || n=0
      if [ "$n" -gt 0 ]; then
        ws_note "$name" "$(ws_plural "$n" commit) its upstream branch lacks"
        ws_mark "$name" changed
      fi
    fi
  done
  for reader in $workspace; do
    ws_there "$reader" || continue
    ws_pins "$reader" >"$ws_tmp/.pins"
    while read -r name pin; do
      ws_there "$name" || continue
      at=$(ws_git "$name" rev-parse -q --verify 'HEAD^{commit}' 2>/dev/null) || continue
      [ "$at" != "$pin" ] || continue
      ws_note "$name" "HEAD is not the commit $reader pins ($(printf '%s' "$pin" | cut -c1-7))"
      ws_mark "$name" changed
    done <"$ws_tmp/.pins"
  done
  cp "$ws_tmp/.changed" "$ws_tmp/.reached"
  # ai renders every repository with a manifest, whether that one pins ai or not.
  if ws_has ai changed; then
    for name in $workspace; do
      if [ "$name" != ai ] && ws_there "$name" && [ -f "$(ws_dir "$name")/.agents/manifest.json" ]; then
        ws_note "$name" "rendered from ai"
        ws_mark "$name" reached
      fi
    done
  fi
  grew=yes
  while [ "$grew" = yes ]; do
    grew=no
    for reader in $workspace; do
      ws_there "$reader" || continue
      for name in $(ws_reads "$reader"); do
        ws_has "$name" reached || continue
        ws_note "$reader" "reads $name"
        if ! ws_has "$reader" reached; then
          ws_mark "$reader" reached
          grew=yes
        fi
      done
    done
  done
  left=""
  for name in $workspace; do
    if ws_has "$name" reached; then left="$left $name"; fi
  done
  while [ -n "$left" ]; do
    rest=""
    placed=no
    for name in $left; do
      ready=yes
      for sibling in $(ws_reads "$name"); do
        if ws_has "$sibling" reached && ! ws_has "$sibling" order; then ready=no; fi
      done
      if [ "$ready" = yes ]; then
        ws_mark "$name" order
        placed=yes
      else
        rest="$rest $name"
      fi
    done
    # Pins that read each other in a circle: the rest goes in the workspace's order.
    if [ "$placed" = no ]; then
      for name in $rest; do ws_mark "$name" order; done
      break
    fi
    left=$rest
  done
}

impact() {
  ws_scan
  if [ -s "$ws_tmp/.order" ]; then
    echo "Reached, in the order gate checks them:"
    while read -r name; do
      printf '  %-16s %s\n' "$name" "$(paste -s -d ';' "$ws_tmp/$name" | sed 's/;/; /g')"
    done <"$ws_tmp/.order"
  else
    echo "No repository checked out beside this one has work the others have not seen: nothing is reached."
  fi
  if [ -s "$ws_tmp/.missing" ]; then echo "Not checked out beside this one, so not looked at: $(paste -s -d ' ' "$ws_tmp/.missing")."; fi
}

# ws_locked: stops while a release runs from a repository checked out beside this one, whose suites
# gate would compete with for the machine. A lock whose process is gone is said and passed over.
ws_locked() {
  for name in $workspace; do
    ws_there "$name" || continue
    lock_dir=$(ws_git "$name" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || continue
    [ -f "$lock_dir/mountaya/release.lock" ] || continue
    pid=$(sed -n 's/^pid=//p' "$lock_dir/mountaya/release.lock")
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      die "A release is running from ../$name (process $pid), and gate would compete with it for this machine." "Run gate again once the release is done."
    fi
    printf '! %s names a release that no longer runs: gate goes on.\n' "$lock_dir/mountaya/release.lock" >&2
  done
}

# ws_check <name> <label> <command...>: one check gate runs in the clone of <name>. Its output goes
# to a log, whose last lines are shown where it fails.
ws_check() {
  ws_check_name=$1
  ws_check_label=$2
  shift 2
  ws_check_log="$ws_logs/$ws_check_name.$(printf '%s' "$ws_check_label" | tr -c 'A-Za-z0-9._-' '_').log"
  if (
    unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE GIT_PREFIX
    cd "$(ws_dir "$ws_check_name")" && "$@"
  ) >"$ws_check_log" 2>&1 </dev/null; then
    printf '✓ %-16s %s\n' "$ws_check_name" "$ws_check_label"
  else
    printf '✗ %-16s %s, the last lines of %s:\n' "$ws_check_name" "$ws_check_label" "$ws_check_log"
    tail -n 15 "$ws_check_log" | sed 's/^/    /'
    ws_failed=$((ws_failed + 1))
  fi
}

gate() {
  ws_locked
  ws_scan
  if [ ! -s "$ws_tmp/.order" ]; then
    echo "No repository checked out beside this one has work the others have not seen: nothing to check."
    return 0
  fi
  ws_logs="$(git rev-parse --path-format=absolute --git-common-dir)/mountaya/gate"
  rm -rf "$ws_logs"
  mkdir -p "$ws_logs"
  ws_failed=0
  # ai as an absolute path, which each check reaches from the clone it runs in.
  ws_ai=$(cd "$(ws_dir ai)" 2>/dev/null && pwd) || ws_ai=""
  for name in $(cat "$ws_tmp/.order"); do
    if ws_task "$name" ci:quick; then
      ws_check "$name" "mise run ci:quick" mise run ci:quick
    else
      printf '! %-16s declares no ci:quick task, so nothing of its gate is checked\n' "$name"
    fi
    if ws_has ai changed && [ -f "$(ws_dir "$name")/.agents/manifest.json" ]; then
      ws_check "$name" "the render of ai (apply.mjs --check)" mise exec -- node "$ws_ai/scripts/apply.mjs" --check .
    fi
    for sibling in $(ws_reads "$name"); do
      ws_has "$sibling" reached || continue
      if ws_task "$name" generate:check; then ws_check "$name" "mise run generate:check" mise run generate:check; fi
      break
    done
  done
  if [ "$ws_failed" -gt 0 ]; then die "$(ws_plural "$ws_failed" check) of gate failed." "Fix each one, then run gate again."; fi
  echo "Every repository the work reaches passes."
}
`.split("\n");
}

function siblingsScript(repo, manifest) {
  const siblings = manifest.siblings ?? [];
  const github = siblings.filter((name) => onGithub(name));
  const reads = siblings.length > 0;
  const fetches = reads && manifest.runner !== "none";
  const bundled = siblingsOnEntire(manifest).length > 0;
  // Where CI fetches a sibling's bundle, the sibling's CI runs say whether one of a pin exists.
  const looksUp = fetches && bundled;
  const publishes = publishesBundles(repo);
  const variable = baseline.siblings.registryVariable;
  const usage = [
    ...(reads ? ["pin [<repository>...]", "check", "status", "sync", "verify [<commit>...]", "at-pins"] : []),
    ...(fetches ? ["checkout"] : []),
    ...(publishes ? ["publish"] : []),
    "impact",
    "gate",
  ].join(" | ");
  // The words that differ where nothing fetches a sibling at its pin.
  const unreachable = fetches ? "CI could never fetch" : "no other clone could fetch";
  const reach = fetches ? "CI" : "another clone";
  const notHere = fetches ? ", and CI fetches that" : "";
  const committedNote = fetches ? ", and CI tests the committed one" : "";
  const statusCi = looksUp ? " and whether its sibling's CI ran on it" : "";
  const missingLock = fetches ? "$lock is missing, so CI cannot know which sibling commits to test against." : "$lock is missing: no sibling commit is pinned yet.";
  const header = fetches
    ? "# The sibling commits CI tests this repository against. Written by `sh .agents/siblings pin`."
    : "# The sibling commits this repository is pinned against. Written by `sh .agents/siblings pin`.";
  return [
    "#!/bin/sh",
    `# ${GENERATED}`,
    "#",
    ...(fetches
      ? [
          "# The commits of the repositories this one's gate reads beside it, pinned in siblings.lock,",
          "# so CI tests exactly what a person tested and a revert restores it.",
          "#",
          "#   sh .agents/siblings pin [<repository>...]   pin each sibling whose HEAD moved, or those named, at its HEAD",
          "#   sh .agents/siblings check                   siblings.lock pins exactly the manifest's siblings",
          `#   sh .agents/siblings status                  each pin beside its sibling's HEAD, work and push${looksUp ? ", and its CI run" : ""}`,
          "#   sh .agents/siblings sync                    pre-commit: pin each sibling whose HEAD moved forward, and stage siblings.lock",
          "#   sh .agents/siblings verify [<commit>...]    pre-push: stop where CI could never fetch a pin those commits carry",
          "#   sh .agents/siblings at-pins                 before a release: stop unless each sibling is checked out, clean, at its pin",
          "#   sh .agents/siblings checkout                in CI: fetch each sibling beside this one, at its pin",
        ]
      : reads
        ? [
            "# The commits of the repositories this one's gate reads beside it, recorded in siblings.lock.",
            "# No CI runner can build this repository, so nothing checks a sibling out at its pin: the gate",
            "# reads each one as it is checked out beside this one.",
            "#",
            "#   sh .agents/siblings pin [<repository>...]   pin each sibling whose HEAD moved, or those named, at its HEAD",
            "#   sh .agents/siblings check                   siblings.lock pins exactly the manifest's siblings",
            "#   sh .agents/siblings status                  each pin beside its sibling's HEAD, work and push",
            "#   sh .agents/siblings sync                    pre-commit: pin each sibling whose HEAD moved forward, and stage siblings.lock",
            "#   sh .agents/siblings verify [<commit>...]    pre-push: stop where a pin those commits carry is on no remote branch",
            "#   sh .agents/siblings at-pins                 before a release: stop unless each sibling is checked out, clean, at its pin",
          ]
        : publishes
          ? ["# The bundles of this repository, which the repositories that read it fetch in CI.", "#"]
          : ["# What the work checked out beside this repository reaches.", "#"]),
    ...(publishes ? ["#   sh .agents/siblings publish                 in CI: publish this commit for the repositories that read this one"] : []),
    "#   sh .agents/siblings impact                  the repositories checked out beside this one that the work reaches, and why",
    "#   sh .agents/siblings gate                    the quick gate of each of them, one at a time, before a change is done",
    "#",
    ...(reads
      ? [
          ...(fetches
            ? [
                "# pin and sync refuse a sibling with uncommitted or untracked files, and a commit no remote",
                "# branch holds, because CI can only fetch what was pushed. A pin may name an unreleased commit",
                "# on any branch: that is how unpublished work is tried here without a release.",
              ]
            : [
                "# pin and sync refuse a sibling with uncommitted or untracked files, and a commit no remote",
                "# branch holds, so a pin always names a commit any clone can fetch. A pin may name an",
                "# unreleased commit on any branch.",
              ]),
          "#",
          "# sync runs before every commit. It first stops the commit while any sibling checked out beside",
          "# this one has uncommitted or untracked files or a HEAD no remote branch holds, naming each one,",
          "# its first uncommitted paths and what to do, whatever the commit does to siblings.lock and",
          "# whatever SIBLINGS_ALLOW_DRIFT names. It then pins the sibling commits the commit was tested",
          "# against. It only moves a pin forward: a sibling behind or diverged from its pin stops the",
          "# commit. It leaves alone a sibling that is not checked out, the pin of each one",
          "# SIBLINGS_ALLOW_DRIFT names (space or comma separated), and every pin of a commit that changes",
          "# siblings.lock itself or concludes a merge. A lock no commit carries yet, as pin writes it",
          "# before a repository's first commit with it, goes into the commit, staged or not.",
          "# Under `git commit <paths>` git commits from an index of its own, which sync cannot stage into:",
          "# it stops there and says what to run instead.",
          "#",
          "# verify runs before every push, on siblings.lock as each pushed commit holds it (the working",
          ...(looksUp
            ? [
                "# tree's, with no commit named). It stops where no remote branch holds a pin, or where the",
                "# sibling's CI never ran on it, so no bundle of it exists; it warns where that run is queued,",
                "# running, failed or cancelled, and where depot cannot say.",
              ]
            : ["# tree's, with no commit named), and stops where no remote branch holds a pin."]),
          ...(fetches ? ["# It also stops a pushed commit that carries no siblings.lock, on which CI's checkout stops."] : []),
          "#",
          "# at-pins runs before a release tags. It stops unless every sibling is checked out",
          "# beside this one, has no uncommitted or untracked files and has its HEAD at its pin, naming each",
          "# one that does not, so the release tags the commit CI tested against those pins. It reads",
          "# only this machine: no remote, no depot.",
          ...(fetches || publishes ? ["#"] : []),
        ]
      : []),
    ...(fetches || publishes
      ? [
          "# CI never clones a repository on Entire: a Depot CI job's token reaches only the repository it",
          "# runs for. The CI of a repository others read publishes every pushed commit as a git bundle to",
          `# Depot's registry, at $${variable}, which every job of the organisation reaches with the token`,
          "# Depot CI injects, and checkout fetches the bundle of the commit siblings.lock pins.",
          ...(github.length > 0 ? ["# A sibling on GitHub is cloned from there."] : []),
          ...(fetches && bundled
            ? ["# checkout waits up to SIBLINGS_WAIT_SECONDS (600) for a bundle its sibling's CI has not", "# published yet."]
            : []),
        ]
      : []),
    "# impact and gate read every repository of the workspace checked out beside this one. A",
    "# repository is changed where it has uncommitted or untracked files, commits its upstream branch",
    "# lacks, or a HEAD other than the commit a repository reading it pins. Every repository that reads",
    "# a changed one is reached too, transitively, and every one ai renders where ai changed. gate runs,",
    "# one repository at a time in the order the pins give, its `mise run ci:quick`, the render check",
    "# where ai changed and `mise run generate:check` where a sibling it reads is reached. It stops",
    "# while a release runs from a repository checked out beside this one.",
    "set -eu",
    ...toTopLevel(
      reads
        ? "Not in a git work tree: .agents/siblings pins the siblings of a clone."
        : publishes
          ? "Not in a git work tree: .agents/siblings publishes the bundles of a clone."
          : "Not in a git work tree: .agents/siblings reads the repositories checked out beside a clone.",
    ),
    ...(reads
      ? [
          `siblings=${sq(siblings.join(" "))}`,
          ...(fetches ? [`github=${sq(github.join(" "))}`] : []),
          ...(looksUp ? [`bundled=${sq(siblingsOnEntire(manifest).join(" "))}`] : []),
          "lock=siblings.lock",
          `header=${sq(header)}`,
        ]
      : []),
    ...(publishes ? [`self=${sq(path.basename(repo))}`] : []),
    "",
    "# problem <what> [<next step>...]: what is wrong, and each thing to do about it.",
    "problem() {",
    "  printf '✗ %s\\n' \"$1\" >&2",
    "  shift",
    "  for step in \"$@\"; do printf '  %s\\n' \"$step\" >&2; done",
    "}",
    'die() { problem "$@"; exit 1; }',
    "",
    ...(reads
      ? [
          "# Where a terminal shows colour, a warning is orange.",
          "if [ -t 2 ] && [ -z \"${NO_COLOR:-}\" ]; then on=$(printf '\\033[38;5;208m'); off=$(printf '\\033[0m'); else on=\"\"; off=\"\"; fi",
          "",
          "# warn <what> [<next step>...]: a problem that stops nothing.",
          "warn() {",
          "  printf '%s! %s%s\\n' \"$on\" \"$1\" \"$off\" >&2",
          "  shift",
          "  for step in \"$@\"; do printf '  %s\\n' \"$step\" >&2; done",
          "}",
          "",
          "# git in ../<name>. A hook runs with GIT_DIR and GIT_INDEX_FILE naming this clone, which the",
          "# sibling's git would otherwise read and write as its own.",
          "sib() {",
          '  sib_dir="../$1"',
          "  shift",
          "  (",
          "    unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE GIT_PREFIX",
          '    git --no-pager -C "$sib_dir" "$@"',
          "  )",
          "}",
          'there() { [ -e "../$1/.git" ]; }',
          "head_of() { sib \"$1\" rev-parse -q --verify 'HEAD^{commit}' 2>/dev/null; }",
          "# changes <name>: the uncommitted and untracked paths of ../<name>, as git status lists them.",
          'changes() { sib "$1" --no-optional-locks status --porcelain --untracked-files=normal 2>/dev/null; }',
          'dirty() { [ -n "$(changes "$1")" ]; }',
          'has() { sib "$1" cat-file -e "$2^{commit}" 2>/dev/null; }',
          "# held <name> <commit>: a remote branch of ../<name> that holds <commit>, origin/main where it does.",
          "held() {",
          "  held_by=$(sib \"$1\" branch -r --contains \"$2\" 2>/dev/null | sed 's/^[* ]*//; / -> /d') || held_by=\"\"",
          "  printf '%s\\n' \"$held_by\" | grep -x origin/main || printf '%s\\n' \"$held_by\" | sed -n 1p",
          "}",
          'pushed() { [ -n "$(held "$1" "$2")" ]; }',
          "short() { if [ -n \"$1\" ]; then printf '%s\\n' \"$1\" | cut -c1-7; else echo none; fi; }",
          'count() { if [ "$1" = 1 ]; then echo "1 commit"; else echo "$1 commits"; fi; }',
          "# named <name> [<name>...]: whether the first is among the others.",
          "named() {",
          "  named_one=$1",
          "  shift",
          '  case " $* " in *" $named_one "*) return 0 ;; esac',
          "  return 1",
          "}",
          "",
          "# subjects <name> <range>: the commits of <range> in ../<name>, one line each, the newest 20.",
          "subjects() {",
          '  subjects_n=$(sib "$1" rev-list --count "$2" 2>/dev/null) || subjects_n=0',
          "  sib \"$1\" log --no-color --oneline --no-decorate -n 20 \"$2\" 2>/dev/null | sed 's/^/    /'",
          '  [ "$subjects_n" -le 20 ] || echo "    ... and $((subjects_n - 20)) more"',
          "}",
          "",
          "# compare <name> <from> <to>: where <to> stands from <from> in ../<name>, in $rel: same, ahead,",
          "# behind, diverged, or unknown where ../<name> lacks either. $rel_n counts the commits only <to>",
          "# has, or only <from> has where <to> is behind; $rel_back, those only <from> has where they diverged.",
          "compare() {",
          "  rel_n=0",
          "  rel_back=0",
          '  if [ "$2" = "$3" ]; then',
          "    rel=same",
          '  elif ! has "$1" "$2" || ! has "$1" "$3"; then',
          "    rel=unknown",
          '  elif sib "$1" merge-base --is-ancestor "$2" "$3"; then',
          "    rel=ahead",
          '    rel_n=$(sib "$1" rev-list --count "$2..$3")',
          '  elif sib "$1" merge-base --is-ancestor "$3" "$2"; then',
          "    rel=behind",
          '    rel_n=$(sib "$1" rev-list --count "$3..$2")',
          "  else",
          "    rel=diverged",
          '    rel_n=$(sib "$1" rev-list --count "$2..$3")',
          '    rel_back=$(sib "$1" rev-list --count "$3..$2")',
          "  fi",
          "}",
          "",
          "# move <name> <from> <to>: how the pin of <name> moves, and the commits it moves over.",
          "move() {",
          '  if [ -z "$2" ]; then',
          '    echo "$lock: $1 pinned at $(short "$3")"',
          "    return 0",
          "  fi",
          '  compare "$1" "$2" "$3"',
          "  case $rel in",
          '    same) echo "$lock: $1 stays at $(short "$3")" ;;',
          "    ahead)",
          '      echo "$lock: $1 $(short "$2") -> $(short "$3"), $(count "$rel_n") forward:"',
          '      subjects "$1" "$2..$3"',
          "      ;;",
          "    behind)",
          '      echo "$lock: $1 $(short "$2") -> $(short "$3"), $(count "$rel_n") back:"',
          '      subjects "$1" "$3..$2"',
          "      ;;",
          "    diverged)",
          '      echo "$lock: $1 $(short "$2") -> $(short "$3"), onto another line of history that leaves $(count "$rel_back") behind:"',
          '      subjects "$1" "$2..$3"',
          "      ;;",
          '    *) echo "$lock: $1 $(short "$2") -> $(short "$3"), from a commit ../$1 does not have" ;;',
          "  esac",
          "}",
          "",
          "# The text of siblings.lock, where it exists, and the commit a lock's text pins a sibling at.",
          'lock_text() { [ ! -f "$lock" ] || cat "$lock"; }',
          "pin_of() { printf '%s\\n' \"$1\" | awk -v n=\"$2\" '!/^#/ && $1 == n { print $2; exit }'; }",
          "",
          "# well_formed <lock text> <label>: dies unless each of its lines pins one full commit of a",
          "# sibling, and no sibling twice.",
          "well_formed() {",
          "  wf_bad=$(printf '%s\\n' \"$1\" | awk -v s=\" $siblings \" '",
          "    /^#/ || NF == 0 { next }",
          '    NF != 2 || $2 !~ /^[0-9a-f]+$/ || length($2) != 40 { print "has a line that is not <repository> <full commit>: " $0; exit }',
          '    index(s, " " $1 " ") == 0 { print "pins " $1 ", which .agents/manifest.json does not list as a sibling"; exit }',
          "    seen[$1]++ { print \"pins \" $1 \" twice\"; exit }')",
          '  [ -z "$wf_bad" ] || die "$2 $wf_bad." "sh .agents/siblings pin"',
          "}",
          "",
          "# pins_every <lock text> <label>: dies unless it pins every sibling.",
          "pins_every() {",
          "  for every_name in $siblings; do",
          '    [ -n "$(pin_of "$1" "$every_name")" ] || die "$2 pins no commit for $every_name." "sh .agents/siblings pin $every_name"',
          "  done",
          "}",
          "",
          "check() {",
          `  [ -f "$lock" ] || die "${missingLock}" "sh .agents/siblings pin"`,
          '  well_formed "$(lock_text)" "$lock"',
          '  pins_every "$(lock_text)" "$lock"',
          "}",
          "",
          "# relock <lock text> [<name>...]: a lock with each named sibling at the HEAD of ../<name>, and",
          "# every other at its pin in <lock text>.",
          "relock() {",
          "  relock_from=$1",
          "  shift",
          "  printf '%s\\n' \"$header\"",
          "  for relock_name in $siblings; do",
          '    if named "$relock_name" "$@"; then',
          '      relock_at=$(head_of "$relock_name") || relock_at=""',
          "    else",
          '      relock_at=$(pin_of "$relock_from" "$relock_name")',
          "    fi",
          '    [ -n "$relock_at" ] || die "$lock pins no commit for $relock_name yet." "sh .agents/siblings pin $relock_name"',
          "    printf '%s %s\\n' \"$relock_name\" \"$relock_at\"",
          "  done",
          "}",
          "",
          "# push_hint <name>: the command that pushes the HEAD of ../<name> to a branch.",
          "push_hint() {",
          '  if hint_branch=$(sib "$1" symbolic-ref -q --short HEAD); then',
          '    echo "git -C ../$1 push origin $hint_branch"',
          "  else",
          '    echo "git -C ../$1 push origin HEAD:refs/heads/<branch>"',
          "  fi",
          "}",
          "",
          "# listed <paths>: the first ten of <paths>, indented beneath a problem, and how many more there are.",
          "listed() {",
          "  listed_n=$(printf '%s\\n' \"$1\" | wc -l | tr -d ' ')",
          "  printf '%s\\n' \"$1\" | sed -n '1,10s/^/    /p' >&2",
          '  [ "$listed_n" -le 10 ] || echo "    ... and $((listed_n - 10)) more" >&2',
          "}",
          "",
          "# settled <name> <commit> <then>: whether ../<name> is clean and a remote branch holds <commit>.",
          "# Says what stands in the way, the first uncommitted paths and what to do, then what; exits nothing.",
          "settled() {",
          "  settled_ok=yes",
          '  if settled_paths=$(changes "$1") && [ -n "$settled_paths" ]; then',
          `    problem "../$1 has uncommitted or untracked files, which ${unreachable}:"`,
          '    listed "$settled_paths"',
          '    echo "  Commit them on a branch and push it, then $3." >&2',
          "    settled_ok=no",
          "  fi",
          '  if ! pushed "$1" "$2"; then',
          `    problem "../$1 is at $(short "$2"), which no remote branch holds, so ${unreachable} it." "$(push_hint "$1")   (any branch will do), then $3."`,
          "    settled_ok=no",
          "  fi",
          '  [ "$settled_ok" = yes ]',
          "}",
          "",
          "# pinnable <name> <commit> <then>: exits unless ../<name> is clean and a remote branch holds <commit>.",
          'pinnable() { settled "$@" || exit 1; }',
          "",
          "# pin [<name>...]: each sibling whose HEAD moved from its pin, or each one named, pinned at its HEAD.",
          "pin() {",
          '  for pin_name in "$@"; do',
          '    case " $siblings " in *" $pin_name "*) ;; *) die "$pin_name is not a sibling of this repository: $siblings" ;; esac',
          "  done",
          "  pin_was=$(lock_text)",
          '  moving=""',
          "  for pin_name in $siblings; do",
          '    if [ "$#" -gt 0 ] && ! named "$pin_name" "$@"; then continue; fi',
          '    if ! there "$pin_name"; then',
          '      if [ "$#" -gt 0 ] || [ -z "$(pin_of "$pin_was" "$pin_name")" ]; then die "../$pin_name is not checked out." "sh .agents/setup"; fi',
          '      echo "../$pin_name is not checked out: its pin stays."',
          "      continue",
          "    fi",
          '    pin_at=$(head_of "$pin_name") || die "../$pin_name has no commit to pin yet."',
          '    if [ "$#" -eq 0 ] && [ "$pin_at" = "$(pin_of "$pin_was" "$pin_name")" ]; then',
          '      if dirty "$pin_name"; then echo "../$pin_name has uncommitted or untracked files: its pin is its HEAD, without them."; fi',
          "      continue",
          "    fi",
          '    pinnable "$pin_name" "$pin_at" "pin again"',
          '    moving="$moving $pin_name"',
          "  done",
          "  # shellcheck disable=SC2086 # one word per sibling",
          '  pin_now=$(relock "$pin_was" $moving) || exit 1',
          "  [ \"$pin_now\" = \"$pin_was\" ] || printf '%s\\n' \"$pin_now\" >\"$lock\"",
          '  if [ -z "$moving" ]; then',
          '    echo "Each sibling checked out beside this one is at its pin."',
          "    return 0",
          "  fi",
          '  for pin_name in $moving; do move "$pin_name" "$(pin_of "$pin_was" "$pin_name")" "$(pin_of "$pin_now" "$pin_name")"; done',
          "}",
          "",
          "# sync: before a commit, every sibling checked out beside this one is committed and pushed, or",
          "# the commit stops, naming each one that is not and what to do. Then each sibling whose HEAD moved",
          "# forward from the pin that commit carries is pinned at its HEAD, and siblings.lock staged, so the",
          "# commit pins what it was tested against. A commit that changes siblings.lock itself, or concludes",
          "# a merge, keeps the pins it sets; a sibling behind or diverged from its pin stops the commit, as",
          "# pinning it would move the pin back.",
          "sync_lock() {",
          "  allow=$(printf '%s\\n' \"${SIBLINGS_ALLOW_DRIFT:-}\" | tr ',' ' ')",
          "  for sync_name in $allow; do",
          '    case " $siblings " in *" $sync_name "*) ;; *) warn "SIBLINGS_ALLOW_DRIFT names $sync_name, which is not a sibling of this repository: $siblings" ;; esac',
          "  done",
          "  # The checks ran on each sibling as it stands, so each one is committed and pushed, whatever this",
          "  # commit does to siblings.lock and whatever SIBLINGS_ALLOW_DRIFT names. Every one that is not is",
          "  # named before the commit stops.",
          '  sync_unsettled=""',
          "  for sync_name in $siblings; do",
          '    there "$sync_name" || continue',
          '    if ! sync_at=$(head_of "$sync_name"); then',
          `      problem "../$sync_name has no commit yet, so ${unreachable} it." "Commit its work on a branch and push it, then commit again."`,
          '      sync_unsettled="$sync_unsettled $sync_name"',
          "      continue",
          "    fi",
          '    settled "$sync_name" "$sync_at" "commit again" || sync_unsettled="$sync_unsettled $sync_name"',
          "  done",
          '  [ -z "$sync_unsettled" ] || exit 1',
          "  # The lock this commit carries: the one in the index git commits from, else the working tree's.",
          '  if sync_staged=$(git show ":$lock" 2>/dev/null); then',
          "    sync_index=$sync_staged",
          "    sync_tracked=yes",
          "  else",
          '    sync_index=""',
          "    sync_tracked=no",
          "    sync_staged=$(lock_text)",
          "  fi",
          '  sync_head=$(git show "HEAD:$lock" 2>/dev/null) || sync_head=""',
          '  if [ "$sync_index" != "$sync_head" ]; then',
          '    echo "$lock changes in this commit, which keeps the pins it sets."',
          "    return 0",
          "  fi",
          "  if git rev-parse -q --verify MERGE_HEAD >/dev/null; then",
          '    echo "This commit concludes a merge, which keeps the pins of $lock as the merge sets them."',
          "    return 0",
          "  fi",
          '  moving=""',
          "  for sync_name in $siblings; do",
          '    sync_was=$(pin_of "$sync_staged" "$sync_name")',
          '    if ! there "$sync_name"; then',
          '      if [ -n "$sync_was" ]; then',
          `        echo "../$sync_name is not checked out beside this one: its pin stays at $(short "$sync_was")${notHere}."`,
          "      else",
          '        echo "../$sync_name is not checked out beside this one, and nothing pins it yet."',
          "      fi",
          "      continue",
          "    fi",
          '    sync_at=$(head_of "$sync_name") || sync_at=""',
          '    [ "$sync_at" != "$sync_was" ] || continue',
          "    # shellcheck disable=SC2086 # one word per name",
          '    if named "$sync_name" $allow; then',
          '      echo "SIBLINGS_ALLOW_DRIFT: ../$sync_name is at $(short "$sync_at"), and its pin stays at $(short "$sync_was")."',
          "      continue",
          "    fi",
          '    if [ -n "$sync_was" ]; then',
          '      compare "$sync_name" "$sync_was" "$sync_at"',
          '      sync_leave="Or leave its pin where it is: SIBLINGS_ALLOW_DRIFT=$sync_name git commit ..."',
          '      sync_back="To pin it back on purpose: sh .agents/siblings pin $sync_name && git add $lock, then commit again."',
          '      sync_bring="Bring ../$sync_name to its pin, then commit again: git -C ../$sync_name switch --detach $sync_was, or pull its branch."',
          "      case $rel in",
          "        ahead) ;;",
          '        behind) die "../$sync_name is at $(short "$sync_at"), $(count "$rel_n") behind its pin $(short "$sync_was"), and a commit only moves a pin forward." "$sync_bring" "$sync_back" "$sync_leave" ;;',
          '        diverged) die "../$sync_name is at $(short "$sync_at"), which diverged from its pin $(short "$sync_was") ($(count "$rel_n") only here, $(count "$rel_back") only at the pin), and a commit only moves a pin forward." "$sync_bring" "$sync_back" "$sync_leave" ;;',
          '        *) die "../$sync_name does not have its pin $(short "$sync_was"), so whether its HEAD moves the pin forward is not known." "git -C ../$sync_name fetch, then commit again." "$sync_leave" ;;',
          "      esac",
          "    fi",
          '    moving="$moving $sync_name"',
          "  done",
          '  if [ -z "$moving" ]; then',
          `    # A lock no commit carries yet, as pin writes it before the first commit with it: ${fetches ? "CI stops on a commit without one" : "a commit without one pins nothing"},`,
          "    # so this commit carries it, staged or not.",
          '    [ "$sync_tracked" = no ] && [ -f "$lock" ] || return 0',
          "  fi",
          "  # shellcheck disable=SC2086 # one word per sibling",
          '  sync_now=$(relock "$sync_staged" $moving) || exit 1',
          "  # `git commit <paths>` commits from an index of its own, next-index-<pid>.lock: what is staged",
          "  # there is committed, and the index git keeps afterwards never hears of it.",
          '  case "${GIT_INDEX_FILE:-}" in',
          "    next-index-*.lock | */next-index-*.lock)",
          '      [ -n "$moving" ] || die "$lock is not committed yet, and \\`git commit <paths>\\` commits from an index of its own, which this hook cannot stage it into." "Commit again with $lock among the paths: git commit <paths> $lock"',
          '      sync_moves=""',
          '      for sync_name in $moving; do sync_moves="$sync_moves, $sync_name $(short "$(pin_of "$sync_staged" "$sync_name")") -> $(short "$(pin_of "$sync_now" "$sync_name")")"; done',
          "      # shellcheck disable=SC2086 # one word per sibling",
          '      die "$lock must move (${sync_moves#, }), and \\`git commit <paths>\\` commits from an index of its own, which this hook cannot stage it into." \\',
          '        "sh .agents/siblings pin$moving" \\',
          '        "Then commit again with $lock among the paths: git commit <paths> $lock" \\',
          "        \"Or leave the pins where they are: SIBLINGS_ALLOW_DRIFT=$(echo $moving | tr ' ' ',') git commit <paths>\"",
          "      ;;",
          "  esac",
          "  sync_current=$(lock_text)",
          '  if [ "$sync_tracked" = yes ] && [ "$sync_current" != "$sync_staged" ] && [ "$sync_current" != "$sync_now" ]; then',
          '    die "$lock has changes that are not staged, which pinning here would overwrite." "Stage them (git add $lock) or drop them (git restore $lock), then commit again."',
          "  fi",
          "  printf '%s\\n' \"$sync_now\" >\"$lock\"",
          '  git add -- "$lock"',
          '  for sync_name in $moving; do move "$sync_name" "$(pin_of "$sync_staged" "$sync_name")" "$(pin_of "$sync_now" "$sync_name")"; done',
          '  echo "$lock is staged: this commit pins the sibling commits it was tested against."',
          "}",
          "",
          "# row <label> <text>: a line of status.",
          "row() { printf '  %-7s %s\\n' \"$1\" \"$2\"; }",
          "",
          "# status: each pin beside the HEAD of its sibling, whether the sibling has uncommitted work,",
          `# whether a remote branch holds the pin${statusCi}. Reads only.`,
          "status() {",
          "  status_text=$(lock_text)",
          '  well_formed "$status_text" "$lock"',
          '  if [ ! -f "$lock" ]; then',
          '    echo "$lock is missing: no sibling is pinned yet (sh .agents/siblings pin)."',
          '  elif [ -n "$(git --no-optional-locks status --porcelain -- "$lock" 2>/dev/null)" ]; then',
          `    echo "$lock has changes not committed yet${committedNote}."`,
          "  fi",
          "  for status_name in $siblings; do",
          '    status_pin=$(pin_of "$status_text" "$status_name")',
          '    echo ""',
          '    echo "$status_name"',
          '    if [ -z "$status_pin" ]; then',
          '      row pin "none (sh .agents/siblings pin $status_name)"',
          '    elif there "$status_name" && has "$status_name" "$status_pin"; then',
          "      row pin \"$(sib \"$status_name\" log --no-color -1 --format='%h %s' \"$status_pin\")\"",
          "    else",
          '      row pin "$(short "$status_pin")"',
          "    fi",
          '    if ! there "$status_name"; then',
          '      row HEAD "none here: ../$status_name is not checked out"',
          "      continue",
          "    fi",
          '    status_at=$(head_of "$status_name") || status_at=""',
          '    if [ -z "$status_at" ]; then',
          '      row HEAD "none: ../$status_name has no commit"',
          '    elif [ -z "$status_pin" ]; then',
          '      row HEAD "$(short "$status_at"), not pinned"',
          "    else",
          '      compare "$status_name" "$status_pin" "$status_at"',
          "      case $rel in",
          '        same) row HEAD "at the pin" ;;',
          "        ahead)",
          '          row HEAD "$(short "$status_at"), $(count "$rel_n") ahead of the pin:"',
          '          subjects "$status_name" "$status_pin..$status_at"',
          "          ;;",
          "        behind)",
          '          row HEAD "$(short "$status_at"), $(count "$rel_n") behind the pin:"',
          '          subjects "$status_name" "$status_at..$status_pin"',
          "          ;;",
          '        diverged) row HEAD "$(short "$status_at"), diverged from the pin: $(count "$rel_n") only here, $(count "$rel_back") only at the pin" ;;',
          '        *) row HEAD "$(short "$status_at"), and ../$status_name does not have the pin (git -C ../$status_name fetch)" ;;',
          "      esac",
          "    fi",
          '    if dirty "$status_name"; then row tree "uncommitted or untracked files"; else row tree clean; fi',
          '    [ -n "$status_pin" ] || continue',
          '    if ! has "$status_name" "$status_pin"; then',
          '      row pushed "not known: ../$status_name does not have the pin"',
          '    elif status_held=$(held "$status_name" "$status_pin") && [ -n "$status_held" ]; then',
          '      row pushed "yes, on $status_held"',
          "    else",
          `      row pushed "no: no remote branch holds the pin, so ${unreachable} it"`,
          "    fi",
          ...(looksUp ? [
            '    case " $bundled " in',
            '      *" $status_name "*)',
            '        ci_run "$status_name" "$status_pin"',
            "        case $ci in",
            '          none) row CI "never ran on the pin, so no bundle of it exists" ;;',
            '          unknown) row CI "not checked: $ci_why" ;;',
            '          *) row CI "$ci on the pin (run $ci_id)" ;;',
            "        esac",
            "        ;;",
            "    esac",
          ] : []),
          "  done",
          "}",
          "",
          "# at_pins: before a release tags, each sibling is checked out, has no uncommitted or",
          "# untracked files and has its HEAD at its pin, so the release tags what CI tested against those",
          "# pins. Names every sibling that is not, and what to do, then exits 1. Reads only this machine.",
          "at_pins() {",
          `  [ -f "$lock" ] || die "${missingLock}" "sh .agents/siblings pin, then commit $lock."`,
          "  at_text=$(lock_text)",
          '  well_formed "$at_text" "$lock"',
          '  at_off=""',
          "  for at_name in $siblings; do",
          '    at_pin=$(pin_of "$at_text" "$at_name")',
          '    if [ -z "$at_pin" ]; then',
          '      problem "$lock pins no commit for $at_name." "sh .agents/siblings pin $at_name, then commit $lock."',
          '      at_off="$at_off $at_name"',
          "      continue",
          "    fi",
          '    if ! there "$at_name"; then',
          '      problem "../$at_name is not checked out, so whether it is at its pin $(short "$at_pin") is not known." "sh .agents/setup, then bring it to its pin: git -C ../$at_name switch --detach $at_pin"',
          '      at_off="$at_off $at_name"',
          "      continue",
          "    fi",
          '    at_head=$(head_of "$at_name") || at_head=""',
          '    if [ "$at_head" != "$at_pin" ]; then',
          '      at_bring="Bring it to its pin: git -C ../$at_name switch --detach $at_pin"',
          '      at_move="Or pin it where it is, in a commit of its own: sh .agents/siblings pin $at_name && git add $lock && git commit"',
          '      if [ -z "$at_head" ]; then',
          '        problem "../$at_name has no commit, and its pin is $(short "$at_pin")." "$at_bring"',
          "      else",
          '        compare "$at_name" "$at_pin" "$at_head"',
          "        case $rel in",
          '          ahead) problem "../$at_name is at $(short "$at_head"), $(count "$rel_n") ahead of its pin $(short "$at_pin")." "$at_bring" "$at_move" ;;',
          '          behind) problem "../$at_name is at $(short "$at_head"), $(count "$rel_n") behind its pin $(short "$at_pin")." "$at_bring" "$at_move" ;;',
          '          diverged) problem "../$at_name is at $(short "$at_head"), which diverged from its pin $(short "$at_pin") ($(count "$rel_n") only here, $(count "$rel_back") only at the pin)." "$at_bring" "$at_move" ;;',
          '          *) problem "../$at_name is at $(short "$at_head"), and does not have its pin $(short "$at_pin")." "git -C ../$at_name fetch, then bring it to its pin: git -C ../$at_name switch --detach $at_pin" ;;',
          "        esac",
          "      fi",
          '      at_off="$at_off $at_name"',
          "    fi",
          '    if at_paths=$(changes "$at_name") && [ -n "$at_paths" ]; then',
          '      problem "../$at_name has uncommitted or untracked files, so it is not what $lock pins:"',
          '      listed "$at_paths"',
          '      echo "  Commit them on a branch and push it, then pin it in a commit of its own: sh .agents/siblings pin $at_name" >&2',
          '      echo "  Or set them aside, where they are not meant to ship: git -C ../$at_name stash --include-untracked" >&2',
          '      case " $at_off " in *" $at_name "*) ;; *) at_off="$at_off $at_name" ;; esac',
          "    fi",
          "  done",
          '  [ -z "$at_off" ] || exit 1',
          '  echo "Every sibling is checked out clean at its pin."',
          "}",
          "",
          "# verify [<commit>...]: before a push, siblings.lock as each pushed commit holds it, or as the",
          `# working tree holds it with no commit named. Exits 1 where a pin could never reach ${reach}${fetches ? ", or where a commit carries no lock, which CI's checkout stops on" : ""}.`,
          "verify() {",
          "  verify_blocked=no",
          '  verify_seen=" "',
          '  [ "$#" -gt 0 ] || set -- ""',
          '  for verify_commit in "$@"; do',
          ...(fetches
            ? [
                '    if [ -z "$verify_commit" ]; then',
                '      if [ ! -f "$lock" ]; then',
                `        problem "${missingLock}" "sh .agents/siblings pin"`,
                "        verify_blocked=yes",
                "        continue",
                "      fi",
                "      verify_text=$(lock_text)",
                "      verify_label=$lock",
                '    elif ! verify_text=$(git show "$verify_commit:$lock" 2>/dev/null); then',
                "      # CI checks each sibling out at the pin the pushed commit carries, and stops on a commit",
                "      # that carries none: a clone whose hooks were never installed commits one.",
                '      problem "$(short "$verify_commit") carries no $lock, so CI cannot know which sibling commits to test it against." "sh .agents/siblings pin, then commit $lock and push again."',
                "      verify_blocked=yes",
                "      continue",
                "    else",
                '      verify_label="$lock at $(short "$verify_commit")"',
                "    fi",
              ]
            : [
                '    if [ -z "$verify_commit" ]; then',
                '      [ -f "$lock" ] || continue',
                "      verify_text=$(lock_text)",
                "      verify_label=$lock",
                "    else",
                "      # A commit without a lock pins nothing.",
                '      verify_text=$(git show "$verify_commit:$lock" 2>/dev/null) || continue',
                '      verify_label="$lock at $(short "$verify_commit")"',
                "    fi",
              ]),
          '    well_formed "$verify_text" "$verify_label"',
          '    pins_every "$verify_text" "$verify_label"',
          "    for verify_name in $siblings; do",
          '      verify_pin=$(pin_of "$verify_text" "$verify_name")',
          '      case "$verify_seen" in *" $verify_name@$verify_pin "*) continue ;; esac',
          '      verify_seen="$verify_seen$verify_name@$verify_pin "',
          '      fetchable "$verify_name" "$verify_pin" || verify_blocked=yes',
          "    done",
          "  done",
          '  [ "$verify_blocked" = no ] || exit 1',
          "}",
          "",
          `# fetchable <name> <commit>: says what stops <commit> reaching ${reach}, and returns 1 where something does.`,
          "fetchable() {",
          '  if ! there "$1"; then',
          '    echo "../$1 is not checked out, so its pin $(short "$2") is not checked here."',
          "    return 0",
          "  fi",
          '  if ! has "$1" "$2"; then',
          '    warn "$1 is pinned at $(short "$2"), which ../$1 does not have, so whether a remote branch holds it is not checked." "git -C ../$1 fetch, then push again to check it."',
          '  elif ! pushed "$1" "$2"; then',
          `    problem "$1 is pinned at $(short "$2"), which no remote branch of ../$1 holds, so ${unreachable} it." "git -C ../$1 push origin $2:refs/heads/<branch>   (any branch will do), then push again."`,
          "    return 1",
          "  fi",
          ...(looksUp ? [
            '  case " $bundled " in *" $1 "*) ;; *) return 0 ;; esac',
            '  ci_run "$1" "$2"',
            "  case $ci in",
            "    finished) ;;",
            "    queued | running) warn \"$1 is pinned at $(short \"$2\"), where its CI is $ci (run $ci_id). CI's checkout here waits for the bundle that run publishes.\" ;;",
            "    failed | cancelled)",
            '      warn "$1 is pinned at $(short "$2"), where its CI $ci (run $ci_id)." \\',
            '        "Its first step publishes the bundle, so CI here can almost certainly fetch it still. Read the run: depot ci logs $ci_id"',
            "      ;;",
            "    none)",
            '      problem "$1 is pinned at $(short "$2"), which its CI never ran on, so no bundle of it exists for CI here to fetch." \\',
            '        "Pushed a moment ago? Wait for its run to start, then push again." \\',
            '        "Else push it to a branch of its own, which runs its CI: git -C ../$1 push origin $2:refs/heads/<branch>" \\',
            '        "Or pin a commit its CI ran on: sh .agents/siblings pin $1"',
            "      return 1",
            "      ;;",
            '    unknown) warn "$1 is pinned at $(short "$2"), and whether its CI ran there is not checked: $ci_why." ;;',
            '    *) warn "$1 is pinned at $(short "$2"), where its CI run is $ci (run $ci_id)." ;;',
            "  esac",
          ] : []),
          "  return 0",
          "}",
          "",
          ...(looksUp ? [
            "# ci_run <name> <commit>: the latest CI run of ../<name> on <commit>, as Depot lists it. $ci is the",
            "# status of its ci.yml (queued, running, finished, failed or cancelled) and $ci_id the run's id; or",
            "# $ci is none where its CI never ran on <commit>, or unknown where Depot cannot say, and $ci_why says why.",
            "ci_run() {",
            "  ci=unknown",
            '  ci_id=""',
            '  ci_why=""',
            '  ci_url=$(sib "$1" remote get-url origin 2>/dev/null) || ci_url=""',
            '  case "$ci_url" in',
            '    */et/*/*) ci_repo="et/${ci_url#*/et/}" ;;',
            "    *)",
            '      ci_why="../$1 has no origin on Entire to look its CI up by"',
            "      return 0",
            "      ;;",
            "  esac",
            "  ci_repo=${ci_repo%/}",
            "  ci_repo=${ci_repo%.git}",
            '  ci_depot=$(command -v depot 2>/dev/null) || ci_depot=$(mise which depot 2>/dev/null) || ci_depot=""',
            '  if [ -z "$ci_depot" ]; then',
            '    ci_why="depot is not installed (mise.toml pins it: mise install)"',
            "    return 0",
            "  fi",
            '  ci_jq=$(command -v jq 2>/dev/null) || ci_jq=$(mise which jq 2>/dev/null) || ci_jq=""',
            '  if [ -z "$ci_jq" ]; then',
            '    ci_why="jq, which reads depot\'s answers, is not installed (mise.toml pins it: mise install)"',
            "    return 0",
            "  fi",
            "  # Every status: with none named, depot lists queued and running runs alone.",
            '  if ! ci_out=$("$ci_depot" ci run list --repo "$ci_repo" --sha "$2" --status queued --status running --status finished --status failed --status cancelled -n 50 --output json </dev/null 2>&1); then',
            "    ci_why=\"depot cannot list its CI runs: $(printf '%s\\n' \"$ci_out\" | sed -n 1p)\"",
            "    return 0",
            "  fi",
            "  # Depot lists a run for each push, and others on the same commit (a tag's push, which runs",
            "  # mirror.yml alone, \`depot ci run\` on uncommitted work, a schedule) that publish no bundle: CI's",
            "  # is the newest one a push of a branch started, the latest created_at, and on a tie the first",
            "  # listed, as depot lists the newest first.",
            String.raw`  ci_id=$(printf '%s\n' "$ci_out" | "$ci_jq" -r '[(. // [])[] | select(.trigger == "push" and ((.ref // "") | startswith("refs/heads/")))] | to_entries | sort_by([(.value.created_at // ""), -.key]) | last | .value.run_id // empty' 2>/dev/null) || {`,
            '    ci_id=""',
            String.raw`    ci_why="depot's list of runs is no JSON: $(printf '%s\n' "$ci_out" | sed -n 1p)"`,
            "    return 0",
            "  }",
            '  if [ -z "$ci_id" ]; then',
            "    ci=none",
            "    return 0",
            "  fi",
            "  # The run's own status is the worst of every workflow the push started, mirror.yml's among",
            "  # them, whose failure says nothing of the gate: CI's is the status of the run's ci.yml.",
            '  if ! ci_out=$("$ci_depot" ci status "$ci_id" --output json </dev/null 2>&1); then',
            String.raw`    ci_why="depot cannot describe run $ci_id: $(printf '%s\n' "$ci_out" | sed -n 1p)"`,
            "    return 0",
            "  fi",
            String.raw`  ci=$(printf '%s\n' "$ci_out" | "$ci_jq" -r '[.workflows[]? | select(.workflow_path == "ci.yml" or ((.workflow_path // "") | endswith("/ci.yml")))][0].status // empty' 2>/dev/null) || ci=""`,
            '  if [ -z "$ci" ]; then',
            "    ci=unknown",
            '    ci_why="depot describes no ci.yml in run $ci_id"',
            "  fi",
            "}",
            "",
            "",
          ] : []),
        ]
      : []),
    ...((fetches && bundled) || publishes
      ? [
          "# The registry, logged in to once per job with the token Depot CI injects.",
          "registry() {",
          `  [ -n "\${${variable}:-}" ] || die "${variable} is not set: the Depot CI variable naming where the sibling bundles are." "depot ci vars add ${variable} --value '<org-id>.registry.depot.dev/siblings'"`,
          '  [ -n "${DEPOT_TOKEN:-}" ] || die "DEPOT_TOKEN is not set: only a Depot CI job reaches the bundles, with the token it injects."',
          '  command -v oras >/dev/null 2>&1 || die "oras is not on PATH. mise.toml pins it." "mise install"',
          '  [ -z "${logged_in:-}" ] || return 0',
          `  printf '%s' "$DEPOT_TOKEN" | oras login --username x-token --password-stdin "\${${variable}%%/*}" >/dev/null`,
          "  logged_in=1",
          "}",
          "",
        ]
      : []),
    ...(publishes
      ? [
          "# This commit as a bundle at a tag of its own, and at main too when it is main.",
          "publish() {",
          "  registry",
          "  commit=$(git rev-parse HEAD)",
          "  committed=$(git show -s --format=%ct HEAD)",
          "  # Inside the clone, never a temporary directory: oras runs from here, and mise's shim takes",
          "  # the version from the mise.toml of the directory it runs in.",
          '  work="$(git rev-parse --absolute-git-dir)/mountaya/siblings"',
          '  rm -rf "$work"',
          '  mkdir -p "$work"',
          "  # HEAD and every branch the checkout fetched, so a reader can tell whether a commit is on main.",
          '  git bundle create --quiet "$work/$self.bundle" HEAD --remotes',
          `  (cd "$work" && oras push --artifact-type application/vnd.mountaya.sibling.v1 --annotation "org.opencontainers.image.revision=$commit" --annotation "com.mountaya.sibling.committed=$committed" "$${variable}/$self:$commit" "$self.bundle:application/x-git-bundle" >/dev/null)`,
          "  printf '%s at %s published\\n' \"$self\" \"$commit\"",
          '  [ "$commit" = "$(git rev-parse -q --verify refs/remotes/origin/main || true)" ] || { rm -rf "$work"; return 0; }',
          "  # main only moves forward: a run that lost the race to a newer push of main leaves main there.",
          "  # History says which is newer where one descends from the other. Where main was rewritten, or",
          "  # was pushed after this checkout, which therefore lacks it, the commit times do.",
          `  current=$(oras manifest fetch "$${variable}/$self:main" 2>/dev/null || true)`,
          "  at=$(printf '%s' \"$current\" | sed -n 's/.*\"org\\.opencontainers\\.image\\.revision\": *\"\\([0-9a-f]*\\)\".*/\\1/p')",
          "  then_committed=$(printf '%s' \"$current\" | sed -n 's/.*\"com\\.mountaya\\.sibling\\.committed\": *\"\\([0-9]*\\)\".*/\\1/p')",
          '  known=no',
          '  [ -z "$at" ] || ! git cat-file -e "$at^{commit}" 2>/dev/null || known=yes',
          '  if [ -z "$at" ]; then',
          "    newer=yes",
          '  elif [ "$known" = yes ] && git merge-base --is-ancestor "$at" "$commit"; then',
          "    newer=yes",
          '  elif [ "$known" = yes ] && git merge-base --is-ancestor "$commit" "$at"; then',
          "    newer=no",
          '  elif [ "$committed" -gt "${then_committed:-0}" ]; then',
          "    newer=yes",
          "  else",
          "    newer=no",
          "  fi",
          '  if [ "$newer" = yes ]; then',
          `    oras tag "$${variable}/$self:$commit" main >/dev/null`,
          "    printf '%s main is %s\\n' \"$self\" \"$commit\"",
          "  else",
          "    printf '%s main stays at %s, newer than %s\\n' \"$self\" \"$at\" \"$commit\"",
          "  fi",
          '  rm -rf "$work"',
          "}",
          "",
        ]
      : []),
    ...(fetches && bundled
      ? [
          "# ../<name> at <commit>, from the bundle its own CI published, with origin/main where its main is now.",
          "# A bundle its CI has not published yet is waited for, SIBLINGS_WAIT_SECONDS at most, polling",
          "# every 15 seconds.",
          "fetch_bundle() {",
          "  registry",
          "  # Inside the clone, as for publish: mise's shim resolves oras from here.",
          '  work="$(git rev-parse --absolute-git-dir)/mountaya/siblings/$1"',
          '  rm -rf "$work"',
          '  mkdir -p "$work"',
          "  fetched=no",
          `  if out=$(oras pull --output "$work/at" "$${variable}/$1:$2" 2>&1); then fetched=yes; fi`,
          "  waited=0",
          '  if [ "$fetched" = no ]; then',
          "    limit=${SIBLINGS_WAIT_SECONDS:-600}",
          '    case "$limit" in \'\' | *[!0-9]*) die "SIBLINGS_WAIT_SECONDS is $limit: it must be a number of seconds." ;; esac',
          "    [ \"$limit\" -eq 0 ] || printf 'No bundle of %s at %s yet: waiting up to %ss for its CI to publish it.\\n' \"$1\" \"$2\" \"$limit\"",
          '    while [ "$waited" -lt "$limit" ]; do',
          "      step=15",
          '      [ $((limit - waited)) -ge 15 ] || step=$((limit - waited))',
          '      sleep "$step"',
          "      waited=$((waited + step))",
          `      if oras manifest fetch "$${variable}/$1:$2" >/dev/null 2>&1 && out=$(oras pull --output "$work/at" "$${variable}/$1:$2" 2>&1); then`,
          "        fetched=yes",
          "        break",
          "      fi",
          "      printf '  none after %ss\\n' \"$waited\"",
          "    done",
          "  fi",
          '  if [ "$fetched" = no ]; then',
          "    printf '%s\\n' \"$out\" >&2",
          '    waited_for=""',
          '    [ "$waited" -eq 0 ] || waited_for=", after ${waited}s of waiting for one"',
          `    die "The registry holds no bundle of $1 at $2\${waited_for:-}." "$1's CI publishes one as the first step of every run: re-run its CI on $2, or re-pin $1 at a commit its CI ran on (sh .agents/siblings pin $1)."`,
          "  fi",
          `  if ! out=$(oras pull --output "$work/main" "$${variable}/$1:main" 2>&1); then`,
          "    printf '%s\\n' \"$out\" >&2",
          `    die "The registry holds no bundle of $1's main." "$1's CI publishes it on every push of main: re-run its last run on main."`,
          "  fi",
          '  git -c init.defaultBranch=main init --quiet "../$1"',
          '  git -C "../$1" fetch --quiet "$work/at/$1.bundle" HEAD \'+refs/remotes/origin/*:refs/remotes/origin/*\'',
          '  git -C "../$1" fetch --quiet "$work/main/$1.bundle" \'+refs/remotes/origin/main:refs/remotes/origin/main\'',
          '  rm -rf "$work"',
          "}",
          "",
        ]
      : []),
    ...(fetches
      ? [
          "checkout() {",
          "  check",
          "  for name in $siblings; do",
          '    [ ! -e "../$name" ] || die "../$name already exists, and checkout never overwrites one."',
          '    commit=$(pin_of "$(lock_text)" "$name")',
          "    printf '%s at %s\\n' \"$name\" \"$commit\"",
          '    case " $github " in',
          `      *" $name "*) git clone --quiet --no-checkout ${sq(baseline.forge.githubWeb)}/"$name.git" "../$name" ;;`,
          ...(bundled ? ['      *) fetch_bundle "$name" "$commit" ;;'] : []),
          "    esac",
          '    git -C "../$name" checkout --quiet --detach "$commit"',
          "  done",
          "}",
          "",
        ]
      : []),
    ...workspaceShell(repo),
    'case "${1:-}" in',
    ...(reads ? ['  pin) shift; pin "$@" ;;', "  check) check ;;", "  status) status ;;", "  sync) sync_lock ;;", '  verify) shift; verify "$@" ;;', "  at-pins) at_pins ;;"] : []),
    ...(fetches ? ["  checkout) checkout ;;"] : []),
    ...(publishes ? ["  publish) publish ;;"] : []),
    "  impact) impact ;;",
    "  gate) gate ;;",
    "  -h | --help) sed -n '2,/^set -eu$/p' \"$0\" | sed -n 's/^# \\{0,1\\}//p' ;;",
    `  *) die "Usage: sh .agents/siblings ${usage}" ;;`,
    "esac",
    "",
  ].join("\n");
}

// scripts/lib/release.sh, in every public repository (`forge.mirrors`): what each one's release
// script shares, so that every release reads its state the same way. Its steps take the state they
// start from on Entire, on the mirror and in the clone, never from a file of their own, so a
// release run again resumes where it stopped (baseline `release`).
function releaseShell(repo) {
  const name = path.basename(repo);
  return String.raw`#!/usr/bin/env bash
# ${GENERATED}
#
# What every release script shares (ai/workspace/baseline.json, \`release\`): the command line every
# release reads, whether CI passed on a commit, where a tag stands on Entire and on the mirror, a
# tag's notes from CHANGELOG.md, what a version script writes and how, the push of a tag alone, the
# wait for the mirror's run, the siblings at their pins and the licence an SDK ships, ci:local once
# per commit with the tree left clean, the lock gate respects, the devices a local suite runs on,
# and the credentials, from 1Password or the macOS Keychain. Each step reads where it stands from the
# remotes, the registries and the clone, so a release run again resumes where it stopped.
#
# Sourced, never executed, after lib/common.sh: . "$(dirname "$0")/lib/release.sh", and from a
# script one folder down: . "$(dirname "$0")/../lib/release.sh"
# bash 3.2, because macOS still ships it as /bin/bash, and safe under \`set -euo pipefail\`.

RELEASE_REPO=${sq(name)}
RELEASE_KEY=${sq(repoKey(name))}
# The read-only mirror on GitHub, which mirror.yml pushes every release tag to from Entire, then
# makes its GitHub Release. RELEASE_MIRROR_URL names another, a stand-in for a test.
RELEASE_MIRROR="$(printf '%s' "$(printenv RELEASE_MIRROR_URL || echo ${sq(mirrorUrl(name))})" | sed 's#/$##')"
RELEASE_KEYCHAIN_SERVICE=${sq(baseline.release.keychainService)}

# release_git_dir: the git directory every worktree of the clone shares, where a release keeps
# what passed on a commit and its lock.
release_git_dir() { git rev-parse --path-format=absolute --git-common-dir; }

# release_refuse <text>: one refusal, with what to do; release_refused lists them all and stops.
release_refusals=()
release_refuse() { release_refusals+=("$1"); }
release_refused() {
  [ "${"$"}{#release_refusals[@]}" -gt 0 ] || return 0
  {
    echo ""
    echo "${"$"}{PF_RED}${"$"}{PF_BOLD}✗ The release of $1 is refused.${"$"}{PF_RESET}"
    for refusal in "${"$"}{release_refusals[@]}"; do
      echo ""
      echo "$refusal"
    done
    echo ""
  } >&2
  exit 1
}

# release_is_version <text>: MAJOR.MINOR.PATCH, each a number with no leading zero.
release_is_version() { printf '%s\n' "$1" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'; }

# release_newer <a> <b>: whether version a comes after version b.
release_newer() {
  local a1 a2 a3 b1 b2 b3
  IFS=. read -r a1 a2 a3 <<<"$1"
  IFS=. read -r b1 b2 b3 <<<"$2"
  [ "$a1" -gt "$b1" ] && return 0
  [ "$a1" -lt "$b1" ] && return 1
  [ "$a2" -gt "$b2" ] && return 0
  [ "$a2" -lt "$b2" ] && return 1
  [ "$a3" -gt "$b3" ]
}

# release_script: the running script's path from the repository's root, which a hint to run it
# again names, whichever folder of scripts/ it sits in.
release_script() {
  local at="/$0"
  printf 'scripts/%s' "${"$"}{at##*/scripts/}"
}

# release_args <options> <argument>...: a release script's command line, read the one way every
# release reads it. The version, given once at most, goes into $release_version. --yes, --check and
# --credentials, which every release takes, and each option <options> names beside them (devices,
# forget), set $release_opt_<option> to 1, each 0 where not given. --dry-run and --skip-gate are
# retired, and refused with what took their place; any other option is refused with the script's
# --help. Whether the release needs a version is the script's to say: --devices and --forget take
# none.
release_args() {
  local offered=" $1 " argument
  shift
  release_version=""
  release_opt_yes=0
  release_opt_check=0
  release_opt_credentials=0
  release_opt_devices=0
  release_opt_forget=0
  for argument in "$@"; do
    case "$argument" in
      --yes) release_opt_yes=1 ;;
      --check) release_opt_check=1 ;;
      --credentials) release_opt_credentials=1 ;;
      --devices | --forget)
        case "$offered" in
          *" ${"$"}{argument#--} "*) ;;
          *) die "\`$argument\` is no option of the release." "bash $(release_script) --help" ;;
        esac
        if [ "$argument" = --devices ]; then release_opt_devices=1; else release_opt_forget=1; fi
        ;;
      --dry-run | --skip-gate)
        die "\`$argument\` is no option of the release any more: CI's green run on the commit is the gate, and --check runs every check and changes nothing." \
          "mise run release <X.Y.Z> --check"
        ;;
      -*) die "\`$argument\` is no option of the release." "bash $(release_script) --help" ;;
      *)
        [ -z "$release_version" ] || die "The release takes one version, and was given \`$release_version\` and \`$argument\`." "mise run release <X.Y.Z>"
        release_version="$argument"
        ;;
    esac
  done
}

# release_checks <remote> <version>: the refusals every release of a \`v<version>\` tag makes before
# it does anything. The version is MAJOR.MINOR.PATCH; the tree is a clean clone on \`main\` at the
# commit the remote's \`main\` is at, on which CI finished green; \`v<version>\` is absent, or already
# on this commit where a release stopped after making it, here, on Entire and on the mirror; and
# no \`v*\` tag of any of them names a version this one is not newer than. Sets $release_head.
release_checks() {
  local remote="$1" version="$2" tag="v$2" toplevel branch answer main entire_tag here_tag mirror_tag existing refusal
  toplevel="$(git rev-parse --show-toplevel 2>/dev/null || true)"
  [ -n "$toplevel" ] && [ "$(cd "$toplevel" && pwd -P)" = "$(pwd -P)" ] \
    || die "$(pwd -P) is no git repository, so there is nothing to tag." "Release from a clone: entire repo clone /$RELEASE_KEY"
  release_head="$(git rev-parse HEAD)"
  release_is_version "$version" || release_refuse "\`$version\` is no release version: a release is MAJOR.MINOR.PATCH, each a number with no
leading zero.

  Fix: run the release with a version such as 0.2.0."
  if [ -n "$(git status --porcelain --untracked-files=normal)" ]; then
    release_refuse "The working tree holds changes no commit holds, so the tag would name a commit that is
not what CI passed.

  Fix: commit or set them aside (git status lists them), then run the release again."
  fi
  branch="$(git symbolic-ref --quiet --short HEAD || true)"
  [ "$branch" = main ] || release_refuse "The release stands on ${"$"}{branch:-no branch}, and a release tags what is on \`main\`.

  Fix: check out \`main\` at the commit you mean to release, then run the release again."
  if ! git remote get-url "$remote" >/dev/null 2>&1; then
    release_refuse "No remote named \`$remote\`, the repository on Entire, so the tag would reach nobody.

  Fix: git remote add $remote <the repository's address on Entire>, then run the release again."
  elif ! answer="$(GIT_TERMINAL_PROMPT=0 git ls-remote "$remote" refs/heads/main 'refs/tags/v*' 2>&1)"; then
    release_refuse "Asking \`$remote\` for its main and its tags failed: $answer

  Fix: reach it, then run the release again."
  else
    main="$(printf '%s\n' "$answer" | awk '$2 == "refs/heads/main" { print $1 }')"
    [ "$main" = "$release_head" ] || release_refuse "This commit ($(printf '%s' "$release_head" | cut -c1-12)) is not the one \`$remote\`'s main is at ($(printf '%s' "${"$"}{main:-none}" | cut -c1-12)).

  Fix: push main, or check out the commit \`$remote\` holds, then run the release again."
    entire_tag="$(printf '%s\n' "$answer" | awk -v ref="refs/tags/$tag" '$2 == ref { print $1 }')"
    here_tag="$(git rev-parse -q --verify "refs/tags/$tag" 2>/dev/null || true)"
    if [ -n "$entire_tag" ] && [ -z "$here_tag" ] && [ "$(printf '%s\n' "$answer" | awk -v ref="refs/tags/$tag^{}" '$2 == ref { print $1 }')" = "$release_head" ]; then
      release_refuse "\`$remote\` holds $tag on this commit, and this clone does not: a release that stopped here, or ran from another clone.

  Fix: git fetch $remote refs/tags/$tag:refs/tags/$tag, then run the release again: it goes on from there."
    elif [ -n "$entire_tag" ] && [ "$entire_tag" != "$here_tag" ]; then
      release_refuse "\`$remote\` holds $tag at another object than this clone, so $version was released from elsewhere.

  Fix: release a version past $version."
    fi
    if [ -n "$here_tag" ] && [ "$(git rev-parse "$tag^{commit}")" != "$release_head" ]; then
      release_refuse "$tag is tagged here on $(git rev-parse --short=12 "$tag^{commit}"), not on this commit.

  Fix: release a version past $version."
    fi
    # The mirror holds only what mirror.yml pushed from Entire, and never moves a tag: one it holds
    # that Entire does not, or at another object, would stop the release after its push.
    mirror_tag="$(release_remote_tag "$RELEASE_MIRROR" "$tag")"
    if [ -n "$mirror_tag" ] && [ "$mirror_tag" != "$entire_tag" ]; then
      release_refuse "The mirror, $RELEASE_MIRROR, holds $tag at ${"$"}{mirror_tag:0:12}, which \`$remote\` does not, and mirror.yml never moves a tag.

  Fix: compare them (git ls-remote $RELEASE_MIRROR refs/tags/$tag), then release a version past $version."
    fi
    if release_is_version "$version"; then
      for existing in $( { git tag --list 'v*'; printf '%s\n' "$answer" | sed -n 's|.*refs/tags/||p'; GIT_TERMINAL_PROMPT=0 git ls-remote --tags --refs "$RELEASE_MIRROR" 2>/dev/null | sed -n 's|.*refs/tags/||p'; } | sed -n 's/^v//p' | sort -u); do
        release_is_version "$existing" || continue
        if [ "$existing" != "$version" ] && ! release_newer "$version" "$existing"; then
          release_refuse "v$existing is tagged already, and $version is not newer, so the release would go behind it.

  Fix: release a version past $existing."
          break
        fi
      done
    fi
  fi
  refusal="$(release_ci_refusal "$release_head")"
  [ -z "$refusal" ] || release_refuse "$refusal"
}

# release_siblings_at_pins: refuses (release_refuse) where a sibling checked out beside this
# repository is not clean at the commit siblings.lock pins, as \`sh .agents/siblings at-pins\` says,
# with what it said: ci:local would not run on what CI tested the commit against.
release_siblings_at_pins() {
  local said
  said="$(sh .agents/siblings at-pins 2>&1)" && return 0
  release_refuse "A sibling beside this checkout is not clean at the commit siblings.lock pins, so ci:local
would not run on what CI tested this commit against:
$(printf '%s\n' "$said" | sed 's/^/  /')

  Fix: do what the lines above say for each (sh .agents/siblings status shows every pin beside its
  sibling), then run the release again."
}

# release_licence <text> [<copy>...]: refuses (release_refuse) where <text>, LICENSE.txt or
# LICENCE.fr.txt, is missing from sdk-typescript, checked out beside this repository, or where
# <text> here, or a <copy> of it such as a package's own, differs from its bytes: every SDK ships
# the licence of the TypeScript packages byte for byte.
release_licence() {
  local text="$1" typescript copy
  shift
  typescript="$(cd .. && pwd -P)/sdk-typescript"
  if [ ! -f "$typescript/$text" ]; then
    release_refuse "$typescript/$text is missing, so nothing holds $text to the licence the TypeScript
packages ship.

  Fix: clone sdk-typescript beside this repository, with: ${cloneCommand("sdk-typescript")},
  then run the release again."
    return 0
  fi
  for copy in "$text" "$@"; do
    if [ ! -f "$copy" ] || ! cmp -s "$copy" "$typescript/$text"; then
      release_refuse "$copy differs from sdk-typescript's $text, and every SDK ships the TypeScript packages'
licence byte for byte.

  Fix: copy sdk-typescript's $text over it, commit it, push main, then run the release again once
  CI passed."
    fi
  done
}

# release_by_a_person: a release is a person's, so an agent's shell is refused, whatever terminal it
# was given (\`script\` gives one to anything): Claude Code sets CLAUDECODE in every shell it starts.
release_by_a_person() {
  [ -z "${"$"}{CLAUDECODE:-}" ] || die "This shell is an agent's (CLAUDECODE is set), and a release is a person's." "Run it yourself, from your own terminal."
}

# release_confirm <what> <yes>: asks before the release does anything, unless <yes> is 1. Never in
# an agent's shell, with --yes or without.
release_confirm() {
  local answer
  release_by_a_person
  [ "$2" -eq 1 ] && return 0
  [ -t 0 ] || die "The release asks before it does anything, and nothing can answer here." "Run it from a terminal, or pass --yes once you have read what it does."
  printf 'Release %s? [y/N] ' "$1"
  read -r answer
  case "$answer" in
    y | Y | yes | Yes) ;;
    *) die "The release of $1 was not made: nothing was tagged, pushed or published." ;;
  esac
}

# release_ci <commit>: the status of this repository's latest CI run on <commit>, as Depot lists
# it, in $release_ci: finished, failed, cancelled, queued or running; none where its CI never ran
# there; unknown where depot cannot say, and $release_ci_why says why. $release_ci_id is the run.
release_ci() {
  release_ci=unknown
  release_ci_id=""
  release_ci_why=""
  local out
  if [ -z "$(release_depot)" ]; then
    release_ci_why="depot is not installed (mise.toml pins it: mise install)"
    return 0
  fi
  if [ -z "$(release_jq)" ]; then
    release_ci_why="jq, which reads depot's answers, is not installed (mise.toml pins it: mise install)"
    return 0
  fi
  if ! out="$(release_runs "$1")"; then
    release_ci_why="depot cannot list the CI runs: $(printf '%s\n' "$out" | sed -n 1p)"
    return 0
  fi
  # Depot lists a run for each push, and others on the same commit: a tag pushed there (mirror.yml
  # alone), \`depot ci run\` on uncommitted work, a schedule. CI's is the newest one a push of a
  # branch started: the latest created_at, and on a tie the first listed, as depot lists the newest first.
  if ! release_ci_id="$(printf '%s\n' "$out" | "$(release_jq)" -r '[(. // [])[] | select(.trigger == "push" and ((.ref // "") | startswith("refs/heads/")))] | to_entries | sort_by([(.value.created_at // ""), -.key]) | last | .value.run_id // empty' 2>/dev/null)"; then
    release_ci_id=""
    release_ci_why="depot's list of runs is no JSON: $(printf '%s\n' "$out" | sed -n 1p)"
    return 0
  fi
  if [ -z "$release_ci_id" ]; then
    release_ci=none
    return 0
  fi
  # The run's own status is the worst of every workflow the push started, mirror.yml's among them,
  # whose failure says nothing of the gate: CI's is the status of the run's ci.yml.
  release_workflow_of "$release_ci_id" ci.yml
  release_ci="$release_workflow"
  if [ -z "$release_ci" ]; then
    release_ci=unknown
    release_ci_why="$release_workflow_why"
  fi
}

# release_depot, release_jq: the Depot CLI and jq, from PATH or mise; nothing where neither has it.
release_depot() { command -v depot 2>/dev/null || mise which depot 2>/dev/null || true; }
release_jq() { command -v jq 2>/dev/null || mise which jq 2>/dev/null || true; }

# release_runs <commit>: every run Depot lists for this repository on <commit>, as JSON. Every status
# is named: with none, depot lists queued and running runs alone.
release_runs() {
  "$(release_depot)" ci run list --repo "$RELEASE_KEY" --sha "$1" --status queued --status running --status finished --status failed --status cancelled -n 50 --output json </dev/null 2>&1
}

# release_workflow_of <run> <workflow file>: the status depot describes for that workflow of the run,
# in $release_workflow (queued, running, finished, failed or cancelled), empty where the run holds
# none or depot cannot say, and $release_workflow_why then says why. $release_attempt is the last
# attempt of the first of its jobs that did not finish, whose log says what went wrong.
release_workflow_of() {
  release_workflow=""
  release_workflow_why=""
  release_attempt=""
  local out
  if ! out="$("$(release_depot)" ci status "$1" --output json </dev/null 2>&1)"; then
    release_workflow_why="depot cannot describe run $1: $(printf '%s\n' "$out" | sed -n 1p)"
    return 0
  fi
  out="$(printf '%s\n' "$out" | "$(release_jq)" -r --arg file "$2" '[.workflows[]? | select(.workflow_path == $file or ((.workflow_path // "") | endswith("/" + $file)))][0] // empty | [(.status // ""), ([.jobs[]? | select(.status != "finished")][0].attempts[-1].attempt_id // "")] | @tsv' 2>/dev/null || true)"
  release_workflow="$(printf '%s' "$out" | cut -f1)"
  release_attempt="$(printf '%s' "$out" | cut -s -f2)"
  [ -n "$release_workflow" ] || release_workflow_why="depot describes no $2 in run $1"
}

# release_ci_refusal <commit>: what stands in the way where CI did not finish green on <commit>,
# and what to do; nothing where it did.
release_ci_refusal() {
  local short
  short="$(printf '%s' "$1" | cut -c1-12)"
  release_ci "$1"
  case "$release_ci" in
    finished) ;;
    queued | running)
      printf '%s\n' "CI is $release_ci on $short (run $release_ci_id), and a release tags only a commit CI passed.

  Fix: wait for it (depot ci run list --repo $RELEASE_KEY --sha $1), then run the release again."
      ;;
    failed | cancelled)
      printf '%s\n' "CI $release_ci on $short (ci.yml in run $release_ci_id), and a release tags only a commit CI passed.

  Fix: read it (depot ci logs ${"$"}{release_attempt:-$release_ci_id}), fix what it reports in a commit of its own,
  push it, then run the release again."
      ;;
    none)
      printf '%s\n' "CI never ran on $short, and a release tags only a commit CI passed.

  Fix: push main, which runs CI, wait for it to pass, then run the release again."
      ;;
    *)
      printf '%s\n' "Whether CI passed on $short is not known: $release_ci_why.

  Fix: make depot answer (depot login), then run the release again."
      ;;
  esac
}

# release_remote_tag <remote or address> <tag>: the object it lists for the tag, nothing where it
# lists none or cannot be asked. An address asked over https never prompts for a login.
release_remote_tag() {
  GIT_TERMINAL_PROMPT=0 git ls-remote "$1" "refs/tags/$2" 2>/dev/null | awk 'NR == 1 { print $1 }' || true
}

# release_notes <changelog> <version>: the text of the version's section, headed
# "## [<version>]" or "## [v<version>]", without its heading and its blank lines at either end.
release_notes() {
  awk -v version="$2" '
    BEGIN { gsub(/\./, "\\.", version); heading = "^## \\[v?" version "\\]( |$)" }
    $0 ~ heading { inside = 1; next }
    inside && /^## \[/ { exit }
    inside { lines[++n] = $0 }
    END {
      first = 1
      while (first <= n && lines[first] ~ /^[[:space:]]*$/) first++
      last = n
      while (last >= first && lines[last] ~ /^[[:space:]]*$/) last--
      for (i = first; i <= last; i++) print lines[i]
    }
  ' "$1"
}

# release_dated <changelog> <version>: whether the changelog holds the version's dated section,
# "## [<version>] - YYYY-MM-DD", as \`mise run version\` writes it.
release_dated() {
  awk -v version="$2" '
    BEGIN { gsub(/\./, "\\.", version); heading = "^## \\[v?" version "\\] - [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][[:space:]]*$"; missing = 1 }
    $0 ~ heading { missing = 0; exit }
    END { exit missing }
  ' "$1"
}

# release_date_unreleased <changelog> <version>: the changelog with its \`## [Unreleased]\` notes
# moved under "## [<version>] - <today>", an empty \`## [Unreleased]\` left above them, on standard
# output. The changelog as it is where it holds the dated section already.
release_date_unreleased() {
  if release_dated "$1" "$2"; then
    cat "$1"
    return 0
  fi
  awk -v version="$2" -v date="$(date -u +%Y-%m-%d)" '
    function emit(more,   first, last, i) {
      first = 1
      while (first <= n && lines[first] ~ /^[[:space:]]*$/) first++
      last = n
      while (last >= first && lines[last] ~ /^[[:space:]]*$/) last--
      print ""
      print "## [" version "] - " date
      print ""
      for (i = first; i <= last; i++) print lines[i]
      if (more) print ""
    }
    /^## \[Unreleased\][[:space:]]*$/ { print; inside = 1; next }
    inside && /^## \[/ { emit(1); inside = 0 }
    inside { lines[++n] = $0; next }
    { print }
    END { if (inside) emit(0) }
  ' "$1"
}

# release_unreleased <changelog>: the first line of notes under its \`## [Unreleased]\`, nothing
# where it holds none.
release_unreleased() {
  awk '/^## \[Unreleased\]/ { inside = 1; next } inside && /^## \[/ { exit } inside && NF { print; exit }' "$1"
}

# release_notes_ready <changelog> <version>: stops a version script before it writes anything where
# the release would say nothing of what it carries: the changelog is missing, or holds neither the
# version's dated section, from a run before, nor a note under \`## [Unreleased]\`.
release_notes_ready() {
  [ -f "$1" ] || die "$1 is missing, so the release would say nothing of what it carries." \
    "Write $1 with an \`## [Unreleased]\` section holding the notes, then run this again."
  release_dated "$1" "$2" || [ -n "$(release_unreleased "$1")" ] \
    || die "$1 has no section for $2 and nothing under \`## [Unreleased]\`, so the release would say nothing of what it carries." \
      "Write what $2 carries under \`## [Unreleased]\`, then run this again."
}

# release_write <file> <new text's file>: the file takes the new text where the two differ, keeping
# its own mode (cat, where mv would give it the temporary file's), and is added to
# $release_written; where they do not, it is left as it is, so a version script run again changes
# nothing. The new text's file is removed either way.
release_written=""
release_write() {
  if ! cmp -s "$2" "$1"; then
    cat "$2" >"$1"
    release_written="$release_written $1"
  fi
  rm -f "$2"
}

# release_rewrite <file> <command> [<argument>...]: the file rewritten as the command prints it,
# through release_write. A command that fails leaves the file as it was, and stops the script.
release_rewrite() {
  local file="$1" next
  shift
  next="$(mktemp)"
  if ! "$@" >"$next"; then
    rm -f "$next"
    die "Rewriting $file failed, as the lines above say: it is left as it was."
  fi
  release_write "$file" "$next"
}

# release_tag <tag> <title> <notes file>: the annotated tag on HEAD, its message the title, a blank
# line and the notes (the version's CHANGELOG.md section, as release_notes reads it), kept verbatim:
# \`git tag\` drops each line that starts with # otherwise. mirror.yml makes the tag's GitHub
# Release from that message past its first line. A tag already here is kept where it names HEAD,
# and refused where it does not.
release_tag() {
  local at
  if at="$(git rev-parse -q --verify "refs/tags/$1^{commit}" 2>/dev/null)"; then
    [ "$at" = "$(git rev-parse HEAD)" ] || die "$1 is tagged here on $(printf '%s' "$at" | cut -c1-12), and the release is of $(git rev-parse --short=12 HEAD)." \
      "Where that tag reached no remote, delete it here (git tag -d $1), then run the release again."
    ok "$1 is tagged here already, on this commit."
    return 0
  fi
  { printf '%s\n\n' "$2"; cat "$3"; } | git tag --annotate --cleanup=verbatim "$1" --file=-
  ok "Tagged $1 on $(git rev-parse --short=12 HEAD)."
}

# release_push_tag <remote> <tag>: the tag alone, pushed to Entire where it is not there yet. One
# Entire holds at another object is refused: a released tag is never moved.
release_push_tag() {
  local there here
  here="$(git rev-parse "refs/tags/$2")"
  there="$(release_remote_tag "$1" "$2")"
  if [ "$there" = "$here" ]; then
    ok "$1 holds $2 already."
    return 0
  fi
  [ -z "$there" ] || die "$1 holds $2 at another object than the tag here, and a released tag is never moved." \
    "Compare them (git ls-remote $1 refs/tags/$2), then release a version past this one."
  git push "$1" "refs/tags/$2" || die "Pushing $2 to $1 failed: the tag is made here alone." \
    "Once $1 is reachable, run the release again: it pushes the tag and goes on."
  ok "Pushed $2 to $1."
}

# release_wait_mirror <tag>: waits until mirror.yml has mirrored the tag. Depot runs it on the push of
# the tag, and that run, or one a later push of main or of a tag on the same commit started, pushes
# the tag to the mirror and makes its GitHub Release, in one job: so the newest such runs since the
# tag's own are the ones that say. Its concurrency group cancels the runs that wait while a later one
# does, which pushes every tag too; and the tags of one release, pushed together, start runs in the
# same second, which depot lists in no order that says which ran. So the runs of that newest second
# are read together: one still going is waited for, one finished means the tag is mirrored, and else,
# a failed or cancelled one, the mirror is asked once: where it holds the tag (pushed by hand with
# .agents/mirror), the release goes on, warning that its Release was not read; where it does not, the
# wait stops at once, with the end of the run's log, since waiting would not change it. No GitHub API is asked, so no anonymous
# limit is spent. RELEASE_WAIT_SECONDS at most (600), asking every RELEASE_POLL_SECONDS (15). Where
# depot or jq is missing, the mirror alone is asked whether it lists the tag.
release_wait_mirror() {
  local made commit listed run runs going finished failed failed_attempt cancelled out waited=0 limit="${"$"}{RELEASE_WAIT_SECONDS:-600}" poll="${"$"}{RELEASE_POLL_SECONDS:-15}" runs=yes
  made="$(git rev-parse "refs/tags/$1")"
  commit="$(git rev-parse "refs/tags/$1^{commit}")"
  if [ -z "$(release_depot)" ] || [ -z "$(release_jq)" ]; then
    warn "depot or jq is not installed, so mirror.yml's run is not read: the release checks that the mirror lists $1, and not its GitHub Release."
    runs=no
  fi
  info "Waiting for mirror.yml to push $1 to the mirror, $RELEASE_MIRROR, and make its GitHub Release."
  while :; do
    if [ "$runs" = no ]; then
      listed="$(release_remote_tag "$RELEASE_MIRROR" "$1")"
      if [ -n "$listed" ]; then
        [ "$listed" = "$made" ] || die "The mirror, $RELEASE_MIRROR, lists $1 at another object than the tag here, and mirror.yml never moves a tag." \
          "Read its last runs: depot ci run list --repo $RELEASE_KEY"
        ok "The mirror lists $1."
        return 0
      fi
    elif out="$(release_runs "$commit")"; then
      # The runs of the newest second since the tag's own run, of a push of main or of a release tag.
      runs="$(printf '%s\n' "$out" | "$(release_jq)" -r --arg ref "refs/tags/$1" '
        [(. // [])[] | select(.trigger == "push" and (.ref == "refs/heads/main" or ((.ref // "") | startswith("refs/tags/"))))] as $runs
        | ([$runs[] | select(.ref == $ref) | (.created_at // "")] | max) as $tagged
        | if $tagged == null then empty else
            ([$runs[] | (.created_at // "") | select(. >= $tagged)] | max) as $newest
            | $runs[] | select((.created_at // "") == $newest) | .run_id
          end' 2>/dev/null || true)"
      if [ -n "$runs" ]; then
        going="" finished="" failed="" failed_attempt="" cancelled=""
        for run in $runs; do
          release_workflow_of "$run" mirror.yml
          case "$release_workflow" in
            queued | running) going=$run ;;
            finished) finished=$run ;;
            failed) [ -n "$failed" ] || { failed=$run; failed_attempt=$release_attempt; } ;;
            cancelled) [ -n "$cancelled" ] || cancelled=$run ;;
          esac
        done
        if [ -z "$going" ] && [ -n "$finished" ]; then
          listed="$(release_remote_tag "$RELEASE_MIRROR" "$1")"
          [ "$listed" = "$made" ] || die "mirror.yml finished in run $finished, and the mirror, $RELEASE_MIRROR, lists $1 at ${"$"}{listed:-nothing}, not at the tag here." \
            "Read the run: depot ci status $finished"
          ok "The mirror holds $1, and mirror.yml made its GitHub Release (run $finished): $RELEASE_MIRROR/releases/tag/$1"
          return 0
        elif [ -z "$going" ] && { [ -n "$failed" ] || [ -n "$cancelled" ]; }; then
          if [ -n "$failed" ]; then
            release_workflow=failed release_attempt=$failed_attempt run=$failed
          else
            release_workflow=cancelled release_attempt="" run=$cancelled
          fi
          # The mirror may hold the tag all the same: pushed by .agents/mirror by hand once the run
          # failed, or by a run before it. Waiting would not change the run, so the mirror is asked
          # once, and the run says no more than whether the Release was made.
          listed="$(release_remote_tag "$RELEASE_MIRROR" "$1")"
          if [ -n "$listed" ] && [ "$listed" = "$made" ]; then
            warn "mirror.yml $release_workflow in run $run, and the mirror, $RELEASE_MIRROR, holds $1 at the tag here all the same: whether it has a GitHub Release was not read."
            info "Check it: $RELEASE_MIRROR/releases/tag/$1. Where there is none, bash .agents/mirror makes it."
            return 0
          fi
          [ -z "$listed" ] || die "mirror.yml $release_workflow in run $run, and the mirror, $RELEASE_MIRROR, lists $1 at another object than the tag here, which nothing that mirrors ever moves." \
            "Compare them (git ls-remote $RELEASE_MIRROR refs/tags/$1) before anything else."
          release_mirror_failed "$1" "$run"
        fi
      fi
    fi
    [ "$waited" -lt "$limit" ] || break
    sleep "$poll"
    # A poll of 0 (a test's) still counts a second, so the wait ends.
    waited=$((waited + (poll > 0 ? poll : 1)))
  done
  die "mirror.yml has not mirrored $1 after $waited seconds; the tag is on Entire." \
    "depot ci run list --repo $RELEASE_KEY --sha $commit lists its runs, and depot ci status <run> says where each stands." \
    "Once one has run, run the release again: it finds the tag on Entire and waits for the mirror alone."
}

# release_mirror_failed <tag> <run>: stops the release where mirror.yml failed in <run>, with the end
# of its log, which says what GitHub answered.
release_mirror_failed() {
  local log=""
  [ -z "$release_attempt" ] || log="$("$(release_depot)" ci logs "$release_attempt" </dev/null 2>&1 | tail -n 20 || true)"
  if [ -n "$log" ]; then
    echo "" >&2
    echo "The end of mirror.yml's log (depot ci logs $release_attempt):" >&2
    printf '%s\n' "$log" | sed 's/^/  /' >&2
  fi
  die "mirror.yml $release_workflow in run $2, and the mirror, $RELEASE_MIRROR, does not list $1; the tag is on Entire." \
    "Fix what its log says, then run bash .agents/mirror from this clone: it pushes the tag and makes its GitHub Release, as mirror.yml would." \
    "Then run the release again: it finds the tag on Entire and on the mirror, and goes on."
}

# release_ran <step> <commit>: whether <step> passed here on <commit>, as release_record wrote it,
# so a release run again does not run its longest suites twice on one commit.
release_ran() { [ -f "$(release_git_dir)/mountaya/release/$1-$2" ]; }
release_record() {
  mkdir -p "$(release_git_dir)/mountaya/release"
  date -u +%Y-%m-%dT%H:%M:%SZ >"$(release_git_dir)/mountaya/release/$1-$2"
}

# release_lock: held while the release runs. gate (.agents/siblings) stops on it, since its suites
# and a release's compete for the same machine. It is made in one step, so two releases started at
# once cannot both take it, and a lock whose process is gone is taken over.
release_lock() {
  local lock pid tries=0
  release_by_a_person
  lock="$(release_git_dir)/mountaya/release.lock"
  mkdir -p "$(dirname "$lock")"
  while ! (set -C && printf 'pid=%s\nrelease=%s\n' "$$" "$RELEASE_REPO" >"$lock") 2>/dev/null; do
    pid="$(sed -n 's/^pid=//p' "$lock" 2>/dev/null || true)"
    if [ -n "$pid" ] && [ "$pid" != "$$" ] && kill -0 "$pid" 2>/dev/null; then
      die "Another release of $RELEASE_REPO is running (process $pid)." "Let it finish, then run this one again."
    fi
    tries=$((tries + 1))
    [ "$tries" -lt 3 ] || die "$lock cannot be made." "Check that $(dirname "$lock") is writable, then run the release again."
    rm -f "$lock"
  done
  RELEASE_LOCK="$lock"
  trap 'rm -f "$RELEASE_LOCK"' EXIT
}

# release_ci_local <start> [<env option>...]: the part of the gate CI cannot run, once per commit.
# Where it passed here on $release_head already, nothing runs. Otherwise \`mise run disk:check\` runs
# on its own, since it passes under CI without looking; then <start>, a function that starts each
# device ci:local's suites run on where none runs (release_start_simulator, release_start_emulator),
# or \`:\`; then \`CI=true mise run ci:local\`. Both run through \`env <env option>...\`, so \`-u NAME\`
# keeps a credential the release took from them. What passed must be the commit as it stands, so a
# tree ci:local left changed stops the release, naming what changed. Then it is recorded as passed
# (release_record), and a release run again skips it.
release_ci_local() {
  local start="$1" short left
  shift
  short="$(printf '%s' "$release_head" | cut -c1-12)"
  if release_ran ci-local "$release_head"; then
    ok "mise run ci:local passed here on $short already: not run again."
    return 0
  fi
  info "The part of the gate CI cannot run, on $short: mise run disk:check, the devices its suites run on, then CI=true mise run ci:local."
  env "$@" mise run disk:check || die "The disk check stopped the release before ci:local, as the lines above say: nothing was tagged, pushed or published." \
    "Make the room it names, then run the release again."
  "$start"
  env "$@" CI=true mise run ci:local || die "mise run ci:local failed on $short, as the lines above say: nothing was tagged, pushed or published." \
    "Where the commit is at fault, fix it in a commit of its own, push main, then run the release again once CI passed on it." \
    "Where the machine was (a device that went away, a test that passes on a second run), run the release again."
  left="$(git status --porcelain --untracked-files=normal)"
  [ -z "$left" ] || die "mise run ci:local passed and left changes in the tree, so what passed is not the commit alone: nothing was tagged, pushed or published.
$(printf '%s\n' "$left" | sed 's/^/  /')" \
    "Read what changed (git status): commit what belongs in a commit of its own and push main, or set the rest aside, then run the release again."
  release_record ci-local "$release_head"
  ok "mise run ci:local passed on $short."
}

# The devices a repository's ci:local runs its device suites on. A release starts what is not running,
# and never asks the person to: each waits RELEASE_DEVICE_WAIT seconds at most (300) to boot, and stays
# running after the release, which resumes on it and cannot know who else uses it. The repository's
# own mise.toml names them, and pins the tools that reach them (xcrun is Xcode's).

# release_mise_value <key>: the quoted value mise.toml gives <key> on a line of its own.
release_mise_value() { sed -n 's/^'"$1"'[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' mise.toml 2>/dev/null | sed -n 1p; }

# release_without_secrets <command> [<argument>...]: <command>, in a subshell that holds none of the
# credentials release_secret exported (RELEASE_SECRET_NAMES). adb's first call forks the adb server,
# and an emulator or a simulator boot outlives the release: none of them is handed a credential.
release_without_secrets() {
  (
    for secret in ${"$"}{RELEASE_SECRET_NAMES:-}; do unset "$secret"; done
    "$@"
  )
}

# release_simulator_lookup <listed>: the udid and the state, tab-separated, of the iOS simulator
# mise.toml names (ios_simulator, on ios_runtime) among those <listed> (xcrun simctl list devices
# available --json) holds, nothing where it holds none.
release_simulator_lookup() {
  "$(release_jq)" -r --arg name "$(release_mise_value ios_simulator)" --arg suffix ".iOS-$(release_mise_value ios_runtime | tr . -)" '[.devices | to_entries[] | select(.key | endswith($suffix)) | .value[] | select(.name == $name)] | first // empty | [.udid, .state] | @tsv' <<<"$1"
}

# release_simulator_booted <listed>: whether <listed> holds an iOS simulator that has booted.
release_simulator_booted() {
  "$(release_jq)" -e '[.devices | to_entries[] | select(.key | contains(".SimRuntime.iOS-")) | .value[] | select(.state == "Booted")] | length > 0' <<<"$1" >/dev/null 2>&1
}

# release_simulator_refusal [any]: a refusal (release_refuse) where the iOS simulator
# release_start_simulator would boot cannot be, asked of xcrun without starting anything: Xcode
# missing, or no simulator of the name and runtime mise.toml names. So the checks, --check among them,
# stop a release whose device does not exist before it asks or runs anything. With "any", a simulator
# booted already will do, as release_start_simulator any takes it.
release_simulator_refusal() {
  local listed name runtime
  if ! command -v xcrun >/dev/null 2>&1 || ! listed="$(release_without_secrets xcrun simctl list devices available --json 2>/dev/null)"; then
    release_refuse "xcrun cannot list the iOS simulators here, and mise run ci:local runs the device suites on one,
which Xcode alone runs, on macOS.

  Fix: run the release on a Mac with Xcode, opened once so it finishes installing."
    return 0
  fi
  if [ -z "$(release_jq)" ]; then
    release_refuse "jq, which reads the simulators xcrun lists, is not installed.

  Fix: mise install, then run the release again."
    return 0
  fi
  [ "${"$"}{1:-}" != any ] || ! release_simulator_booted "$listed" || return 0
  name="$(release_mise_value ios_simulator)"
  runtime="$(release_mise_value ios_runtime)"
  if [ -z "$name" ] || [ -z "$runtime" ]; then
    release_refuse "mise.toml names no iOS simulator for the device suites (ios_simulator, ios_runtime), and none is booted.

  Fix: name one there, or boot one (xcrun simctl boot <device>), then run the release again."
  elif [ -z "$(release_simulator_lookup "$listed")" ]; then
    release_refuse "The iOS simulator $name (iOS $runtime) is not among those Xcode offers here, and mise run ci:local
runs the device suites on it.

  Fix: install iOS $runtime and add an $name on it (Xcode, Settings, Components), then run the
  release again."
  fi
}

# release_start_simulator [any]: the iOS simulator mise.toml names (ios_simulator, on ios_runtime),
# booted, and waited for until it has booted. With "any", a simulator booted already will do. None of
# its calls is handed a credential (release_without_secrets); one that cannot start stops the release.
release_start_simulator() {
  release_without_secrets release_start_simulator_now "$@" || exit 1
}
release_start_simulator_now() {
  local listed name runtime found udid state pid waited=0 limit="${"$"}{RELEASE_DEVICE_WAIT:-300}"
  command -v xcrun >/dev/null 2>&1 || die "xcrun is not installed, and the device suites run on an iOS simulator." "Run the release on a Mac with Xcode."
  [ -n "$(release_jq)" ] || die "jq, which reads the simulators xcrun lists, is not installed." "mise install"
  listed="$(xcrun simctl list devices available --json 2>/dev/null)" || die "xcrun cannot list the iOS simulators, and the device suites run on one." "Open Xcode once, so it finishes installing, then run the release again."
  if [ "${"$"}{1:-}" = any ] && release_simulator_booted "$listed"; then
    return 0
  fi
  name="$(release_mise_value ios_simulator)"
  runtime="$(release_mise_value ios_runtime)"
  [ -n "$name" ] && [ -n "$runtime" ] || die "No iOS simulator is booted, and mise.toml names none to start (ios_simulator, ios_runtime)." "Name one there, or boot one (xcrun simctl boot <device>), then run the release again."
  found="$(release_simulator_lookup "$listed")"
  [ -n "$found" ] || die "The iOS simulator $name (iOS $runtime) is not among those Xcode offers here, and the device suites run on it." "Install iOS $runtime and add an $name on it (Xcode, Settings, Components), then run the release again."
  udid="$(printf '%s' "$found" | cut -f1)"
  state="$(printf '%s' "$found" | cut -f2)"
  [ "$state" != Booted ] || return 0
  info "Starting the iOS simulator $name (iOS $runtime)."
  xcrun simctl bootstatus "$udid" -b >/dev/null 2>&1 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "$limit" ]; then
      kill "$pid" 2>/dev/null || true
      die "The iOS simulator $name has not booted in $limit seconds; nothing was tagged or published." "Start it by hand (xcrun simctl boot $udid), then run the release again."
    fi
    sleep 1
    waited=$((waited + 1))
  done
  wait "$pid" || die "The iOS simulator $name did not boot; nothing was tagged or published." "Start it by hand (xcrun simctl boot $udid), then run the release again."
  ok "The iOS simulator $name is running, and stays so after the release."
}

# release_emulator_booted: the serial of an Android emulator adb reaches that has booted, nothing where
# none has. adb is asked without the release's credentials, since its first call forks its server.
release_emulator_booted() {
  local serial
  for serial in $(release_without_secrets adb devices 2>/dev/null | awk 'NR > 1 && $1 ~ /^emulator-[0-9]+$/ { print $1 }'); do
    if [ "$(release_without_secrets adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r[:space:]')" = 1 ]; then
      printf '%s\n' "$serial"
      return 0
    fi
  done
}

# release_emulator_avd: the AVD the repository's android:emulator task creates, the --name its
# avdmanager line in mise.toml gives.
release_emulator_avd() { sed -n 's/.*avdmanager create avd .*--name \([^[:space:]"'"'"']*\).*/\1/p' mise.toml 2>/dev/null | sed -n 1p; }

# release_emulator_refusal: a refusal (release_refuse) where the Android emulator
# release_start_emulator would start cannot be, asked without starting one: adb or the emulator
# missing, or the AVD android:emulator creates absent here. One running already will do.
release_emulator_refusal() {
  local avd
  if ! command -v adb >/dev/null 2>&1; then
    release_refuse "adb is not installed, and mise run ci:local runs the device tests on an Android emulator.

  Fix: mise install, then mise run android:packages, then run the release again."
    return 0
  fi
  [ -z "$(release_without_secrets adb devices 2>/dev/null | awk 'NR > 1 && $1 ~ /^emulator-/')" ] || return 0
  avd="$(release_emulator_avd)"
  if ! command -v emulator >/dev/null 2>&1; then
    release_refuse "The Android emulator is not installed, and mise run ci:local runs the device tests on it.

  Fix: mise run android:packages, then run the release again."
  elif [ -z "$avd" ] || ! release_without_secrets emulator -list-avds 2>/dev/null | grep -qxF "$avd"; then
    release_refuse "The Android emulator ${"$"}{avd:-mise.toml names} does not exist here, and mise run ci:local runs the device
tests on it.

  Fix: mise run android:emulator, then run the release again."
  fi
}

# release_start_emulator: the Android emulator the repository's android:emulator task creates (the
# --name its avdmanager line gives), started where none runs, in a process group a Ctrl-C of the
# release does not reach, and waited for until it has booted. Its output goes to emulator.log,
# beside what release_record keeps in git's own directory. One that is starting already is waited
# for. None of its calls is handed a credential (release_without_secrets): adb's server and the
# emulator outlive the release. One that cannot start stops the release.
release_start_emulator() {
  release_without_secrets release_start_emulator_now || exit 1
}
release_start_emulator_now() {
  local avd log pid="" waited=0 limit="${"$"}{RELEASE_DEVICE_WAIT:-300}"
  command -v adb >/dev/null 2>&1 || die "adb is not installed, and the device suites run on an Android emulator." "mise install, then mise run android:packages, then run the release again."
  [ -z "$(release_emulator_booted)" ] || return 0
  avd="$(release_emulator_avd)"
  if [ -z "$(adb devices 2>/dev/null | awk 'NR > 1 && $1 ~ /^emulator-/')" ]; then
    command -v emulator >/dev/null 2>&1 || die "The Android emulator is not installed, and the device suites run on it." "mise run android:packages, then run the release again."
    [ -n "$avd" ] && emulator -list-avds 2>/dev/null | grep -qxF "$avd" || die "The Android emulator ${"$"}{avd:-mise.toml names} does not exist here, and the device suites run on it." "mise run android:emulator, then run the release again."
    log="$(release_git_dir)/mountaya/release/emulator.log"
    mkdir -p "$(dirname "$log")"
    info "Starting the Android emulator $avd."
    (
      trap '' INT HUP
      exec emulator -avd "$avd" -gpu host
    ) >"$log" 2>&1 </dev/null &
    pid=$!
  else
    info "Waiting for the Android emulator that is starting."
  fi
  while [ -z "$(release_emulator_booted)" ]; do
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
      die "The Android emulator $avd stopped as it started; nothing was tagged or published." "Read $log, start it by hand (mise run android:emulator), then run the release again."
    fi
    [ "$waited" -lt "$limit" ] || die "The Android emulator has not booted in $limit seconds; nothing was tagged or published." "Start it by hand, then run the release again."
    sleep 1
    waited=$((waited + 1))
  done
  ok "The Android emulator $(release_emulator_booted) is running, and stays so after the release."
}

# release_devices <start>: --devices, which the workspace's release runs in each repository before
# any release, so the devices have booted by the time ci:local runs on them: <start>, as
# release_ci_local takes it, then the script ends. Where ci:local passed here on HEAD already and
# HEAD is what the release tags, the version commit or a version tagged, the release runs it no
# more, and nothing is started; where the version commit is still to come, the suites run again on
# it, and the devices are started for it whatever HEAD passed. Nothing else is checked or run.
release_devices() {
  local head
  head="$(git rev-parse HEAD)"
  if release_ran ci-local "$head" && {
    [ -z "${"$"}{release_version:-}" ] ||
      [ "$(git log -1 --format=%s HEAD)" = "version: Release v$release_version" ] ||
      git rev-parse -q --verify "refs/tags/v$release_version" >/dev/null
  }; then
    ok "mise run ci:local passed here on $(printf '%s' "$head" | cut -c1-12) already, so the release runs no device suite: no device is started."
    exit 0
  fi
  "$1"
  ok "Every device ci:local runs on is running: nothing else was checked or run."
  exit 0
}

# release_keychain <NAME>: the value the Keychain keeps for NAME, nothing where it keeps none. A
# value release_secret kept is base64, "b64*<n>:" then its first chunk, the rest in NAME.2 to
# NAME.<n>: security reads a command a line, 4096 bytes at most. Any other is taken as it is.
release_keychain() {
  local first rest="" count index=2 chunk
  command -v security >/dev/null 2>&1 || return 0
  first="$(security find-generic-password -s "$RELEASE_KEYCHAIN_SERVICE" -a "$1" -w 2>/dev/null)" || return 0
  case "$first" in
    'b64*'*:*)
      count="${"$"}{first#b64\*}"
      count="${"$"}{count%%:*}"
      rest="${"$"}{first#*:}"
      while [ "$index" -le "$count" ]; do
        chunk="$(security find-generic-password -s "$RELEASE_KEYCHAIN_SERVICE" -a "$1.$index" -w 2>/dev/null)" || return 0
        rest="$rest$chunk"
        index=$((index + 1))
      done
      printf '%s' "$rest" | base64 -d 2>/dev/null || printf '%s' "$rest" | base64 -D
      ;;
    *) printf '%s' "$first" ;;
  esac
}

# release_keep <NAME> <value>: the value kept in the Keychain, as release_keychain reads it. security
# reads its commands from standard input here, so the value never stands on a command line.
release_keep() {
  local encoded count index=1 account prefix
  encoded="$(printf '%s' "$2" | base64 | tr -d '\n')"
  count=$(((${"$"}{#encoded} + 2999) / 3000))
  {
    while [ "$index" -le "$count" ]; do
      if [ "$index" -eq 1 ]; then account="$1" prefix="b64*$count:"; else account="$1.$index" prefix=""; fi
      printf 'add-generic-password -U -s %s -a %s -w %s%s\n' "$RELEASE_KEYCHAIN_SERVICE" "$account" "$prefix" "$(printf '%s' "$encoded" | cut -c "$(((index - 1) * 3000 + 1))-$((index * 3000))")"
      index=$((index + 1))
    done
  } | security -i >/dev/null 2>&1
}

# release_forget_hint <NAME>: the command that forgets what the Keychain keeps for NAME, chunks included.
release_forget_hint() {
  printf 'for account in %s %s.2 %s.3 %s.4; do security delete-generic-password -s %s -a "$account"; done' "$1" "$1" "$1" "$1" "$RELEASE_KEYCHAIN_SERVICE"
}

# release_forget <NAME>...: forgets what the Keychain keeps for each NAME, its chunks included, so the
# next release reads it from 1Password or asks for it. Nothing kept is no error.
release_forget() {
  local name index
  command -v security >/dev/null 2>&1 || return 0
  for name in "$@"; do
    security delete-generic-password -s "$RELEASE_KEYCHAIN_SERVICE" -a "$name" >/dev/null 2>&1 || true
    index=2
    while security delete-generic-password -s "$RELEASE_KEYCHAIN_SERVICE" -a "$name.$index" >/dev/null 2>&1; do
      index=$((index + 1))
    done
    ok "The Keychain keeps no $name now."
  done
}

# release_op_ref <NAME>: where 1Password holds NAME, an op:// reference: RELEASE_OP_<NAME> where it is
# set, else the field "credential" of the item named NAME in the vault RELEASE_OP_VAULT; nothing where
# neither is set, and 1Password is then not asked.
release_op_ref() {
  local ref
  ref="$(printenv "RELEASE_OP_$1" || true)"
  if [ -z "$ref" ] && [ -n "${"$"}{RELEASE_OP_VAULT:-}" ]; then ref="op://$RELEASE_OP_VAULT/$1/credential"; fi
  printf '%s' "$ref"
}

# release_onepassword <NAME>: the value 1Password holds at NAME's reference, nothing where none is set.
# Where op is missing or cannot read it, it says so on standard error, and the Keychain is asked next.
release_onepassword() {
  local ref
  ref="$(release_op_ref "$1")"
  [ -n "$ref" ] || return 0
  if ! command -v op >/dev/null 2>&1; then
    warn "$1 is to be read from 1Password ($ref), and op is not installed (brew install 1password-cli): the Keychain is asked instead."
    return 0
  fi
  op read --no-newline "$ref" 2>/dev/null || warn "1Password did not give $1 from $ref (unlocked, signed in, the item and its field there?): the Keychain is asked instead."
}

# release_signing_key <armored secret key>: whether it is the key this repository signs with, named by
# RELEASE_SIGNING_FINGERPRINT where set, and unexpired. It names the key's fingerprint and expiry
# either way, and says why where it is not. The key reaches gpg on its standard input, and nothing is
# imported.
release_signing_key() {
  local listed fingerprint expires day
  command -v gpg >/dev/null 2>&1 || { echo "gpg is not installed, so the key cannot be read: brew install gnupg." >&2; return 1; }
  listed="$(printf '%s\n' "$1" | gpg --batch --with-colons --show-keys 2>/dev/null || true)"
  fingerprint="$(printf '%s\n' "$listed" | awk -F: '$1 == "sec" || $1 == "pub" { primary = 1; next } primary && $1 == "fpr" { print $10; exit }')"
  [ -n "$fingerprint" ] || { echo "gpg reads no key from it: it is no ASCII-armoured key." >&2; return 1; }
  expires="$(printf '%s\n' "$listed" | awk -F: '$1 == "sec" || $1 == "pub" { print $7; exit }')"
  if [ -z "$expires" ]; then
    day=never
  else
    day="$(date -u -r "$expires" +%Y-%m-%d 2>/dev/null || date -u -d "@$expires" +%Y-%m-%d)"
  fi
  info "The signing key is $fingerprint, expiring $day."
  if [ -n "${"$"}{RELEASE_SIGNING_FINGERPRINT:-}" ] && [ "$fingerprint" != "$RELEASE_SIGNING_FINGERPRINT" ]; then
    echo "It is not the key this repository signs with, $RELEASE_SIGNING_FINGERPRINT." >&2
    return 1
  fi
  if [ -n "$expires" ] && [ "$expires" -le "$(date +%s)" ]; then
    echo "It expired on $day." >&2
    return 1
  fi
}

# release_secret <NAME> <what it is> [<check> [multiline]]: exports NAME, from the environment, else
# 1Password (release_op_ref), else the macOS Keychain (service $RELEASE_KEYCHAIN_SERVICE, account NAME),
# else asked for with the input hidden where a terminal is attached, and says where it came from. A
# multiline value is an armored key, read whole, through its "-----END ... -----" line, whatever blank
# lines it holds. <check>, a function given the value, says whether it works, and prints why where it
# does not. A value asked for that works is offered to be kept in the Keychain, and how to keep it in
# 1Password is shown. Nothing is written to a file, and the value never stands on a command line.
release_secret() {
  local name="$1" what="$2" check="${"$"}{3:-}" multiline="${"$"}{4:-}" value="" from=environment line source
  value="$(printenv "$name" || true)"
  if [ -z "$value" ]; then
    value="$(release_onepassword "$name")"
    [ -z "$value" ] || from=1Password
  fi
  if [ -z "$value" ]; then
    value="$(release_keychain "$name")"
    [ -z "$value" ] || from=Keychain
  fi
  if [ -z "$value" ]; then
    [ -t 0 ] || die "$name, $what, is in neither the environment, 1Password nor the Keychain, and nothing can ask for it here." \
      "Run the release from a terminal: it asks for it, and offers to keep it in the Keychain."
    if [ -n "$multiline" ]; then
      printf '%s, %s (paste it whole: it ends at its -----END line): ' "$name" "$what" >&2
    else
      printf '%s, %s: ' "$name" "$what" >&2
    fi
    # Echo comes back however the prompt ends, Ctrl-C included.
    trap 'stty echo; exit 130' INT TERM
    stty -echo
    if [ -n "$multiline" ]; then
      while IFS= read -r line; do
        value="$value$line
"
        case "$line" in -----END*-----) break ;; esac
      done
    else
      IFS= read -r value || true
    fi
    stty echo
    trap - INT TERM
    printf '\n' >&2
    [ -n "$value" ] || die "No value was given for $name, $what." "Run the release again, and give it."
    from=prompt
  fi
  case "$from" in
    1Password) source="1Password ($(release_op_ref "$name"))" ;;
    Keychain) source="the Keychain ($RELEASE_KEYCHAIN_SERVICE)" ;;
    prompt) source="what was typed" ;;
    *) source="the environment" ;;
  esac
  info "$name, $what: from $source."
  if [ -n "$check" ] && ! "$check" "$value"; then
    case "$from" in
      Keychain)
        die "$name, $what, from $source, does not work: the line above says why." \
          "Forget it (release --forget, or $(release_forget_hint "$name")), then run the release again, which reads it from 1Password or asks for it."
        ;;
      1Password)
        die "$name, $what, from $source, does not work: the line above says why." \
          "Put the right value in that 1Password item, then run the release again."
        ;;
    esac
    die "$name, $what, from $source, does not work: the line above says why." "Run the release again with the right value."
  fi
  export "$name=$value"
  # Named, so what outlives the release (an emulator it starts) is started without it.
  RELEASE_SECRET_NAMES="${"$"}{RELEASE_SECRET_NAMES:-} $name"
  if [ "$from" = prompt ]; then
    info "To keep $name in 1Password, which the release reads first: an item named $name in a vault of yours, its value in a field named credential (pasted in the app, never on a command line), then export RELEASE_OP_VAULT=<that vault>."
  fi
  if [ "$from" = prompt ] && command -v security >/dev/null 2>&1; then
    printf 'Keep %s in the Keychain (%s), so the next release need not ask? [y/N] ' "$name" "$RELEASE_KEYCHAIN_SERVICE" >&2
    read -r line || line=""
    case "$line" in
      y | Y | yes | Yes)
        if release_keep "$name" "$value"; then ok "Kept $name in the Keychain."; else warn "The Keychain did not keep $name: the next release asks for it again."; fi
        ;;
    esac
  fi
}
`
    .split("\n")
    // A backquote is escaped in the template; a comment needs no escape, a double-quoted message does.
    .map((line) => (/^\s*#/.test(line) ? line.replaceAll("\\`", "`") : line));
}

// The output and tool checks every shell script shares. Deploy logic stays in each
// repository that deploys: this holds only what any script needs before it starts.
function commonShell() {
  return [
    "#!/usr/bin/env bash",
    `# ${GENERATED}`,
    "#",
    "# What every script under scripts/ needs before it starts: how it prints, how it",
    "# stops, and how it checks the tools it will run. A script checks every CLI it runs",
    "# before it has any effect, and `node ../ai/scripts/apply.mjs --check` fails one that",
    "# does not.",
    "#",
    "# Sourced, never executed: . \"$(dirname \"$0\")/lib/common.sh\", and from a script one folder",
    "# down: . \"$(dirname \"$0\")/../lib/common.sh\"",
    "# bash 3.2, because macOS still ships it as /bin/bash, and safe under `set -euo pipefail`.",
    "",
    "if [ -t 1 ]; then",
    "  PF_RESET=$'\\033[0m'",
    "  PF_BOLD=$'\\033[1m'",
    "  PF_RED=$'\\033[31m'",
    "  PF_GREEN=$'\\033[32m'",
    "  PF_YELLOW=$'\\033[33m'",
    "  PF_DIM=$'\\033[2m'",
    "else",
    '  PF_RESET=""; PF_BOLD=""; PF_RED=""; PF_GREEN=""; PF_YELLOW=""; PF_DIM=""',
    "fi",
    "",
    'info() { echo "${PF_DIM}·${PF_RESET} $*"; }',
    'ok()   { echo "${PF_GREEN}✓${PF_RESET} $*"; }',
    'warn() { echo "${PF_YELLOW}!${PF_RESET} $*" >&2; }',
    "",
    "# die <message> [<next-step>...]: what went wrong, then each concrete thing to do about",
    '# it under "Next:". It exits the current shell, so call it from the main shell of a',
    "# script, never from inside a pipeline.",
    "die() {",
    '  local message="$1" step',
    "  shift",
    '  echo "" >&2',
    '  echo "${PF_RED}${PF_BOLD}✗ $message${PF_RESET}" >&2',
    '  if [ "$#" -gt 0 ]; then',
    '    echo "" >&2',
    '    echo "${PF_BOLD}Next:${PF_RESET}" >&2',
    '    for step in "$@"; do',
    '      echo "  $step" >&2',
    "    done",
    "  fi",
    '  echo "" >&2',
    "  exit 1",
    "}",
    "",
    'has_cmd() { command -v "$1" >/dev/null 2>&1; }',
    "",
    "# require_cmd <command> <install hint>: a tool mise.toml does not pin, such as what ships",
    "# with the operating system. A pinned tool goes through require_pinned.",
    "require_cmd() {",
    '  has_cmd "$1" && return 0',
    "  die \"'$1' is not on PATH.\" \"$2\"",
    "}",
    "",
    "# require_pinned <command> [<then>]: a tool mise.toml pins. Absent from PATH means",
    "# `mise install` has not run since the pin was added, or this shell is not one mise",
    "# activates, and the hint covers both. <then> is a step the tool needs once it is",
    "# installed, such as a login.",
    "require_pinned() {",
    '  has_cmd "$1" && return 0',
    "  die \"'$1' is not on PATH. mise.toml pins it.\" \\",
    '    "mise install${2:+    # then: $2}" \\',
    '    "Still missing? This shell does not activate mise: add eval \\"\\$(mise activate zsh)\\" to your" \\',
    '    "shell profile, or run the command under \\`mise exec --\\`. No mise at all: sh .agents/setup"',
    "}",
    "",
    "# The script itself, as an absolute path, read at source time, so a script sources this before it changes directory.",
    '_COMMON_SCRIPT="$(cd "$(dirname "$0")" 2>/dev/null && pwd)/$(basename "$0")"',
    "",
    "# answer_help \"$@\": with -h or --help first, prints the script's USAGE-START block, or",
    "# else its leading comment, and exits 0. It runs before the tool checks, so asking how a",
    "# script works never needs its tools.",
    "answer_help() {",
    '  case "${1:-}" in',
    "    -h | --help) ;;",
    "    *) return 0 ;;",
    "  esac",
    "  if grep -q '^# USAGE-START' \"$_COMMON_SCRIPT\"; then",
    "    sed -n '/^# USAGE-START/,/^# USAGE-END/p' \"$_COMMON_SCRIPT\" | sed '1d;$d' | sed 's/^# \\{0,1\\}//'",
    "  else",
    "    sed -n '2,/^[^#]/p' \"$_COMMON_SCRIPT\" | sed -n 's/^# \\{0,1\\}//p'",
    "  fi",
    "  exit 0",
    "}",
    "",
  ].join("\n");
}

// scripts/lib/upkeep.sh, in a repository whose manifest sets `upkeep`: what its disk check, its clean
// of the repository and its prune of the toolchains every checkout on the machine shares have in
// common, so each of those scripts keeps only what its toolchain needs.
function upkeepShell() {
  return String.raw`#!/usr/bin/env bash
# ${GENERATED}
#
# What the upkeep scripts of a repository with a heavy toolchain share (its manifest's \`upkeep\`):
# the check of the free disk the gate starts with, the clean of what the builds left behind inside
# the repository, and the prune of the toolchains every checkout on the machine shares, which is a
# person's to run. Neither deletes what it cannot account for: a clean stays inside the repository,
# a prune keeps what any checkout beside this one pins and what a running process holds open, and
# each can list what it would delete without deleting it.
#
# Sourced, never executed, after lib/common.sh: . "$(dirname "$0")/lib/upkeep.sh", and from a
# script one folder down: . "$(dirname "$0")/../lib/upkeep.sh"
# bash 3.2, because macOS still ships it as /bin/bash, and safe under \`set -euo pipefail\`.

# The repository's root, read from where this file sits (scripts/lib/), whatever directory the
# script was started from and whichever folder of scripts/ it sits in.
upkeep_root="$(cd "$(dirname "${"$"}{BASH_SOURCE[0]}")/../.." && pwd -P)"

# What a clean or a prune found (upkeep_found paths, upkeep_freed_kb kilobytes of them) and kept
# because a process held it open (upkeep_kept_open), and whether it only lists what it would delete
# (upkeep_lists), which upkeep_options sets.
upkeep_found=0
upkeep_freed_kb=0
upkeep_kept_open=0
upkeep_lists=0
upkeep_all=0
upkeep_dry_run=0
upkeep_yes=0

# upkeep_script: the running script's path from the repository's root, which a hint names.
upkeep_script() {
  local at="/$0"
  printf 'scripts/%s' "${"$"}{at##*/scripts/}"
}

# upkeep_options <option>... -- <argument>...: the script's arguments, each one of the <option>s it
# takes, --all (every build directory, not only those nothing uses), --dry-run (list, delete
# nothing) and --yes (delete what a prune lists), read into $upkeep_all, $upkeep_dry_run and
# $upkeep_yes, 1 where given and 0 where not. A bare \`--\`, which \`mise run <task> -- <arguments>\`
# can pass on, is skipped, and anything else stops the script, pointing at its --help. A script that
# takes --yes lists alone without it, and one that takes --dry-run lists alone with it: that is
# $upkeep_lists, which remove and prune follow.
upkeep_options() {
  local offered=" " argument
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
    offered="$offered$1 "
    shift
  done
  [ "$#" -eq 0 ] || shift
  upkeep_all=0
  upkeep_dry_run=0
  upkeep_yes=0
  for argument in "$@"; do
    [ "$argument" != -- ] || continue
    case "$offered" in
      *" $argument "*) ;;
      *) die "Unknown argument: $argument" "bash $(upkeep_script) --help" ;;
    esac
    case "$argument" in
      --all) upkeep_all=1 ;;
      --dry-run) upkeep_dry_run=1 ;;
      --yes) upkeep_yes=1 ;;
    esac
  done
  upkeep_lists="$upkeep_dry_run"
  case "$offered" in
    *" --yes "*) [ "$upkeep_yes" = 1 ] || upkeep_lists=1 ;;
  esac
}

# human <kilobytes>: a size the way df and du print it to a person.
human() {
  awk -v k="$1" 'BEGIN { if (k >= 1048576) printf "%.1f GB", k / 1048576; else printf "%.0f MB", k / 1024 }'
}

# check_disk <first> <later> <built> <next step>...: stops the gate before it starts where the disk
# the repository builds on, measured at its root, lacks room for it. A build that runs the disk out
# of space fails part-way, can leave a file it was writing cut short, and stops every other program
# on the machine that writes. A first gate asks for <first> GB free; a later one, which rewrites
# what it built in place, for <later> GB, and a gate is a later one where every directory <built>
# names (space-separated, from the root) exists. MOUNTAYA_MIN_FREE_GB, when set, asks for that many
# instead. Under CI the runner is sized for the gate, and the check passes saying so. Short of room
# it stops, naming each <next step>, what frees some, and how to ask for less.
check_disk() {
  local first="$1" later="$2" built="$3" need directory free_gb
  shift 3
  if [ -n "${"$"}{CI:-}" ]; then
    ok "CI: the runner is sized for the gate, so the free space is not checked"
    return 0
  fi
  need="$later"
  for directory in $built; do
    [ -d "$upkeep_root/$directory" ] || need="$first"
  done
  [ -z "${"$"}{MOUNTAYA_MIN_FREE_GB:-}" ] || need="$MOUNTAYA_MIN_FREE_GB"
  free_gb="$(df -Pk "$upkeep_root" | awk 'NR == 2 { printf "%d", $4 / 1048576 }')"
  [ "$free_gb" -ge "$need" ] || die "The disk this repository builds on has ${"$"}{free_gb} GB free, and the gate asks for ${"$"}{need} GB." "$@" \
    "MOUNTAYA_MIN_FREE_GB=<n> mise run ci # ask for less, knowing a full disk stops the build part-way"
  ok "${"$"}{free_gb} GB free on the disk this repository builds on; the gate asks for ${"$"}{need} GB"
}

# upkeep_drop <path> <why>: one path counted, with its size, then deleted, or, where the script
# lists alone, named as one that would be. remove and prune first decide whether it may go.
upkeep_drop() {
  local kb
  kb="$(du -sk "$1" 2>/dev/null | awk '{ print $1 }' || true)"
  upkeep_found=$((upkeep_found + 1))
  upkeep_freed_kb=$((upkeep_freed_kb + ${"$"}{kb:-0}))
  if [ "$upkeep_lists" = 1 ]; then
    info "would delete $1 ($(human "${"$"}{kb:-0}")): $2"
  else
    rm -rf "$1"
    info "deleted $1 ($(human "${"$"}{kb:-0}")): $2"
  fi
}

# remove <path> <why>: the clean's delete, of one path of the repository named from its root, or,
# under --dry-run, its listing, with its size and why. A path that is absolute, holds \`..\`, is the
# root itself, or whose directory leads out of the repository through a link stops the script
# before anything is deleted there; a link is deleted as a link, never what it leads to.
remove() {
  local target="$1" parent=""
  [ -e "$target" ] || [ -L "$target" ] || return 0
  case "$target" in
    /* | . | ./ | */. | .. | ../* | */.. | */../*) ;;
    *) parent="$(cd "$(dirname "$target")" 2>/dev/null && pwd -P || true)" ;;
  esac
  case "${"$"}{parent:-/nowhere}/" in
    "$upkeep_root"/*) ;;
    *) die "Refusing to delete ${"$"}{target}: it is not inside ${"$"}{upkeep_root}, and this script deletes nothing else." \
      "bash $(upkeep_script) --dry-run   # what it would delete" ;;
  esac
  upkeep_drop "$target" "$2"
}

# held_open <path>: whether a running process holds <path> open, or a file under it where it is a
# directory, as lsof reports it. lsof's exit status is no answer: it fails for every file under a
# directory it finds no process holding, so what it prints, the holders' process ids, is read.
# Where lsof is missing the answer is no, and the script says once that it could not ask.
upkeep_asked_lsof=0
held_open() {
  local holders
  if ! has_cmd lsof; then
    [ "$upkeep_asked_lsof" = 1 ] || warn "lsof is not on PATH, so whether a running process holds a path open cannot be asked: that check is skipped"
    upkeep_asked_lsof=1
    return 1
  fi
  if [ -d "$1" ] && [ ! -L "$1" ]; then
    holders="$(lsof -t +D "$1" 2>/dev/null || true)"
  else
    holders="$(lsof -t -- "$1" 2>/dev/null || true)"
  fi
  [ -n "$holders" ]
}

# prune <path> <why>: the prune's delete, of one path outside the repository, a toolchain every
# checkout on this machine may share, under --yes, or else its listing, with its size and why. A
# path a running process holds open (held_open) is kept either way, and named.
prune() {
  [ -e "$1" ] || [ -L "$1" ] || return 0
  if held_open "$1"; then
    upkeep_kept_open=$((upkeep_kept_open + 1))
    info "kept $1: a running process holds it open"
    return 0
  fi
  upkeep_drop "$1" "$2"
}

# upkeep_tally <what stays> [<how to delete>]: the closing line. "Nothing to delete: <what stays>"
# where nothing was found; else the room freed, or, where the script listed alone, the room that
# would be, then <how to delete> where given. The paths kept because a process held them open are
# counted after it.
upkeep_tally() {
  if [ "$upkeep_found" = 0 ]; then
    ok "Nothing to delete: $1"
  elif [ "$upkeep_lists" = 1 ]; then
    ok "$(human "$upkeep_freed_kb") would be freed${"$"}{2:+: $2}"
  else
    ok "$(human "$upkeep_freed_kb") freed"
  fi
  [ "$upkeep_kept_open" = 0 ] || warn "$upkeep_kept_open path(s) kept because a running process holds them open: run this again once it stops."
}

# version_of_wrapper <gradle-wrapper.properties>: the Gradle version its distribution names.
version_of_wrapper() {
  sed -n 's|^distributionUrl=.*gradle-\([0-9][0-9.]*\)-[a-z]*\.zip.*|\1|p' "$1" | sed -n 1p
}

# mise_pin <tool>: the version the repository's mise.toml pins <tool> at, \`<tool> = "<version>"\`
# on a line of its own; nothing where it pins none.
mise_pin() {
  sed -n 's/^'"$1"' = "\([^"]*\)".*/\1/p' "$upkeep_root/mise.toml" | sed -n 1p
}

# checkout_pins: the mise.toml of every checkout beside this one, this one's included
# (../*/mise.toml), as one text.
checkout_pins() {
  cat "$upkeep_root"/../*/mise.toml 2>/dev/null || true
}

# named <text>: whether any ../*/mise.toml names <text> as written, read once. A substring test and
# no pipe: under pipefail, \`printf | grep -q\` answers "not named" whenever grep finds the text and
# exits while printf still writes, which the pins, larger than a pipe's buffer can be, make happen.
named() {
  [ -n "${"$"}{upkeep_pins+read}" ] || upkeep_pins="$(checkout_pins)"
  [[ "$upkeep_pins" == *"$1"* ]]
}

# xcode_pinned <version>: on macOS, stops the script where the selected Xcode is not <version>, the
# one mise.toml names: mise cannot install Xcode, so its pin is asserted instead, and a gate that
# passed on another toolchain says nothing about this one. Off macOS no Apple target is built, and
# Xcode is not asked for. $xcode_said is what the check's closing line says of it.
xcode_pinned() {
  local selected
  if [ "$(uname -s)" != Darwin ]; then
    xcode_said="; no Xcode off macOS"
    return 0
  fi
  require_cmd xcodebuild "Xcode, installed by hand from the App Store or developer.apple.com"
  selected="$(xcodebuild -version | sed -n 1p)"
  [ "$selected" = "Xcode $1" ] || die "mise.toml names Xcode $1, and the selected one is ${"$"}{selected}." \
    "Install Xcode $1, then select it: sudo xcode-select -s /Applications/Xcode.app"
  xcode_said=", Xcode $1"
}

# prune_mise_installs <tool>...: mise's installs of each tool at a version no ../*/mise.toml pins,
# as \`<tool> = "<version>"\` or as \`<tool>@<version>\`, the way a task names one, then, under --yes,
# the links mise left pointing at nothing. The version this checkout runs on, as \`mise where\`
# reports it, is kept whatever the pins read. A pin that moves leaves gigabytes behind: an Android
# SDK holds its system images, emulator and NDK inside its version's directory. Nothing where mise
# is not on PATH, which it says.
prune_mise_installs() {
  local tool current installs version_dir version link
  if ! has_cmd mise; then
    info "mise is not on PATH, so its installs are not looked at"
    return 0
  fi
  for tool in "$@"; do
    current="$(mise where "$tool" 2>/dev/null || true)"
    [ -n "$current" ] || continue
    installs="$(dirname "$current")"
    for version_dir in "$installs"/*; do
      if [ ! -d "$version_dir" ] || [ -L "$version_dir" ] || [ "$version_dir" = "$current" ]; then continue; fi
      version="$(basename "$version_dir")"
      if named "$tool = \"$version\"" || named "$tool@$version"; then continue; fi
      prune "$version_dir" "no checkout's mise.toml pins $tool $version"
    done
    [ "$upkeep_lists" = 0 ] || continue
    for link in "$installs"/*; do
      if [ -L "$link" ] && [ ! -e "$link" ]; then rm -f "$link"; fi
    done
  done
}

# prune_android_sdk: in the Android SDK every checkout on this machine installs into (ANDROID_HOME,
# which mise sets), each platform, build-tools release, NDK and system image no ../*/mise.toml names,
# as a path (\`platforms/android-36\`) or as sdkmanager's package (\`platforms;android-36\`). The newest
# NDK and the newest build-tools are kept: the Android Gradle plugin picks them for itself. Nothing
# where ANDROID_HOME is not set, which it says.
prune_android_sdk() {
  local newest_ndk newest_tools entry name relative
  if [ -z "${"$"}{ANDROID_HOME:-}" ] || [ ! -d "$ANDROID_HOME" ]; then
    info "ANDROID_HOME is not set, so the Android SDK is not looked at: run this under mise"
    return 0
  fi
  newest_ndk="$(ls "$ANDROID_HOME"/ndk 2>/dev/null | sort -V | tail -n 1 || true)"
  newest_tools="$(ls "$ANDROID_HOME"/build-tools 2>/dev/null | sort -V | tail -n 1 || true)"
  for entry in "$ANDROID_HOME"/platforms/* "$ANDROID_HOME"/build-tools/* "$ANDROID_HOME"/ndk/* "$ANDROID_HOME"/system-images/*/*/*; do
    [ -d "$entry" ] || continue
    relative="${"$"}{entry#"$ANDROID_HOME"/}"
    name="$(basename "$entry")"
    case "$relative" in
      build-tools/*) [ "$name" != "$newest_tools" ] || continue ;;
      ndk/*) [ "$name" != "$newest_ndk" ] || continue ;;
    esac
    named "$relative" || named "$(printf '%s' "$relative" | tr / ';')" || prune "$entry" "no checkout's mise.toml names $relative"
  done
}

# prune_avds <prefix>: each emulator device named <prefix>* that no ../*/mise.toml creates, as an
# android:emulator task's avdmanager line names it (\`--name <device>\`), with its .ini.
prune_avds() {
  local home device name
  home="${"$"}{ANDROID_AVD_HOME:-${"$"}{ANDROID_USER_HOME:-$HOME/.android}/avd}"
  for device in "$home/$1"*.avd; do
    [ -d "$device" ] || continue
    name="$(basename "$device" .avd)"
    ! named "--name $name" || continue
    prune "$device" "no checkout's mise.toml creates the emulator device $name"
    prune "$home/$name.ini" "no checkout's mise.toml creates the emulator device $name"
  done
}
`
    .split("\n")
    // A backquote is escaped in the template; a comment needs no escape, a double-quoted message does.
    .map((line) => (/^\s*#/.test(line) ? line.replaceAll("\\`", "`") : line))
    .join("\n");
}

function installHook(hooks, manifest) {
  return [
    "#!/bin/sh",
    `# ${GENERATED}`,
    "#",
    "# Wires .githooks/ into this clone's git hooks. `sh .agents/setup` and",
    "# `node ../ai/scripts/apply.mjs` run it whenever the hooks are missing; by hand:",
    "# sh .githooks/install",
    "#",
    "# It never sets core.hooksPath. Entire keeps its own hooks in .git/hooks, chains",
    "# a hook it finds there as <hook>.pre-entire (its own runs first), and records",
    "# nothing once git looks for hooks anywhere else. Its Brain plugin chains pre-push",
    "# the same way, as <hook>.pre-entire-brain.",
    ...(hooks.includes("pre-push")
      ? [
          "#",
          "# It removes the pre-push hooks no hook of that chain runs any more, where each was",
          "# Entire's, Brain's or its own; a hook none of them wrote stays where it is.",
        ]
      : []),
    "set -eu",
    ...toTopLevel("Not in a git work tree: .githooks/install wires the hooks of a clone."),
    'hooks="$(git rev-parse --git-common-dir)/hooks"',
    'mkdir -p "$hooks"',
    'resolved=$(git rev-parse --git-path hooks)',
    'if [ ! -d "$resolved" ] || [ "$(cd "$resolved" && pwd -P)" != "$(cd "$hooks" && pwd -P)" ]; then',
    "  printf 'core.hooksPath sends git to %s, where neither these hooks nor Entire'\"'\"'s run. Unset it with `git config --unset core.hooksPath` and run this again.\\n' \"$resolved\" >&2",
    "  exit 1",
    "fi",
    "",
    `mark=${sq(HOOK_MARK)}`,
    'ours() { [ -f "$1" ] && grep -q "$mark" "$1"; }',
    "entires() { [ -f \"$1\" ] && grep -q '# Entire CLI hooks' \"$1\"; }",
    "refuse() {",
    "  printf '%s holds a hook this script did not write. Move it aside or merge it by hand, then run this again.\\n' \"$1\" >&2",
    "  exit 1",
    "}",
    "",
    "# stub <script in .githooks/> <hook file>",
    "stub() {",
    '  cat >"$2" <<EOF',
    "#!/bin/sh",
    "# $mark: installed by .githooks/install, runs .githooks/$1",
    'MOUNTAYA_HOOK_NAME=\\$(basename "\\$0")',
    "export MOUNTAYA_HOOK_NAME",
    'exec sh "\\$(git rev-parse --show-toplevel)/.githooks/$1" "\\$@"',
    "EOF",
    '  chmod +x "$2"',
    "  printf 'installed %s\\n' \"$2\"",
    "}",
    "",
    ...(hooks.includes("pre-commit")
      ? [
          "# Entire never uses pre-commit.",
          'if [ -f "$hooks/pre-commit" ] && ! ours "$hooks/pre-commit"; then refuse "$hooks/pre-commit"; fi',
          'stub pre-commit "$hooks/pre-commit"',
          "",
        ]
      : []),
    "# What an earlier version installed: a post-push run from reference-transaction, and the",
    manifest.runner === "none"
      ? "# stamps and log it kept. Nothing runs the gate after a push any more, so they go."
      : partialCi(manifest)
        ? "# stamps and log it kept. No hook runs the gate after a push any more, so they go."
        : "# stamps and log it kept. The gate runs in CI now, so they go.",
    "# shellcheck disable=SC2043 # one hook today, and the list is where the next one goes",
    `for old in ${STALE_HOOKS.join(" ")}; do`,
    '  if ours "$hooks/$old"; then rm -f "$hooks/$old" && printf \'removed %s\\n\' "$hooks/$old"; fi',
    "done",
    'state="$(git rev-parse --git-common-dir)/mountaya"',
    'rm -rf "$state/ci" "$state/pushing" "$state/post-push.log"',
    "",
    ...(hooks.includes("pre-push")
      ? [
          "# Entire owns pre-push, and its Brain plugin chains itself in too, each moving aside what",
          "# it finds, in whichever order they ran: Entire's hook runs pre-push.pre-entire beside it,",
          "# Brain's runs <itself>.pre-entire-brain. This hook goes at the end of that chain. With",
          "# nothing to chain it, it takes pre-push itself and runs Entire's step there, and Entire",
          "# chains it on its next agent session or `entire enable`.",
          "brains() { [ -f \"$1\" ] && grep -q '# entire-brain push hook' \"$1\"; }",
          'at="$hooks/pre-push"',
          'seen=" "',
          'while [ -f "$at" ] && ! ours "$at"; do',
          '  case "$seen" in *" $at "*) refuse "$at" ;; esac',
          '  seen="$seen$at "',
          '  if entires "$at" && grep -q "pre-push.pre-entire" "$at"; then',
          '    at="$hooks/pre-push.pre-entire"',
          '  elif brains "$at"; then',
          '    at="$at.pre-entire-brain"',
          '  elif entires "$at" && [ "$at" = "$hooks/pre-push" ]; then',
          "    break",
          '  elif entires "$at"; then',
          "    printf '%s is Entire'\"'\"'s hook, chaining nothing after it. Run `entire enable`, which rewrites it, then this again.\\n' \"$at\" >&2",
          "    exit 1",
          "  else",
          '    refuse "$at"',
          "  fi",
          "done",
          'stub pre-push "$at"',
          "# What no hook of the chain runs any more: copies of this hook a rechaining left, and",
          "# Entire's or Brain's own hooks moved aside where nothing chains them. A hook none of",
          "# them wrote stays.",
          'chain="$seen$at "',
          'for old in "$hooks"/pre-push.*; do',
          '  case "$chain" in *" $old "*) continue ;; esac',
          '  if ours "$old" || entires "$old" || brains "$old"; then',
          '    rm -f "$old"',
          "    printf 'removed %s\\n' \"$old\"",
          "  fi",
          "done",
          "",
        ]
      : []),
  ].join("\n");
}

function githooks(repo, manifest) {
  if (manifest.ci !== undefined) {
    throw new Error("manifest ci is gone: the gate is mise.toml's `ci` task, pre-commit its `ci:quick` task and the deploy its `deploy` task");
  }
  const tasks = gateTasks(repo);
  const files = {
    ".githooks/pre-commit": tasks.quick ? preCommitHook(manifest) : null,
    ".githooks/pre-push": tasks.ci ? prePushHook(manifest) : null,
    // Rendered by an earlier version, and removed wherever they are still found.
    ".githooks/reference-transaction": null,
    ".githooks/post-push": null,
  };
  const hooks = ["pre-commit", "pre-push"].filter((hook) => files[`.githooks/${hook}`]);
  files[".githooks/install"] = hooks.length > 0 ? installHook(hooks, manifest) : null;
  // The gate runs in CI, except where the manifest says no runner can build this repository.
  files[".depot/workflows/ci.yml"] = tasks.ci && manifest.runner !== "none" ? ciWorkflow(repo, manifest, tasks) : null;
  // The read-only GitHub mirror, in a repository the baseline mirrors and in no other.
  files[".depot/workflows/mirror.yml"] = mirrored(repo) ? mirrorWorkflow(repo, manifest) : null;
  files[".agents/mirror"] = mirrored(repo) ? mirrorScript(repo, manifest) : null;
  checkWorkflowMise(repo);
  // Every repository has one: impact and gate read the workspace from any of them.
  files[".agents/siblings"] = siblingsScript(repo, manifest);
  // A sibling on Entire reaches CI only as the bundle its own CI publishes.
  for (const name of siblingsOnEntire(manifest).filter((sibling) => !baseline.siblings.published.includes(sibling))) {
    problem(repo, `${name} is a sibling on Entire, and its CI publishes no bundle for CI here to fetch: add it to \`siblings.published\` in ai/workspace/baseline.json, then render ${name}`);
  }
  for (const [relative, content] of Object.entries(files)) {
    if (content) emit(repo, relative, content);
    else if (exists(path.join(repo, relative)) && isGenerated(fs.readFileSync(path.join(repo, relative), "utf8"))) remove(repo, relative);
  }
  removeEmptyDir(repo, ".depot/workflows");
  removeEmptyDir(repo, ".depot");
  checkSiblingsLock(repo, manifest);
  if (!files[".githooks/install"] || !isGitRepository(repo)) return;
  const missing = hooks.filter((hook) => !hookInstalled(repo, hook));
  const stale = STALE_HOOKS.filter((hook) => hookInstalled(repo, hook));
  // Entire's, Brain's or this hook's copies a rechaining left where nothing runs them.
  const orphans = hooks.includes("pre-push") ? orphanedHooks(repo, "pre-push") : [];
  if (missing.length === 0 && stale.length === 0 && orphans.length === 0) return;
  if (CHECK) {
    if (missing.length > 0) problem(repo, `the git hooks are not installed in this clone (${missing.join(", ")}): run \`sh .githooks/install\``);
    if (stale.length > 0) problem(repo, `this clone still runs a hook nothing renders any more (${stale.join(", ")}): run \`sh .githooks/install\``);
    if (orphans.length > 0) problem(repo, `this clone keeps pre-push hooks nothing runs any more (${orphans.join(", ")}): run \`sh .githooks/install\``);
    return;
  }
  // A rendered hook that is not wired runs nowhere, so rendering it wires it.
  const install = spawnSync("sh", [".githooks/install"], { cwd: repo, encoding: "utf8" });
  if (install.status === 0) console.log(`  installed the git hooks (${[...missing, ...[...stale, ...orphans].map((hook) => `removed ${hook}`)].join(", ")})`);
  else problem(repo, `sh .githooks/install failed: ${`${install.stderr}${install.stdout}`.trim()}`);
}

// A lock that pins something other than the manifest's siblings tests the wrong thing in CI.
// A missing one is not reported here, since it cannot be written before the siblings are
// pushed: pre-commit writes and stages it then, pre-push stops a pushed commit without it,
// and CI stops on it too. In a clone whose hooks were never installed only CI does: those
// missing hooks are what --check reports there.
function checkSiblingsLock(repo, manifest) {
  const file = path.join(repo, "siblings.lock");
  const siblings = manifest.siblings ?? [];
  if (!exists(file)) return;
  if (siblings.length === 0) {
    problem(repo, "siblings.lock exists, and .agents/manifest.json lists no siblings: delete it");
    return;
  }
  const pinned = new Map(
    fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("#"))
      .map((line) => line.trim().split(/\s+/)),
  );
  for (const name of siblings) {
    if (!/^[0-9a-f]{40}$/.test(pinned.get(name) ?? "")) problem(repo, `siblings.lock pins no full commit for ${name}: run \`sh .agents/siblings pin ${name}\``);
  }
  for (const name of pinned.keys()) {
    if (!siblings.includes(name)) problem(repo, `siblings.lock pins ${name}, which is not a sibling in .agents/manifest.json: run \`sh .agents/siblings pin\``);
  }
}

// --- Setup: one command for a fresh clone ------------------------------------------------

// `.agents/setup` does only what has to happen before ../ai exists: the Entire
// CLI, the login, the clone of ai itself, and mise. Everything after that is
// scripts/setup.mjs, one implementation for every repository, read from the
// checkout beside it and run on the Node ai's mise.toml pins.
function setupStub(repo) {
  const ai = repo === AI ? "." : "../ai";
  const install = baseline.entire.install;
  return [
    "#!/bin/sh",
    `# ${GENERATED}`,
    "#",
    "# Sets this clone up to be worked in: Entire, the repositories it builds against,",
    "# the git hooks, the agents, Brain and the toolchain. It asks before each change,",
    "# does only what is missing, and is what to run again to update.",
    "#",
    "#   sh .agents/setup            ask before each step",
    "#   sh .agents/setup --yes      do every step",
    "#   sh .agents/setup --check    report what is missing, change nothing (exit 1 if anything is)",
    "set -eu",
    ...toTopLevel(`Not in a git work tree. Clone the repository first: ${cloneCommand(path.basename(repo))}`),
    "",
    "yes=no",
    "check=no",
    'for arg in "$@"; do',
    '  case "$arg" in --yes) yes=yes ;; --check) check=yes ;; esac',
    "done",
    "",
    "# ask <question>: yes under --yes, no under --check or without a terminal.",
    "ask() {",
    '  [ "$check" = no ] || return 1',
    '  [ "$yes" = no ] || return 0',
    "  [ -t 0 ] || return 1",
    "  printf '%s [Y/n] ' \"$1\" >&2",
    "  read -r answer",
    '  case "$answer" in "" | y | Y | yes) return 0 ;; esac',
    "  return 1",
    "}",
    "",
    "# missing <what> <how>: stops, naming the command that fixes it.",
    "missing() {",
    "  printf '✗ %s\\n  %s\\n' \"$1\" \"$2\" >&2",
    "  exit 1",
    "}",
    "",
    "# --check hands straight over: setup.mjs reports the CLI and the login with the rest.",
    'if [ "$check" = no ]; then',
    "  if ! command -v entire >/dev/null 2>&1; then",
    `    if command -v brew >/dev/null 2>&1 && ask "The Entire CLI hosts every Mountaya repository and is not installed. Install it with Homebrew?"; then`,
    `      ${install.brew}`,
    "    else",
    `      missing "The Entire CLI is not installed: it hosts every Mountaya repository." ${sq(`${install.brew}   (Linux: ${install.script})`)}`,
    "    fi",
    "  fi",
    "",
    "  if entire auth status 2>/dev/null | grep -q 'Not logged in'; then",
    '    if ask "Log in to Entire now?"; then',
    "      entire login",
    "    else",
    '      missing "Not logged in to Entire, so nothing can be cloned or pushed." "entire login"',
    "    fi",
    "  fi",
    "fi",
    "",
    ...(repo === AI
      ? []
      : [
          "if [ ! -f ../ai/scripts/setup.mjs ]; then",
          '  if ask "Clone mountaya/ai, the shared conventions and this setup, beside this repository as ../ai?"; then',
          `    ${cloneCommand("ai")} ../ai`,
          "  else",
          `    missing "../ai is not checked out." ${sq(`${cloneCommand("ai")} ../ai`)}`,
          "  fi",
          "fi",
          "",
        ]),
    "# mise installs every tool a repository pins, and the rest of the setup runs on the",
    "# Node ai's mise.toml pins, so nothing else has to be installed first.",
    "if ! command -v mise >/dev/null 2>&1; then",
    '  if ask "mise installs every tool this repository pins and is not installed. Install it?"; then',
    '    if command -v brew >/dev/null 2>&1; then brew install mise; else curl -fsSL https://mise.run | sh && PATH="$HOME/.local/bin:$PATH"; fi',
    "  else",
    `    missing "mise is not installed: it installs every tool this repository pins." ${sq("brew install mise   (or: curl -fsSL https://mise.run | sh)")}`,
    "  fi",
    "fi",
    `ai_dir=$(cd ${ai} && pwd)`,
    'exec mise --cd "$ai_dir" exec -- node "$ai_dir/scripts/setup.mjs" "$PWD" "$@"',
    "",
  ].join("\n");
}

// The manifest keys setup.mjs reads, checked where every manifest is read.
function checkSetupKeys(repo, manifest) {
  const list = (key, test, what) => {
    const value = manifest[key];
    if (value !== undefined && !(Array.isArray(value) && value.every(test))) throw new Error(`manifest ${key} must be a list of ${what}`);
  };
  const word = (name) => typeof name === "string" && /^[\w.-]+$/.test(name);
  list("siblings", word, "repository names");
  list("setup", (command) => typeof command === "string", "shell commands");
  // A step `sh .agents/setup` adds for this repository: `check` prints something once it is done.
  list(
    "setupChecks",
    (step) => ["title", "check", "missing", "fix"].every((key) => typeof step?.[key] === "string"),
    "steps with a title, a check, what is missing and a fix",
  );
  // What only this repository's manifest can say: the CLIs its scripts run beyond the common
  // ones, and, in a private repository, what a public one may not name.
  list("clis", word, "command names");
  list("privateTerms", (term) => typeof term === "string", "regular expressions");
  // CI (.depot/workflows/ci.yml): the runner, what a fresh sandbox runs after `setup` and
  // before the gate, and the Depot secrets the gate reads, by the variable name it reads.
  if (manifest.runner !== undefined && !(typeof manifest.runner === "string" && /^(none|depot-ubuntu-[\w.-]+)$/.test(manifest.runner))) {
    throw new Error('manifest runner must be a Depot CI label (depot-ubuntu-24.04, depot-ubuntu-24.04-8 and so on), or "none" where no Depot runner can build the repository');
  }
  list("ciSetup", (command) => typeof command === "string", "shell commands");
  list("ciSecrets", (name) => typeof name === "string" && /^[A-Z][A-Z0-9_]*$/.test(name), "environment variable names");
  // The gate split into jobs Depot CI runs in parallel, each a check on the commit: what each
  // runs in place of `mise run ci`, and, where it differs, its own setup and runner.
  if (manifest.ciJobs !== undefined) {
    if (!Array.isArray(manifest.ciJobs) || manifest.ciJobs.length === 0) {
      throw new Error("manifest ciJobs must be a non-empty list of jobs, each with a name and the command it runs");
    }
    if (manifest.runner === "none") throw new Error('manifest ciJobs splits the CI gate into jobs, and runner "none" renders no CI: drop ciJobs, or name a Depot runner');
    if (!gateTasks(repo).ci) throw new Error("manifest ciJobs splits the CI gate into jobs, and mise.toml has no `ci` task, so no CI is rendered: add the task, or drop ciJobs");
    const names = new Set();
    manifest.ciJobs.forEach((job, index) => {
      const at = `manifest ciJobs[${index}]`;
      if (!job || typeof job !== "object" || Array.isArray(job)) throw new Error(`${at} must be a job: an object with a name and the command it runs`);
      const unknown = Object.keys(job).find((key) => !["name", "run", "setup", "runner"].includes(key));
      if (unknown !== undefined) throw new Error(`${at} has an unknown key "${unknown}": a job takes name, run, setup and runner`);
      if (!(typeof job.name === "string" && /^[a-z][a-z0-9-]*$/.test(job.name))) {
        throw new Error(`${at} name must be a job id: a lowercase letter, then lowercase letters, digits and hyphens`);
      }
      if (names.has(job.name)) throw new Error(`manifest ciJobs names the job "${job.name}" twice: each job has a name of its own`);
      names.add(job.name);
      if (!(typeof job.run === "string" && job.run.trim() !== "")) throw new Error(`${at} run must be a shell command: what the job runs in place of \`mise run ci\``);
      if (job.setup !== undefined && !(Array.isArray(job.setup) && job.setup.every((command) => typeof command === "string"))) {
        throw new Error(`${at} setup must be a list of shell commands`);
      }
      if (job.runner === "none") throw new Error(`${at} runner cannot be "none": every job runs on Depot CI, so drop the job instead`);
      if (job.runner !== undefined && !(typeof job.runner === "string" && /^depot-ubuntu-[\w.-]+$/.test(job.runner))) {
        throw new Error(`${at} runner must be a Depot CI label (depot-ubuntu-24.04, depot-ubuntu-24.04-8 and so on)`);
      }
    });
  }
  // What a push of main ships without waiting for a person, which pre-push warns about.
  list(
    "pushWarnings",
    (warning) =>
      Array.isArray(warning?.paths) &&
      warning.paths.length > 0 &&
      warning.paths.every((entry) => typeof entry === "string" && entry !== "") &&
      ["added", "any"].includes(warning.change) &&
      ["title", "message"].every((key) => typeof warning[key] === "string" && warning[key] !== ""),
    'warnings with paths, a change ("added" or "any"), a title and a message',
  );
  // What the install needs that only a person holds, and the gitignored file it lives in.
  list("installEnv", (name) => typeof name === "string" && /^[A-Z][A-Z0-9_]*$/.test(name), "environment variable names");
  if ((manifest.installEnv !== undefined) !== (typeof manifest.installEnvFile === "string")) {
    throw new Error("manifest installEnv and installEnvFile go together: the names, and the gitignored file that holds their values");
  }
  // The release tags .depot/workflows/mirror.yml pushes to the GitHub mirror, in a repository the
  // baseline's `forge.mirrors` names, and in no other: nothing else has a mirror to push to.
  const repoName = path.basename(repo);
  if (manifest.mirror === undefined) {
    if (mirrored(repo)) {
      throw new Error(`manifest mirror is missing, and ${repoName} is mirrored to GitHub (ai/workspace/baseline.json \`forge.mirrors\`): name the release tags its mirror receives, as in "mirror": { "tags": ["v*"] }`);
    }
  } else {
    if (!mirrored(repo)) throw new Error(`manifest mirror is set, and ${repoName} is not mirrored to GitHub: drop it, or add ${repoName} to \`forge.mirrors\` in ai/workspace/baseline.json`);
    const { mirror } = manifest;
    if (!mirror || typeof mirror !== "object" || Array.isArray(mirror)) throw new Error('manifest mirror must be an object naming the release tags its mirror receives, as in { "tags": ["v*"] }');
    const unknown = Object.keys(mirror).find((key) => key !== "tags");
    if (unknown !== undefined) throw new Error(`manifest mirror has an unknown key "${unknown}": it takes tags alone`);
    if (!(Array.isArray(mirror.tags) && mirror.tags.length > 0 && mirror.tags.every(tagPattern))) {
      throw new Error("manifest mirror.tags must be a non-empty list of release tag patterns, each a git refspec glob with one `*`, which matches `/` too, such as v* or @mountaya/*");
    }
  }
  // The scripts layout (workspace/STANDARD.md): the directories it covers beside scripts/, the folders
  // this repository adds to its vocabulary, and the files rendered from ai's workspace/shared/.
  const inside = (value) => typeof value === "string" && value !== "" && !path.isAbsolute(value) && !value.split("/").some((part) => ["", ".", ".."].includes(part));
  list("scriptDirs", inside, "directories inside the repository, each named from its root without a trailing slash");
  list("scriptFolders", (name) => typeof name === "string" && /^[a-z][a-z0-9-]*$/.test(name), "folder names in lowercase");
  // scripts/lib/upkeep.sh: the disk check, the clean and the prune a repository's upkeep scripts share.
  if (manifest.upkeep !== undefined && typeof manifest.upkeep !== "boolean") throw new Error("manifest upkeep must be true or false: whether scripts/lib/upkeep.sh is rendered");
  if (manifest.shared !== undefined) {
    if (!Array.isArray(manifest.shared)) throw new Error('manifest shared must be a list of files, each { "from": "<path under ai/workspace/shared>", "to": "<path in the repository>" }');
    const targets = new Set();
    manifest.shared.forEach((entry, index) => {
      const at = `manifest shared[${index}]`;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${at} must be a file: an object with from and to`);
      const unknown = Object.keys(entry).find((key) => !["from", "to"].includes(key));
      if (unknown !== undefined) throw new Error(`${at} has an unknown key "${unknown}": a shared file takes from and to`);
      if (!(inside(entry.from) && /\.(sh|py|[cm]?js|[cm]?ts)$/.test(entry.from))) {
        throw new Error(`${at} from must be the path of a script under ai/workspace/shared, as in "lint/plugin.mjs"`);
      }
      if (!fs.statSync(path.join(SHARED, entry.from), { throwIfNoEntry: false })?.isFile()) throw new Error(`manifest shared names ${entry.from}, which ai/workspace/shared does not hold`);
      if (!inside(entry.to)) throw new Error(`${at} to must be a path inside the repository, named from its root`);
      if (targets.has(entry.to)) throw new Error(`manifest shared renders ${entry.to} twice`);
      targets.add(entry.to);
    });
  }
  for (const key of ["devSiblings", "deployEnv", "deployEnvFile", "deployEnvForbiddenPrefixes", "deployTools"]) {
    if (manifest[key] !== undefined) throw new Error(`manifest ${key} is gone: CI builds from the commits siblings.lock pins, and holds what a deploy needs as Depot secrets and variables`);
  }
}

function setupFile(repo) {
  emit(repo, ".agents/setup", setupStub(repo));
}

// --- Toolchain -----------------------------------------------------------------------------

// What says a repository builds with a toolchain. Each of them is pinned in mise.toml.
const TOOLCHAIN_MARKERS = ["package.json", "go.mod", "Package.swift", "settings.gradle.kts", "build.gradle.kts", "pubspec.yaml"];

const goVersion = (text) => /^go (\d+\.\d+(?:\.\d+)?)\s*$/m.exec(text)?.[1] ?? null;
const versionParts = (version) => version.split(".").map(Number);
const compareVersions = (a, b) => {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let index = 0; index < 3; index += 1) {
    if ((x[index] ?? 0) !== (y[index] ?? 0)) return (x[index] ?? 0) - (y[index] ?? 0);
  }
  return 0;
};

function checkToolchain(repo, manifest) {
  // Deleted files still in the index are not there any more.
  const files = trackedFiles(repo).map((file) => path.normalize(file)).filter((file) => exists(path.join(repo, file)));
  const markers = files.filter((file) => TOOLCHAIN_MARKERS.includes(path.basename(file)) && !/(^|\/)(node_modules|testdata|vendor|examples?|tests?)\//.test(file));
  const miseFile = path.join(repo, "mise.toml");
  if (!exists(miseFile)) {
    if (markers.length > 0) problem(repo, `mise.toml is missing, and ${markers[0]} says this repository builds with a toolchain: pin every tool its commands run there`);
    return;
  }
  const mise = fs.readFileSync(miseFile, "utf8");
  // One mise, one Node and one npm across every repository, so a sibling built
  // from another repository's gate runs on the toolchain it was proven on.
  const pins = baseline.toolchain;
  const minVersion = /^min_version\s*=\s*"([^"]+)"/m.exec(mise)?.[1];
  if (minVersion !== pins.mise) problem(repo, `mise.toml sets min_version ${minVersion ? `"${minVersion}"` : "nowhere"}: every repository sets "${pins.mise}" (ai/workspace/baseline.json \`toolchain\`)`);
  for (const tool of ["node", "npm", "depot", "oras", "jq"]) {
    const pinned = new RegExp(`^${tool}\\s*=\\s*"([^"]+)"`, "m").exec(mise)?.[1];
    if (pinned && pinned !== pins[tool]) problem(repo, `mise.toml pins ${tool} ${pinned}: every repository pins ${pins[tool]} (ai/workspace/baseline.json \`toolchain\`)`);
  }
  // Node comes with npm, and a repository whose gate runs Node pins both, so its lockfile has one author.
  if (/^node\s*=/m.test(mise) && !/^npm\s*=/m.test(mise)) problem(repo, `mise.toml pins node and no npm: pin npm = "${pins.npm}" beside it (ai/workspace/baseline.json \`toolchain\`)`);
  // A repository with a CI workflow pins the CLI that reads its runs and runs its gate on local changes.
  if (exists(path.join(repo, ".depot/workflows/ci.yml")) && !/^depot\s*=/m.test(mise)) {
    problem(repo, `mise.toml pins no depot, and .depot/workflows/ci.yml runs this repository's gate: pin depot = "${pins.depot}"`);
  }
  // depot answers in JSON, and the release and siblings scripts read it with jq: a run's status is
  // the status of the workflow it names, nested where no line-based parser reads it safely.
  if (exists(path.join(repo, ".depot/workflows/ci.yml")) && !/^jq\s*=/m.test(mise)) {
    problem(repo, `mise.toml pins no jq, and the scripts reading this repository's CI runs read depot's answers with it: pin jq = "${pins.jq}"`);
  }
  // A repository whose CI publishes or fetches sibling bundles pins the client that moves them.
  const movesBundles = publishesBundles(repo) || siblingsOnEntire(manifest).length > 0;
  if (exists(path.join(repo, ".depot/workflows/ci.yml")) && movesBundles && !/^oras\s*=/m.test(mise)) {
    problem(repo, `mise.toml pins no oras, and this repository's CI publishes or fetches sibling bundles with it: pin oras = "${pins.oras}"`);
  }
  if (markers.length > 0 && !isStandalone(repo) && !gateTasks(repo).ci) {
    problem(repo, `mise.toml has no \`ci\` task, and ${markers[0]} says this repository builds: the gate is \`mise run ci\` in every repository`);
  }
  for (const file of files.filter((name) => path.basename(name) === ".nvmrc")) {
    problem(repo, `${file} pins Node beside mise.toml: the pin belongs in mise.toml alone`);
  }
  // The Go mise.toml pins has to build every module: the newest `go` line among them,
  // on the same release line.
  const modules = markers.filter((file) => path.basename(file) === "go.mod");
  const needed = modules
    .map((file) => goVersion(fs.readFileSync(path.join(repo, file), "utf8")))
    .filter(Boolean)
    .sort(compareVersions)
    .at(-1);
  if (!needed) return;
  const pinnedGo = /^go\s*=\s*"([^"]+)"/m.exec(mise)?.[1];
  if (!pinnedGo) {
    problem(repo, `mise.toml pins no Go, and go.mod needs go ${needed}`);
  } else if (versionParts(pinnedGo).slice(0, 2).join(".") !== versionParts(needed).slice(0, 2).join(".") || compareVersions(pinnedGo, needed) < 0) {
    problem(repo, `mise.toml pins go ${pinnedGo}, and go.mod needs go ${needed}: pin a ${versionParts(needed).slice(0, 2).join(".")} release no older than it`);
  }
}

// --- Forge ---------------------------------------------------------------------------------

// A repository that moved to Entire answers nothing on GitHub, so a link or a
// clone line naming its GitHub address is dead. Only addresses are matched: a Go
// import path names a module, not a place to fetch it from. An address under the
// organisation's former name is flagged wherever it points, with the one that replaced it.
const FORGE_SKIP = new Set([".git", "node_modules", ".entire", ".codegraph", "worktrees", "dist", "build", "coverage"]);

function trackedFiles(repo) {
  if (isGitRepository(repo)) {
    // Untracked files too, unless ignored: a new file is caught before it is committed.
    return execFileSync("git", ["-C", repo, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
      .split("\0")
      .filter(Boolean);
  }
  const walk = (dir) =>
    fs.readdirSync(path.join(repo, dir), { withFileTypes: true }).flatMap((entry) => {
      if (FORGE_SKIP.has(entry.name)) return [];
      const relative = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(relative) : entry.isFile() ? [relative] : [];
    });
  return walk(".");
}

// A decision record says what was true when it was made, so a superseded one keeps
// the GitHub addresses it named. A link to Entire is refused there too: no reader can open it.
const DECISION_RECORD = /(^|\/)adrs?\//;

function checkForge(repo) {
  for (const relative of trackedFiles(repo)) {
    const file = path.join(repo, relative);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) continue;
    const content = fs.readFileSync(file);
    if (content.subarray(0, 8000).includes(0)) continue;
    const decision = DECISION_RECORD.test(relative);
    content
      .toString("utf8")
      .split("\n")
      .forEach((line, index) => {
        // Entire's repositories are private, so a link to one of its pages opens for its members
        // alone, whoever reads the file: a decision record is no exception.
        if (ENTIRE_LINK.test(line)) {
          problem(
            repo,
            `${path.normalize(relative)}:${index + 1} links a page on Entire, which only the repository's members can open: name a public repository by its address on GitHub (${readerAddress("ai")}, for one), and a private one by its clone command (\`${cloneCommand("platform")}\`) or its key (${repoKey("platform")})`,
          );
        }
        if (decision) return;
        for (const [match, organisation, raw] of line.matchAll(githubAddresses())) {
          const name = raw.replace(/\.git$/, "").replace(/\.$/, "");
          // Without the full stop of a sentence that ends on it.
          const address = match.replace(/\.$/, "");
          const at = `${path.normalize(relative)}:${index + 1}`;
          // A mirror is installed from GitHub by its web address; mirror.yml pushes to it, or a person
          // running .agents/mirror where it cannot.
          if (baseline.forge.github.includes(name) || (baseline.forge.mirrors.includes(name) && address.startsWith("https://"))) {
            if (organisation === GITHUB_FORMER_ORG) {
              problem(repo, `${at} names ${address}, under the GitHub organisation's former name, which GitHub redirects only until another account takes it: name ${address.replace(`${GITHUB_FORMER_ORG}/`, `${GITHUB_ORG}/`)}`);
            }
            continue;
          }
          problem(repo, `${at} names ${address}: the repository lives on Entire, as ${repoKey(name)} (clone it with \`${cloneCommand(name)}\`)`);
        }
      });
  }
}

// --- Scripts, requirements and what stays private --------------------------------------------

// The CLIs a script must check before it runs them. What ships with every system (git, sed,
// awk and the like) is left out, and so is a tool one repository alone runs: that comes from
// its manifest's `clis`, so this list never names what a private repository is built on.
const KNOWN_CLIS = [
  "aws", "curl", "docker", "entire", "go", "gofmt", "golangci-lint", "gradle", "java", "jq", "lsof", "make", "mise", "nc", "node", "npm", "npx",
  "openssl", "python3", "shellcheck", "ssh", "swift", "xcodebuild", "xcrun",
];
// A helper that checks a tool without naming it where it is called.
const CHECK_ALIASES = { require_docker: ["docker"], require_containers: ["docker"] };

// What the checks skip: agent hooks (one that exits non-zero blocks every tool call), what runs on
// a server rather than on a person's machine, generated hooks, sourced libraries (their callers
// check), and a report that never fails by design.
const SCRIPT_SKIP = /(^|\/)(lib|hooks|\.githooks|\.agents|internal\/scripts|node_modules|\.build|build|dist|vendor|examples?|tests?|testdata|worktrees)\//;
const NEVER_FAILS = /(^|\/)doctor\.sh$/;

const shellScripts = (repo) =>
  trackedFiles(repo)
    .map((file) => path.normalize(file))
    .filter((file) => file.endsWith(".sh") && !SCRIPT_SKIP.test(file) && !NEVER_FAILS.test(file) && exists(path.join(repo, file)));

// The CLIs a script runs, read from where a command can stand on a line. Quoted text is dropped,
// but for what a double-quoted `$(...)` runs, so a message naming a tool does not count as using it.
function commandsOf(text, clis) {
  const pattern = new RegExp(
    `(?:^|[|;&(]|\\$\\(|\\b(?:then|do|else|if|while|until|exec|run|time|xargs)\\s|!\\s)\\s*(?:[A-Za-z_][A-Za-z0-9_]*=\\S*\\s+)*(${clis.map((cli) => cli.replaceAll("-", "\\-")).join("|")})(?=[\\s;|&)]|$)`,
    "g",
  );
  const found = new Set();
  for (const raw of text.split("\n")) {
    if (/^\s*#/.test(raw)) continue;
    const line = raw
      .replace(/'[^']*'/g, "''")
      .replace(/"((?:[^"\\]|\\.)*)"/g, (_, inner) => [...inner.matchAll(/\$\(([^)]*)\)/g)].map((match) => `$(${match[1]})`).join(";") || '""')
      .replace(/\s#.*$/, "");
    for (const match of line.matchAll(pattern)) found.add(match[1]);
  }
  return found;
}

// The CLIs a script checks: named in a check, or implied by a helper that checks one.
function checksOf(text) {
  const found = new Set();
  for (const match of text.matchAll(/\b(?:require_cmd|require_pinned|has_cmd)\s+"?([\w.-]+)/g)) found.add(match[1]);
  for (const match of text.matchAll(/command -v\s+"?([\w.-]+)/g)) found.add(match[1]);
  // for tool in a b c; do command -v "$tool" ...
  for (const match of text.matchAll(/for (\w+) in ([^;\n]+);\s*do\s*\n?\s*command -v "\$\1"/g)) {
    for (const tool of match[2].trim().split(/\s+/)) found.add(tool);
  }
  // tools=(a b c), when a loop checks "${tools[@]}".
  if (/for \w+ in "\$\{tools\[@\]\}"; do\s*\n?\s*command -v/.test(text)) {
    for (const match of text.matchAll(/\btools=\(([^)]*)\)/g)) for (const tool of match[1].trim().split(/\s+/)) found.add(tool);
  }
  for (const [helper, tools] of Object.entries(CHECK_ALIASES)) {
    if (new RegExp(`\\b${helper}\\b`).test(text)) for (const tool of tools) found.add(tool);
  }
  return found;
}

// The section of a Markdown file under one `## ` heading.
function section(text, heading) {
  const start = text.search(new RegExp(`^## ${heading}\\s*$`, "m"));
  if (start < 0) return null;
  const rest = text.slice(start + heading.length + 3);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

function checkScripts(repo, manifest, { standalone: isStandaloneRepo = false } = {}) {
  const clis = [...KNOWN_CLIS, ...(manifest.clis ?? [])];
  const checked = new Set();
  for (const relative of shellScripts(repo)) {
    const text = fs.readFileSync(path.join(repo, relative), "utf8");
    const checks = checksOf(text);
    for (const tool of checks) checked.add(tool);
    const missing = [...commandsOf(text, clis)].filter((cli) => !checks.has(cli));
    if (missing.length > 0) problem(repo, `${relative} runs ${missing.join(", ")} without checking first: name each in require_pinned, require_cmd or command -v, before it has any effect`);
    if (isStandaloneRepo || !relative.startsWith(`scripts${path.sep}`)) continue;
    if (!/^set -[a-z]*e/m.test(text) && !/^# No set -e:/m.test(text)) problem(repo, `${relative} has no \`set -euo pipefail\`: add it, or say why with a "# No set -e:" comment and exit non-zero on failure yourself`);
    if (!/--help|answer_help/.test(text)) problem(repo, `${relative} does not answer --help`);
  }
  if (isStandaloneRepo || !exists(path.join(repo, "mise.toml"))) return;
  const readme = path.join(repo, "README.md");
  if (!exists(readme)) {
    problem(repo, "README.md is missing: every repository has one, with Requirements, Setup and Commands");
    return;
  }
  const text = fs.readFileSync(readme, "utf8");
  for (const heading of ["Requirements", "Setup", "Commands"]) {
    if (section(text, heading) === null) problem(repo, `README.md has no "## ${heading}" section`);
  }
  const requirements = section(text, "Requirements") ?? "";
  // What ships with every system (awk, script and the like) needs no line of its own.
  for (const tool of [...checked].filter((name) => clis.includes(name))) {
    if (!new RegExp(`\\b${tool.replaceAll("-", "\\-")}\\b`, "i").test(requirements)) problem(repo, `README.md's Requirements does not name ${tool}, which a script checks for`);
  }
}

// Every repository with a gate answers to `mise run lint`, the first half of `ci:quick`.
function checkTasks(repo) {
  if (gateTasks(repo).ci && !miseTasks(repo).has("lint")) problem(repo, "mise.toml has no `lint` task: the shared names are lint, test, build and format, wherever they apply");
  // A public repository releases from the hub's \`mise run release\`, which runs the same tasks in each.
  if (mirrored(repo)) {
    for (const task of baseline.release.tasks.filter((name) => !miseTasks(repo).has(name))) {
      problem(repo, `mise.toml has no \`${task}\` task, and every public repository releases through \`version\` and \`release\` (ai/workspace/baseline.json \`release\`)`);
    }
  }
}

// What every private repository's manifest says a public one may not name. Read from the private
// manifests beside this checkout, so this repository never holds the list, and skipped where
// none is checked out, as for an outside contributor.
function privateTerms() {
  const parent = path.dirname(AI);
  const terms = baseline.private.flatMap((name) => {
    const file = path.join(parent, name, ".agents/manifest.json");
    return exists(file) ? (readJson(file).privateTerms ?? []) : [];
  });
  return terms.map((term) => new RegExp(term, "i"));
}

function checkPublic(repo) {
  if (!baseline.public.includes(path.basename(repo))) return;
  const terms = privateTerms();
  if (terms.length === 0) return;
  for (const relative of trackedFiles(repo)) {
    const file = path.join(repo, relative);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) continue;
    const content = fs.readFileSync(file);
    if (content.subarray(0, 8000).includes(0)) continue;
    content
      .toString("utf8")
      .split("\n")
      .forEach((line, index) => {
        const term = terms.find((pattern) => pattern.test(line));
        if (term) problem(repo, `${path.normalize(relative)}:${index + 1} names private infrastructure (${term.source}): a public repository may not, so move it to a private one`);
      });
  }
}

// Whether a directory holds a shell script, at any depth.
function holdsShell(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .some((entry) => (entry.isDirectory() ? !entry.name.startsWith(".") && entry.name !== "node_modules" && holdsShell(path.join(dir, entry.name)) : entry.name.endsWith(".sh")));
}

// One copy of the shared helpers in every repository with shell scripts under scripts/, at its top or
// in a folder of it. scripts/lib/ holds the helpers themselves, so a file there does not count.
function commonScripts(repo, manifest) {
  const dir = path.join(repo, "scripts");
  const has =
    exists(dir) &&
    fs
      .readdirSync(dir, { withFileTypes: true })
      .some((entry) => (entry.isDirectory() ? entry.name !== "lib" && !entry.name.startsWith(".") && entry.name !== "node_modules" && holdsShell(path.join(dir, entry.name)) : entry.name.endsWith(".sh")));
  if (has) emit(repo, "scripts/lib/common.sh", commonShell());
  // What the release scripts of a public repository share, beside the helpers every script does.
  const release = "scripts/lib/release.sh";
  if (has && mirrored(repo)) emit(repo, release, releaseShell(repo).join("\n"));
  else if (exists(path.join(repo, release)) && isGenerated(fs.readFileSync(path.join(repo, release), "utf8"))) remove(repo, release);
  // What the upkeep scripts of a repository that opts in share (the manifest's `upkeep`).
  const upkeep = "scripts/lib/upkeep.sh";
  if (has && manifest.upkeep === true) emit(repo, upkeep, upkeepShell());
  else if (exists(path.join(repo, upkeep)) && isGenerated(fs.readFileSync(path.join(repo, upkeep), "utf8"))) remove(repo, upkeep);
}

// --- Scripts: one layout, one catalog, and the files every repository shares ------------------------

// The layout (workspace/STANDARD.md, baseline `scripts`) covers a repository's scripts/ and each
// directory its manifest's `scriptDirs` names. In each one a script says what it is for on its first
// comment line, a test sits beside the script it tests as `<subject>.test.<ext>`, and a directory of
// more than `folderSized` scripts puts every one of them in a folder of the vocabulary. The catalog,
// README.md, is rendered from those lines and from the mise tasks that run each script.

// A script, where the layout looks: a declaration file (`.d.ts`, `.d.mts`) is not one.
const SCRIPT_FILE = /\.(sh|mjs|cjs|js|py|ts)$/;
const isScriptFile = (file) => SCRIPT_FILE.test(file) && !/\.d\.[cm]?ts$/.test(file);
const isTestFile = (file) => /\.test\.\w+$/.test(path.posix.basename(file));
// "Generated by mountaya/ai (scripts/apply.mjs)": the head of every marker this generator writes.
const GENERATED_BY = GENERATED.slice(0, GENERATED.indexOf(")") + 1);
// The catalog's first line, which tells a rendered catalog from a README written by hand. A
// standalone repository's names no generator.
const CATALOG_SOURCES = "from each script's first comment line and mise.toml's tasks. Edit those instead.";
const catalogMark = (repo) => (isStandalone(repo) ? `<!-- Generated ${CATALOG_SOURCES} -->` : `<!-- ${GENERATED_BY} ${CATALOG_SOURCES} -->`);
const isCatalog = (text) => /^<!-- Generated (?:by \S+ \(scripts\/apply\.mjs\) )?from each script's first comment line/.test(text);

// What a file may open with before its purpose line: a linter's or a type checker's directive, the
// mode line, the strict pragma, the line a usage block opens with (lib/common.sh's answer_help), and
// a generator's marker.
const LEADING_DIRECTIVE = /^(?:#\s*(?:shellcheck\b|-\*-|USAGE-START)|\/\/\s*(?:@ts-|eslint|oxlint|prettier-)|\/\*\s*(?:eslint|oxlint|global)\b|["']use strict["'];?$)/;
const GENERATED_COMMENT = /^(?:#|\/\/)\s*Generated\b/;

// The first sentence of a paragraph: up to the first full stop, question or exclamation mark that ends
// a word outside backquotes and is no abbreviation, or the whole paragraph where none does.
function firstSentence(paragraph) {
  let quoted = false;
  for (let index = 0; index < paragraph.length; index++) {
    const char = paragraph[index];
    if (char === "`") quoted = !quoted;
    else if (!quoted && ".!?".includes(char) && (index + 1 === paragraph.length || /\s/.test(paragraph[index + 1]))) {
      if (char === "." && /\b(?:e\.g|i\.e|etc|vs)$/.test(paragraph.slice(0, index))) continue;
      return paragraph.slice(0, index + 1);
    }
  }
  return paragraph;
}

// A script's purpose line: the first sentence of its first comment, where only the shebang, blank
// lines, directives, a generator's marker, `set` and the imports come before it. That comment is a
// `#` or `//` run of lines, a `/* … */` block or a Python docstring. Null where code comes first.
function purposeLine(text) {
  const lines = text.split("\n");
  let index = lines[0]?.startsWith("#!") ? 1 : 0;
  while (index < lines.length) {
    const line = lines[index].trim();
    if (line === "" || LEADING_DIRECTIVE.test(line) || GENERATED_COMMENT.test(line) || /^set\s+[-+]/.test(line)) {
      index++;
    } else if (/^import\b/.test(line) && !/^import\s*\(/.test(line)) {
      // An ES import, on its line or spread over several until its `from`.
      while (index < lines.length && !/(?:^import\s+["'][^"']+["']|\bfrom\s+["'][^"']+["']);?\s*$/.test(lines[index].trim())) index++;
      index++;
    } else if (/^from\s+\S+\s+import\b/.test(line) || /^import\s+[\w.]+(?:\s+as\s+\w+)?$/.test(line)) {
      // A Python import, a parenthesised one until it closes.
      if (line.endsWith("(")) while (index < lines.length && !lines[index].includes(")")) index++;
      index++;
    } else {
      break;
    }
  }
  if (index >= lines.length) return null;
  const head = lines[index].trim();
  let body = [];
  if (/^(?:#|\/\/)/.test(head)) {
    const mark = head.startsWith("#") ? "#" : "//";
    for (; index < lines.length && lines[index].trim().startsWith(mark); index++) body.push(lines[index].trim().slice(mark.length).trim());
  } else if (head.startsWith("/*")) {
    for (; index < lines.length; index++) {
      const raw = lines[index].trim();
      body.push(raw.replace(/^\/\*\*?/, "").replace(/\*\/$/, "").replace(/^\*(?!\/)/, "").trim());
      if (raw.endsWith("*/")) break;
    }
  } else if (/^[rRuU]?("""|''')/.test(head)) {
    const quote = /("""|''')/.exec(head)[1];
    const first = head.slice(head.indexOf(quote) + 3);
    if (first.includes(quote)) {
      body = [first.slice(0, first.indexOf(quote))];
    } else {
      body.push(first);
      for (index++; index < lines.length; index++) {
        const raw = lines[index];
        if (raw.includes(quote)) {
          body.push(raw.slice(0, raw.indexOf(quote)).trim());
          break;
        }
        body.push(raw.trim());
      }
    }
  } else {
    return null;
  }
  while (body.length > 0 && body[0] === "") body.shift();
  const end = body.indexOf("");
  const paragraph = (end < 0 ? body : body.slice(0, end)).join(" ").replace(/\s+/g, " ").trim();
  return paragraph === "" ? null : firstSentence(paragraph);
}

// A purpose as the catalog shows it, kept to 160 characters: a longer one is cut at its first colon
// (the headline before the details) where that comes in time, else at a word.
function shortPurpose(purpose) {
  if (purpose.length <= 160) return purpose;
  let quoted = false;
  for (let index = 0; index < 160; index++) {
    if (purpose[index] === "`") quoted = !quoted;
    else if (!quoted && index >= 20 && purpose[index] === ":" && purpose[index + 1] === " ") return `${purpose.slice(0, index)}.`;
  }
  let head = purpose.slice(0, purpose.lastIndexOf(" ", 157));
  if ((head.match(/`/g) ?? []).length % 2 === 1) head = head.slice(0, head.lastIndexOf("`")).trimEnd();
  return `${head.replace(/[,;:]$/, "")}…`;
}

// The tasks of a repository's mise.toml, each with what it runs (`run`, `file`) and where (`dir`),
// leaving out its description and comments: a task names a script there when it runs it.
function taskRuns(repo) {
  const file = path.join(repo, "mise.toml");
  if (!exists(file)) return [];
  const tasks = [];
  let task = null;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const header = /^\[tasks\.(?:"([^"]+)"|([\w:-]+))\]\s*$/.exec(line);
    if (header) {
      task = { name: header[1] ?? header[2], dir: null, lines: [] };
      tasks.push(task);
      continue;
    }
    if (/^\[/.test(line)) task = null;
    if (!task || /^\s*#/.test(line) || /^\s*description\s*=/.test(line)) continue;
    const dir = /^\s*dir\s*=\s*["']([^"']*)["']/.exec(line);
    if (dir) task.dir = dir[1].replace(/^\{\{\s*config_root\s*\}\}\/?/, "").replace(/\/+$/, "");
    task.lines.push(line);
  }
  return tasks.map(({ name, dir, lines }) => ({ name, dir, text: lines.join("\n").replace(/\{\{\s*config_root\s*\}\}\//g, "") }));
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Whether a task runs a script, named from the repository's root or from the task's `dir`.
function runsScript(task, relative) {
  const names = [relative, ...(task.dir && relative.startsWith(`${task.dir}/`) ? [relative.slice(task.dir.length + 1)] : [])];
  return names.some((name) => new RegExp(`(?<![\\w./-])(?:\\./)?${escapeRegExp(name)}(?![\\w/.-])`).test(task.text));
}

// The directories the layout covers: scripts/, and those the manifest's `scriptDirs` names.
const isDirectory = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false;
const scriptDirs = (repo, manifest) => uniq(["scripts", ...(manifest.scriptDirs ?? [])]).filter((dir) => isDirectory(path.join(repo, dir)));
const scriptVocabulary = (manifest) => [...Object.keys(baseline.scripts.folders), ...(manifest.scriptFolders ?? [])];

function checkLayout(repo, manifest, dir, inside, scripts, purposes) {
  const vocabulary = scriptVocabulary(manifest);
  const counted = scripts.filter((file) => !file.startsWith("lib/") && !isTestFile(file));
  const folderSized = counted.length > baseline.scripts.folderSized;
  const outside = new Set();
  for (const file of scripts) {
    const parts = file.split("/");
    if (parts.length === 1 && folderSized) {
      problem(repo, `${dir}/${file} sits at the top of ${dir}/, which holds ${counted.length} scripts, lib/ and the tests aside: put it in the folder for what it does (${vocabulary.join(", ")})`);
    }
    if (parts.length > 1 && !vocabulary.includes(parts[0])) outside.add(parts[0]);
    if (parts.at(-1).startsWith("test-") && !isTestFile(file)) {
      problem(repo, `${dir}/${file} is named test-*: a test is <subject>.test.<ext>, beside the script it tests, and a tool that runs tests is run-*`);
    }
    if (purposes.get(file) === null) problem(repo, `${dir}/${file} has no purpose line: its first comment, after the shebang and the imports, says what it is for`);
  }
  for (const folder of [...outside].sort()) {
    problem(repo, `${dir}/${folder}/ is not a folder of the scripts layout: put its scripts in one that is (${vocabulary.join(", ")}), or name it in the manifest's scriptFolders`);
  }
  // A folder the checks on scripts skip (SCRIPT_SKIP) would take its scripts out of them unseen.
  const skipped = new Map();
  for (const file of inside) {
    const parts = file.split("/").slice(0, -1);
    parts.forEach((name, index) => {
      if (name !== "lib" && SCRIPT_SKIP.test(`${name}/`)) skipped.set(parts.slice(0, index + 1).join("/"), name);
    });
  }
  for (const [folder, name] of [...skipped].sort()) problem(repo, `${dir}/${folder}/ is named ${name}, and the checks on scripts skip a folder of that name: rename it`);
}

// How wide a text stands in a monospace font, as Prettier and Oxfmt measure it: a wide East Asian
// character or an emoji takes two columns, a combining mark none.
const WIDE = /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1F64F}\u{1F900}-\u{1F9FF}\u{20000}-\u{3FFFD}]/u;
const displayWidth = (text) => [...text].reduce((width, char) => width + (/[\p{Mn}\p{Me}\u200D\uFE0F]/u.test(char) ? 0 : WIDE.test(char) ? 2 : 1), 0);

// A Markdown table laid out as Prettier and Oxfmt lay one out: each column as wide as its widest
// cell, and at least three, so a repository whose formatter reads the file finds nothing to change.
function markdownTable(header, rows) {
  const widths = header.map((_, column) => Math.max(3, ...[header, ...rows].map((row) => displayWidth(row[column]))));
  const line = (cells) => `| ${cells.map((text, column) => `${text}${" ".repeat(widths[column] - displayWidth(text))}`).join(" | ")} |`;
  return [line(header), line(widths.map((width) => "-".repeat(width))), ...rows.map(line)];
}

function scriptCatalog(repo, manifest, dir, scripts, purposes, tasks) {
  const folders = baseline.scripts.folders;
  // A test is listed with the script it tests: the one of its name, beside it.
  const subjectOf = (test) => {
    const name = path.posix.basename(test).replace(/\.test\.\w+$/, "");
    return scripts.find((file) => !isTestFile(file) && path.posix.dirname(file) === path.posix.dirname(test) && path.posix.basename(file).replace(/\.\w+$/, "") === name) ?? null;
  };
  const tested = new Map();
  const rows = [];
  for (const file of scripts) {
    const subject = isTestFile(file) ? subjectOf(file) : null;
    if (subject) tested.set(subject, [...(tested.get(subject) ?? []), file]);
    else rows.push(file);
  }
  const folderOf = (file) => (file.includes("/") ? file.split("/")[0] : "");
  const order = scriptVocabulary(manifest);
  const rank = (folder) => (folder === "" ? -1 : order.includes(folder) ? order.indexOf(folder) : order.length);
  const groups = uniq(rows.map(folderOf)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const cell = (text) => text.replaceAll("|", "\\|");
  const lines = [
    catalogMark(repo),
    "",
    "# Scripts",
    "",
    `What each script in \`${dir}/\` is for, read from its first comment line, and the mise tasks that run it. A test sits beside the script it tests, named \`<subject>.test.<ext>\`, and is listed with it.`,
  ];
  const named = groups.filter(Boolean);
  if (named.length > 0) {
    const holds = (folder) => folders[folder] ?? (manifest.scriptFolders?.includes(folder) ? "This repository's own, which its manifest's `scriptFolders` adds" : "Not a folder of the layout");
    lines.push("", "## Folders", "", ...markdownTable(["Folder", "What it holds"], named.map((folder) => [`\`${folder}/\``, holds(folder)])));
  }
  for (const group of groups) {
    const table = rows
      .filter((row) => folderOf(row) === group)
      .map((file) => [
        `\`${group ? file.slice(group.length + 1) : file}\``,
        cell(shortPurpose(purposes.get(file) ?? "")),
        (tested.get(file) ?? []).map((test) => `\`${path.posix.basename(test)}\``).join(", "),
        tasks
          .filter((task) => runsScript(task, `${dir}/${file}`))
          .map((task) => `\`${task.name}\``)
          .join(", "),
      ]);
    lines.push("", group ? `## \`${group}/\`` : "## Top level", "", ...markdownTable(["Script", "Purpose", "Tested by", "mise task"], table));
  }
  return `${lines.join("\n")}\n`;
}

// Checks the layout of every directory it covers, and renders each one's catalog.
function scriptsLayout(repo, manifest) {
  for (const dir of (manifest.scriptDirs ?? []).filter((name) => !isDirectory(path.join(repo, name)))) {
    problem(repo, `.agents/manifest.json scriptDirs names ${dir}, which is not a directory here: drop it, or name where its scripts went`);
  }
  const files = trackedFiles(repo).map((file) => file.split(path.sep).join("/"));
  const tasks = taskRuns(repo);
  for (const dir of scriptDirs(repo, manifest)) {
    const inside = files.filter((file) => file.startsWith(`${dir}/`) && exists(path.join(repo, file))).map((file) => file.slice(dir.length + 1));
    const scripts = inside.filter(isScriptFile).sort();
    const purposes = new Map(scripts.map((file) => [file, purposeLine(fs.readFileSync(path.join(repo, dir, file), "utf8"))]));
    checkLayout(repo, manifest, dir, inside, scripts, purposes);
    const readme = `${dir}/README.md`;
    const current = exists(path.join(repo, readme)) ? fs.readFileSync(path.join(repo, readme), "utf8") : null;
    if (current !== null && !isCatalog(current)) {
      problem(repo, `${readme} is written by hand, where apply.mjs renders the catalog of ${dir}/: move what it says into the scripts' purpose lines, then remove it`);
    } else if (scripts.length > 0) {
      emit(repo, readme, scriptCatalog(repo, manifest, dir, scripts, purposes, tasks));
    } else if (current !== null) {
      remove(repo, readme);
    }
  }
}

// The files every repository that names them shares, each rendered from its one source under ai's
// workspace/shared/ (the manifest's `shared`), its first comment line, after any shebang, the marker
// that says where that source is.
const SHARED = path.join(AI, "workspace/shared");
function sharedFiles(repo, manifest) {
  for (const { from, to } of manifest.shared ?? []) {
    const text = fs.readFileSync(path.join(SHARED, from), "utf8");
    const shebang = /^#![^\n]*\n/.exec(text)?.[0] ?? "";
    const marker = `${/\.(sh|py)$/.test(from) ? "#" : "//"} ${GENERATED_BY} from workspace/shared/${from}. Edit it there.`;
    emit(repo, to, `${shebang}${marker}\n${text.slice(shebang.length)}`);
  }
}

// --- Run ---------------------------------------------------------------------------------

function apply(repo) {
  const manifestFile = path.join(repo, ".agents/manifest.json");
  const standaloneRepo = isStandalone(repo);
  if (!standaloneRepo && !exists(manifestFile)) {
    problem(repo, ".agents/manifest.json is missing: every repository needs one");
    return;
  }
  console.log(`${path.basename(repo)}:${standaloneRepo ? " (standalone)" : ""}`);
  const manifest = standaloneRepo ? standalone[path.basename(repo)] : readJson(manifestFile);
  if (standaloneRepo) {
    // The shared MCP configuration is for servers any contributor can run, and in
    // a standalone repository there are none.
    const list = [];
    settings(repo, manifest, list);
    publicSettings(repo, manifest);
    for (const relative of [".mcp.json", ".cursor/mcp.json", ".codex/config.toml"]) remove(repo, relative);
    for (const relative of [".cursor", ".codex"]) removeEmptyDir(repo, relative);
    conventions(repo, manifest);
    links(repo);
    checkRulesAndSkills(repo, manifest);
    agentsFile(repo, manifest, list);
    claudeFile(repo);
    contributingFile(repo, manifest, list);
    agentsDirReadme(repo, manifest);
    gitignore(repo);
    editorconfig(repo);
    gitattributes(repo);
    checkPaths(repo, manifest);
    checkToolchain(repo, manifest);
    checkStandalone(repo);
    checkScripts(repo, manifest, { standalone: true });
    scriptsLayout(repo, manifest);
    checkPublic(repo);
    entire(repo, manifest);
    return;
  }
  const list = servers(manifest);
  settings(repo, manifest, list);
  // A file that would declare no server is removed rather than left empty, or a
  // server dropped from the catalog would keep starting from a stale copy.
  const claude = forClaude(list);
  if (claude.length > 0) emitJson(repo, ".mcp.json", { mcpServers: Object.fromEntries(claude.map((server) => [server.name, claudeServer(server)])) });
  else remove(repo, ".mcp.json");
  // Claude Code leaves an optional server dormant until it is approved. Cursor
  // and Codex start whatever is declared, so they only get the required ones.
  const required = list.filter((server) => !server.optional);
  if (required.length > 0) {
    emitJson(repo, ".cursor/mcp.json", { mcpServers: Object.fromEntries(required.map((server) => [server.name, cursorServer(server)])) });
    emit(repo, ".codex/config.toml", codexToml(required));
  } else {
    remove(repo, ".cursor/mcp.json");
    remove(repo, ".codex/config.toml");
  }
  for (const relative of [".cursor", ".codex"]) removeEmptyDir(repo, relative);
  // Before the hooks and CI are rendered from them, so a manifest that is refused renders neither.
  checkSetupKeys(repo, manifest);
  githooks(repo, manifest);
  setupFile(repo);
  // Before the helpers, which a shared shell script needs beside it too.
  sharedFiles(repo, manifest);
  commonScripts(repo, manifest);
  linkedSkills(repo, manifest);
  conventions(repo, manifest);
  links(repo);
  checkRulesAndSkills(repo, manifest);
  agentsFile(repo, manifest, list);
  claudeFile(repo);
  contributingFile(repo, manifest, list);
  agentsDirReadme(repo, manifest);
  gitignore(repo);
  editorconfig(repo);
  gitattributes(repo);
  checkPaths(repo, manifest);
  checkToolchain(repo, manifest);
  checkForge(repo);
  checkScripts(repo, manifest);
  scriptsLayout(repo, manifest);
  checkTasks(repo);
  checkPublic(repo);
  entire(repo, manifest);
}

function targets() {
  if (ALL) {
    const parent = path.dirname(AI);
    const siblings = fs
      .readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => path.join(parent, entry.name));
    for (const sibling of siblings) {
      if (!exists(path.join(sibling, ".agents/manifest.json")) && !isStandalone(sibling) && exists(path.join(sibling, ".git"))) {
        problem(sibling, ".agents/manifest.json is missing: every repository follows the standard, see ai/workspace/STANDARD.md");
      }
    }
    return siblings.filter((sibling) => exists(path.join(sibling, ".agents/manifest.json")) || isStandalone(sibling));
  }
  const named = argv.filter((arg) => !arg.startsWith("--"));
  return (named.length > 0 ? named : [process.cwd()]).map((repo) => path.resolve(repo));
}

for (const repo of targets()) {
  try {
    apply(repo);
  } catch (error) {
    problem(repo, error.message);
  }
}

for (const entry of warnings) console.error(`warning: ${entry}`);
for (const entry of problems) console.error(`error: ${entry}`);
for (const file of drift) console.error(`drift: ${file}`);
if (drift.length > 0) console.error("\nRun `node ../ai/scripts/apply.mjs` in the repository (or `--all` from here) and commit the result.");
process.exit(problems.length > 0 || drift.length > 0 ? 1 : 0);
