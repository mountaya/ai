#!/usr/bin/env node
// Renders a repository's agent setup from its `.agents/manifest.json`, the shared
// baseline (`workspace/baseline.json`) and the MCP catalog (`mcp/servers.json`),
// and checks the parts of the standard it cannot render. The standard is written
// out in workspace/STANDARD.md; every rule there is either produced here or
// verified here.
//
// Usage:
//   node scripts/apply.mjs [repo ...]   render the given repositories (default: cwd)
//   node scripts/apply.mjs --all        render every sibling that has a manifest, and
//                                       report every sibling git repository without one
//   node scripts/apply.mjs --check ...  write nothing, exit 1 on drift or a problem
//
// What it renders in a repository:
//   .claude/settings.json   model, effort, marketplaces, plugins, enabled MCP servers and
//                           permissions; hooks and any other key are left as found
//   .mcp.json, .cursor/mcp.json, .codex/config.toml
//   .claude/rules, .claude/skills/*   symlinks into .agents/
//   .agents/skills/<name>   a symlink to a skill another repository owns (linkedSkills)
//   AGENTS.md, CONTRIBUTING.md, .agents/README.md, .gitignore,
//   .editorconfig, .gitattributes   their marked blocks
//   CLAUDE.md               created as the import when missing
//   .entire/settings.json   session push, commit linking, telemetry and redaction,
//                           when the file exists (never in a standalone repository)
//   .githooks/              pre-commit (`ci:quick`), pre-push (warnings only) and their
//                           installer, installed into the clone when it is not yet
//   .depot/workflows/ci.yml the gate (`ci`) on Depot CI, for every push to Entire
//   .agents/siblings        pins the siblings CI builds against (siblings.lock) and fetches them
//                           in CI, and publishes the bundles of a repository others read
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
// neutral markers and are checked for any reference to Mountaya's tooling.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  AI,
  ENTIRE_AGENTS,
  ENTIRE_UNINSTALL,
  entireLeftovers,
  GENERATED,
  HOOK_MARK,
  baseline,
  cloneCommand,
  conventionSkills,
  entireEnableCommand,
  exists,
  forgeUrl,
  gateTasks,
  hookInstalled,
  isGitRepository,
  isStandalone,
  miseTasks,
  onGithub,
  readJson,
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
  /mountayaapp\/ai\b/,
  /(^|[\s(`"])\.\.\/ai\b/,
  /@mountaya\b/,
  /github\.com\/mountayaapp\/(schemas|sdk-[a-z]+)\b/,
  /entire\.com\/et\/mountaya\b/,
  /\/et\/mountaya\//,
  /apply\.mjs/,
];


const catalog = readJson(path.join(AI, "mcp/servers.json")).servers;

const drift = [];
const problems = [];
const problem = (repo, message) => problems.push(`${path.basename(repo)}/${message}`);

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

const isEntireHook = (entry) => (entry.hooks ?? []).some((hook) => (hook.command ?? "").includes("entire hooks"));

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
  const { defaultMode: _mode, deny: _deny, allow: _allow, ...otherPermissions } = permissions ?? {};

  const next = {
    $schema: "https://json.schemastore.org/claude-code-settings.json",
    model: baseline.claude.model,
    effortLevel: baseline.claude.effortLevel,
    ...(Object.keys(known).length > 0 ? { extraKnownMarketplaces: known } : {}),
    enabledPlugins: Object.fromEntries(plugins.map((id) => [id, true])),
    ...(enabled.length > 0 ? { enabledMcpjsonServers: enabled } : {}),
    ...(hooks ? { hooks } : {}),
    permissions: {
      defaultMode: baseline.claude.defaultMode,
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
  for (const [name, target] of Object.entries(manifest.linkedSkills ?? {})) {
    const relative = path.relative(path.join(repo, ".agents/skills"), path.resolve(repo, target));
    link(repo, `.agents/skills/${name}`, relative);
    if (!exists(path.join(repo, ".agents/skills", name, "SKILL.md"))) {
      problem(repo, `.agents/skills/${name} links to ${target}, which has no SKILL.md: check that repository out beside this one`);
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

// What the loaders need from a rule or a skill, checked here because a mistake
// in either fails silently: a rule with no `paths:` loads on every task, and a
// skill whose name differs from its directory is not found by its name.
function checkRulesAndSkills(repo) {
  const rules = path.join(repo, ".agents/rules");
  if (exists(rules)) {
    for (const name of fs.readdirSync(rules).filter((file) => file.endsWith(".md"))) {
      const head = frontmatter(fs.readFileSync(path.join(rules, name), "utf8"));
      if (!head || !/^paths:/m.test(head)) problem(repo, `.agents/rules/${name} has no \`paths:\` frontmatter, so Claude Code would load it on every task`);
    }
  }
  const skills = path.join(repo, ".agents/skills");
  const lock = path.join(repo, "skills-lock.json");
  const vendored = exists(lock) ? Object.keys(readJson(lock).skills ?? {}) : [];
  for (const name of vendored) {
    if (!exists(path.join(skills, name, "SKILL.md"))) problem(repo, `skills-lock.json pins "${name}", which is not in .agents/skills/`);
  }
  if (!exists(skills)) return;
  for (const name of fs.readdirSync(skills)) {
    const file = path.join(skills, name, "SKILL.md");
    if (!exists(file)) continue;
    const head = frontmatter(fs.readFileSync(file, "utf8"));
    const declared = head && /^name:\s*["']?([\w-]+)/m.exec(head)?.[1];
    if (declared !== name) problem(repo, `.agents/skills/${name}/SKILL.md declares name "${declared ?? ""}": it must equal its directory`);
    if (!head || !/^description:/m.test(head)) problem(repo, `.agents/skills/${name}/SKILL.md has no description, so no agent can tell when to use it`);
  }
}

// Prose that sends a reader to `.claude/rules/x.md` keeps working through the
// symlink in Claude Code and nowhere else. The path every agent can read is the
// one under `.agents/`.
function checkPaths(repo) {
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
  const lines = [
    BEGIN,
    `<!-- ${GENERATED} -->`,
    "",
    "## Agent tooling",
    "",
    `${baseline.tools.filter((tool) => tool.required).map((tool) => `\`${tool.name}\``).join(" and ")} are required. Every other tool here is optional, and nothing in the repository fails without it.`,
    "",
    "| Tool | What it does here | Install | Without it |",
    "| --- | --- | --- | --- |",
    ...baseline.tools.map((tool) => `| \`${tool.name}\`${tool.required ? " (required)" : ""} | ${cell(tool.purpose)} | ${cell(tool.install)} | ${cell(tool.without)} |`),
    "",
    "`sh .agents/setup` installs or updates everything this table names, and checks the rest. It is the person's to run; an agent runs it with `--check` only, to report what is missing.",
    "",
    "### Code structure",
    "",
    "Ask Entire Graph before searching by hand: `entire graph query --profile full \"<the task in one sentence>\"` finds the code for a task, and `entire graph impact --symbol <name>` shows what a change to a symbol reaches. `entire graph agent-guide` is the reference for the installed version; the `graph-first` skill says when to use which.",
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
  lines.push("### Memory of past work", "", ...baseline.memory.map((line) => `- ${line}`), "");
  lines.push(
    "### Review and CI",
    "",
    ...(gateTasks(repo).ci
      ? [
          manifest.runner === "none"
            ? "- Pre-commit runs formatting and linting (`mise run ci:quick`). No CI runner can build this repository, so the gate (`mise run ci`: tests and the build) runs where you work: run it yourself before you report a change done."
            : `- CI runs on Depot for every push to Entire (\`.depot/workflows/ci.yml\`): the gate, \`mise run ci\` (tests and the build)${splitGate(manifest)}, each job a check on the commit. Pre-commit runs formatting and linting (\`mise run ci:quick\`). Run the gate yourself before you report a change done. \`depot ci run list\` and \`depot ci logs <run>\` read CI's runs, and \`depot ci run --workflow .depot/workflows/ci.yml\` runs CI's own gate on your uncommitted changes.`,
        ]
      : []),
    ...((manifest.siblings ?? []).length > 0
      ? ["- CI builds against the sibling commits `siblings.lock` pins, fetched as the bundles each sibling's own CI publishes on every push. `sh .agents/siblings pin` moves a pin, and only once that sibling is pushed."]
      : []),
    ...(publishesBundles(repo) ? ["- Every push publishes its commit as a git bundle, which the repositories that read this one fetch in CI (`sh .agents/siblings publish`, in CI only)."] : []),
    ...(gateTasks(repo).deploy
      ? ["- A push of `main` ships it from CI once the gate passes (`.depot/workflows/ship.yml`, which runs `mise run deploy`). Shipping is a person's: never run `mise run deploy`, `depot ci dispatch` or a re-run yourself."]
      : []),
    "- Review happens on Entire trails. Read one with `entire trail show <number>` and answer its findings with `entire trail finding` (the `address-findings` skill). Creating, approving and merging a trail is the person's.",
    "- Entire's repository, trail, login and setup commands are the person's too: suggest them, never run them.",
    "",
  );
  const plugins = pluginIds(manifest).map((id) => `\`${id}\``).join(", ");
  const skills = conventionSkills(manifest);
  lines.push(
    "### Shared conventions",
    "",
    `Claude Code: model \`${baseline.claude.model}\`, effort \`${baseline.claude.effortLevel}\`, plugins ${plugins}, all set in \`.claude/settings.json\`.`,
    "",
  );
  if (skills.length > 0) {
    lines.push(
      repo === AI
        ? "Any other agent: the same conventions are plain skills in this repository:"
        : `Any other agent: the same conventions are plain skills in the \`mountayaapp/ai\` repository (${forgeUrl("ai")}), installed for your user (\`-g\`) rather than into this repository. \`sh .agents/setup\` does it for Codex and Cursor; by hand, from a checkout beside this one:`,
      "",
      "```bash",
      `npx skills add ${repo === AI ? "." : "../ai"} -g ${skills.map((skill) => `--skill ${skill}`).join(" ")}`,
      "```",
      "",
    );
  }
  lines.push(
    "Entire's own skills (search, explain, recall, review, address-findings and the rest) come with `entire@entire-skills` in Claude Code. Any other agent installs them with `npx skills add https://github.com/entireio/skills -g --all`.",
    "",
    END,
  );
  return lines.join("\n");
}

// `entire brain setup` and `entire graph setup` write their own agent guide into
// AGENTS.md and CLAUDE.md between these markers. The tooling block and the
// graph-first skill already say what it says, and two guides that each tell an
// agent to ask them first produce an agent that follows neither, so the block is
// taken out again.
function withoutEntireAgentBlock(text) {
  if (!text.includes("<!-- entire-agent:begin -->")) return text;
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
    "| Cursor | `AGENTS.md` |",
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
    `| Codex | \`AGENTS.md\`, \`.agents/skills/\`${shared ? ", \`.codex/config.toml\`" : ""} |`,
    `| Cursor | \`AGENTS.md\`${shared ? ", \`.cursor/mcp.json\`" : ""} |`,
    "| Any other | `AGENTS.md` and `.agents/` |",
    "",
    "**Getting the code.** Every Mountaya repository lives on Entire. Install the Entire CLI and log in once per machine, clone this repository, and let `.agents/setup` do the rest. It clones what this repository builds against beside it, `mountayaapp/ai` included, installs the git hooks, turns Entire's recording on for every agent, gives your agents the shared conventions, sets Brain up and installs the toolchain. It asks before each step and does only what is missing, so it is also what to run to update; `--check` reports without changing anything.",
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
  );
  if (hooks) {
    const ci = tasks.ci && manifest.runner !== "none";
    const parts = [
      ci
        ? `**CI runs on Depot.** Every push to Entire runs the gate, \`mise run ci\` (tests and the build), on Depot CI${splitGate(manifest)}, and each job shows as a check on the commit in Entire. Run \`depot login\` once, and \`depot ci run list\` and \`depot ci logs <run>\` read its runs from your terminal; \`depot ci run --workflow .depot/workflows/ci.yml\` runs it on your uncommitted changes, without a push.`
        : "**The gate runs where you work.** No CI runner can build this repository, so run `mise run ci` (tests and the build) before you push.",
      ...((manifest.siblings ?? []).length > 0
        ? ["CI builds against the commits of the repositories beside this one that `siblings.lock` pins, fetched as the bundles each sibling's own CI publishes on every push: after pushing a sibling, `sh .agents/siblings pin` moves its pin, and a pin may name an unreleased commit on any branch."]
        : []),
      ...(publishesBundles(repo) ? ["Every push publishes its commit as a git bundle, which the repositories that read this one fetch in CI: a commit can be pinned there once its run has passed its publish step."] : []),
      ...(tasks.quick ? ["`pre-commit` runs `mise run ci:quick`: formatting and linting, and `git commit --no-verify` skips it."] : []),
      ...(tasks.deploy ? ["A push of `main` ships it once the gate passes, and a trail merged on entire.com ships the same way."] : []),
      ...((manifest.pushWarnings ?? []).length > 0
        ? ["`pre-push` warns, in orange, when a push of `main` carries something that ships without waiting for you, and says what to do; it never stops the push."]
        : []),
    ];
    lines.push(parts.join(" "), "");
  }
  lines.push(
    "**Review happens on trails.** Push a branch and open a trail with `entire trail create --branch <branch>`; `entire review` runs a multi-agent review of the branch first, if you want one. Merge on entire.com or by merging into `main` and pushing it: CI runs the gate either way.",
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
  const lock = path.join(repo, "skills-lock.json");
  const vendored = exists(lock) ? Object.keys(readJson(lock).skills ?? {}).sort() : [];
  const linked = Object.keys(manifest.linkedSkills ?? {}).sort();
  const skills = path.join(repo, ".agents/skills");
  const own = exists(skills)
    ? fs.readdirSync(skills).filter((name) => !vendored.includes(name) && !linked.includes(name) && exists(path.join(skills, name, "SKILL.md"))).sort()
    : [];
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
          "| `manifest.json` | The only hand-written agent configuration: plugins, MCP servers, permissions, the siblings a clone needs, how CI runs (its gate and deploy are the `ci`, `ci:quick` and `deploy` tasks of `mise.toml`). `node ../ai/scripts/apply.mjs` renders the rest from it. |",
          "| `setup` | Sets a clone up to be worked in, asking before each step: `sh .agents/setup` (`--check` to report only). Rendered. |",
          ...((manifest.siblings ?? []).length > 0
            ? ["| `siblings` | Pins the sibling commits CI builds against in `siblings.lock` (`sh .agents/siblings pin`), and fetches them in CI from the bundles each sibling's CI publishes. Rendered. |"]
            : publishesBundles(repo)
              ? ["| `siblings` | Publishes each pushed commit, in CI, as the bundle the repositories that read this one fetch. Rendered. |"]
              : []),
        ]),
    ...(exists(path.join(repo, ".agents/rules"))
      ? ["| `rules/` | Rules that apply to some paths, each naming them in its `paths:` frontmatter. Linked into `.claude/rules`. |"]
      : []),
    ...(exists(skills) ? ["| `skills/` | Skills, linked one by one into `.claude/skills/`. |"] : []),
    "",
    `- **Own skills**, written for this repository: ${list(own)}.`,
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

function checkStandalone(repo) {
  if (exists(path.join(repo, ".agents/manifest.json"))) {
    problem(repo, ".agents/manifest.json must not exist in a standalone repository: its manifest is in ai/workspace/standalone.json");
  }
  const committed = ["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", ".gitignore", ".claude/settings.json", ".mcp.json", ".cursor/mcp.json", ".codex/config.toml"];
  const walk = (dir) =>
    exists(dir)
      ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          const file = path.join(dir, entry.name);
          return entry.isDirectory() ? walk(file) : entry.isFile() ? [file] : [];
        })
      : [];
  const files = [...committed.map((name) => path.join(repo, name)).filter(exists), ...walk(path.join(repo, ".agents"))];
  for (const file of files) {
    fs.readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (INTERNAL_TOOLING.some((pattern) => pattern.test(line))) {
          problem(repo, `${path.relative(repo, file)}:${index + 1} refers to Mountaya's own tooling, which a contributor to an open-source repository does not have`);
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

function preCommitHook() {
  return [
    "#!/bin/sh",
    `# ${GENERATED}`,
    "#",
    "# Formatting and linting, on every commit: `mise run ci:quick`. Tests and the build",
    "# run in CI on every push (.depot/workflows/ci.yml). .git/hooks/pre-commit runs this",
    "# file once `sh .githooks/install` has wired it; Entire never uses that hook.",
    "# `git commit --no-verify` skips it.",
    "set -eu",
    'cd "$(git rev-parse --show-toplevel)"',
    ...requireMise("pre-commit"),
    "",
    "# Its stdin is closed, so nothing it runs waits on the terminal.",
    "mise run ci:quick </dev/null || {",
    "  printf '[pre-commit] a check failed, so nothing was committed.\\n' >&2",
    "  exit 1",
    "}",
    "",
  ].join("\n");
}

// What a push of main is about to ship without a person in the loop, from the manifest's
// `pushWarnings`: each names paths and says what to do about a change under them. Only a
// private repository has any, so `ai` names no private path.
function pushWarningLines(manifest) {
  const warnings = manifest.pushWarnings ?? [];
  if (warnings.length === 0) return [];
  return [
    "# warn: on a push of main, what CI/CD ships without waiting for a person, in orange.",
    "# Entire's chained hook reads the pushed refs from stdin before this one runs, so the",
    "# range is origin/main...HEAD, which is what a push of main sends. It only ever prints.",
    "warn() {",
    '  [ "$(git symbolic-ref --short -q HEAD)" = main ] || return 0',
    "  git rev-parse -q --verify refs/remotes/origin/main >/dev/null || return 0",
    '  if [ -t 2 ] && [ -z "${NO_COLOR:-}" ]; then on=$(printf \'\\033[38;5;208m\'); off=$(printf \'\\033[0m\'); else on=""; off=""; fi',
    ...warnings.flatMap((warning) => [
      `  files=$(git diff --name-only${warning.change === "added" ? " --diff-filter=A" : ""} origin/main...HEAD -- ${warning.paths.map(sq).join(" ")} 2>/dev/null)`,
      '  if [ -n "$files" ]; then',
      `    printf '%s! %s%s\\n' "$on" ${sq(warning.title)} "$off" >&2`,
      "    printf '%s\\n' \"$files\" | sed 's/^/    /' >&2",
      `    printf '%s  %s%s\\n' "$on" ${sq(warning.message)} "$off" >&2`,
      "  fi",
    ]),
    "}",
    "warn || true",
    "",
  ];
}

function prePushHook(manifest) {
  const warnings = manifest.pushWarnings ?? [];
  return [
    "#!/bin/sh",
    `# ${GENERATED}`,
    "#",
    "# Runs no checks and never stops a push: the gate runs in CI once the push lands",
    "# (.depot/workflows/ci.yml).",
    ...(warnings.length > 0
      ? [`# On a push of main it warns about what ships without waiting for a person: ${warnings.map((warning) => warning.paths.join(", ")).join("; ")}.`]
      : []),
    "# .git/hooks/pre-push runs this file, directly or chained by Entire as",
    "# pre-push.pre-entire; `sh .githooks/install` sets that up. `git push --no-verify` skips it.",
    "# Arguments: <remote> <url>. Stdin carries the pushed refs and is left to Entire.",
    "# No set -e: a failure here must never stop the push.",
    'cd "$(git rev-parse --show-toplevel)" || exit 0',
    "",
    ...pushWarningLines(manifest),
    "# Installed in place of Entire's own pre-push, this hook runs Entire's step itself",
    "# until Entire chains it, on the next agent session or `entire enable`.",
    'if [ "${MOUNTAYA_HOOK_NAME:-}" = pre-push ] && [ -f .entire/settings.json ] && command -v entire >/dev/null 2>&1; then',
    '  exec entire hooks git pre-push "${1:-origin}"',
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
// How the docs name a gate the manifest's `ciJobs` splits; nothing where it is one job.
const splitGate = (manifest) =>
  manifest.ciJobs ? `, split into jobs that run in parallel (${manifest.ciJobs.map((job) => `\`${job.name}\``).join(", ")})` : "";
// What a step that reaches the bundles needs: the job's token, and where the bundles are.
const bundleEnv = () => [
  "        env:",
  "          DEPOT_TOKEN: ${{ secrets.DEPOT_TOKEN }}",
  `          ${baseline.siblings.registryVariable}: \${{ vars.${baseline.siblings.registryVariable} }}`,
];

// The mise step of every workflow. The action hands mise `github.token` unless told
// otherwise, and on Depot CI that is Entire's job token: GitHub's API refuses it (401), so
// a tool installed from a GitHub release fails. MISE_GITHUB_TOKEN, a GitHub token CI may
// hold, raises GitHub's rate limit; without it mise asks GitHub anonymously.
const miseStep = [
  "      - uses: jdx/mise-action@v2",
  "        with:",
  "          github_token: ${{ secrets.MISE_GITHUB_TOKEN }}",
];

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
// all in parallel.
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
  return [
    `# ${GENERATED}`,
    "#",
    ...(split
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

// .agents/siblings: pins the siblings a gate reads and fetches them in CI, and publishes
// this repository's bundles where another repository reads it.
function siblingsScript(repo, manifest) {
  const siblings = manifest.siblings ?? [];
  const github = siblings.filter((name) => onGithub(name));
  const reads = siblings.length > 0;
  const bundled = siblingsOnEntire(manifest).length > 0;
  const publishes = publishesBundles(repo);
  const variable = baseline.siblings.registryVariable;
  const usage = [...(reads ? ["pin [<repository>...]", "check", "checkout"] : []), ...(publishes ? ["publish"] : [])].join(" | ");
  return [
    "#!/bin/sh",
    `# ${GENERATED}`,
    "#",
    ...(reads
      ? [
          "# The commits of the repositories this one's gate reads beside it, pinned in siblings.lock,",
          "# so CI tests exactly what a person chose and a revert restores it.",
          "#",
          "#   sh .agents/siblings pin [<repository>...]   pin each sibling, or those named, at its current commit",
          "#   sh .agents/siblings check                   siblings.lock pins exactly the manifest's siblings",
          "#   sh .agents/siblings checkout                in CI: fetch each sibling beside this one, at its pin",
        ]
      : ["# The bundles of this repository, which the repositories that read it fetch in CI.", "#"]),
    ...(publishes ? ["#   sh .agents/siblings publish                 in CI: publish this commit for the repositories that read this one"] : []),
    "#",
    ...(reads
      ? [
          "# pin refuses a sibling with uncommitted or untracked files, and a commit no remote branch",
          "# holds, because CI can only fetch what was pushed. A pin may name an unreleased commit on any",
          "# branch: that is how unpublished work is tried here without a release.",
          "#",
        ]
      : []),
    "# CI never clones a repository on Entire: a Depot CI job's token reaches only the repository it",
    "# runs for. The CI of a repository others read publishes every pushed commit as a git bundle to",
    `# Depot's registry, at $${variable}, which every job of the organisation reaches with the token`,
    "# Depot CI injects, and checkout fetches the bundle of the commit siblings.lock pins.",
    ...(github.length > 0 ? ["# A sibling on GitHub is cloned from there."] : []),
    "set -eu",
    ...toTopLevel(
      reads ? "Not in a git work tree: .agents/siblings pins the siblings of a clone." : "Not in a git work tree: .agents/siblings publishes the bundles of a clone.",
    ),
    ...(reads ? [`siblings=${sq(siblings.join(" "))}`, `github=${sq(github.join(" "))}`, "lock=siblings.lock"] : []),
    ...(publishes ? [`self=${sq(path.basename(repo))}`] : []),
    "",
    "die() {",
    "  printf '✗ %s\\n' \"$1\" >&2",
    '  [ -z "${2:-}" ] || printf \'  %s\\n\' "$2" >&2',
    "  exit 1",
    "}",
    "",
    ...(reads
      ? [
          'pinned() { [ -f "$lock" ] && awk -v n="$1" \'$1 == n { print $2 }\' "$lock"; }',
          "",
          "check() {",
          '  [ -f "$lock" ] || die "$lock is missing, so CI cannot know which sibling commits to test against." "sh .agents/siblings pin"',
          "  for name in $siblings; do",
          '    [ -n "$(pinned "$name")" ] || die "$lock pins no commit for $name." "sh .agents/siblings pin $name"',
          "  done",
          "  for name in $(awk '!/^#/ && NF { print $1 }' \"$lock\"); do",
          '    case " $siblings " in *" $name "*) ;; *) die "$lock pins $name, which .agents/manifest.json does not list as a sibling." "sh .agents/siblings pin" ;; esac',
          "  done",
          "}",
          "",
          "pin() {",
          '  for name in "$@"; do',
          '    case " $siblings " in *" $name "*) ;; *) die "$name is not a sibling of this repository: $siblings" ;; esac',
          "  done",
          "  out=$(mktemp)",
          "  {",
          "    printf '# The sibling commits CI tests this repository against. Written by `sh .agents/siblings pin`.\\n'",
          "    for name in $siblings; do",
          '      if [ "$#" -eq 0 ] || case " $* " in *" $name "*) true ;; *) false ;; esac; then',
          '        dir="../$name"',
          '        [ -e "$dir/.git" ] || die "../$name is not checked out." "sh .agents/setup"',
          '        [ -z "$(git -C "$dir" status --porcelain --untracked-files=normal)" ] || die "../$name has uncommitted or untracked files, which CI could never fetch." "Commit them on a branch and push it, then pin again."',
          '        commit=$(git -C "$dir" rev-parse HEAD)',
          '        [ -n "$(git -C "$dir" branch -r --contains "$commit" 2>/dev/null)" ] || die "../$name is at $commit, which no remote branch holds." "Push it (any branch will do), then pin again."',
          "      else",
          '        commit=$(pinned "$name")',
          '        [ -n "$commit" ] || die "$lock pins no commit for $name yet." "sh .agents/siblings pin $name"',
          "      fi",
          "      printf '%s %s\\n' \"$name\" \"$commit\"",
          "    done",
          '  } >"$out" || { rm -f "$out"; exit 1; }',
          '  mv "$out" "$lock"',
          '  cat "$lock"',
          "}",
          "",
        ]
      : []),
    ...(bundled || publishes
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
    ...(reads && bundled
      ? [
          "# ../<name> at <commit>, from the bundle its own CI published, with origin/main where its main is now.",
          "fetch_bundle() {",
          "  registry",
          "  # Inside the clone, as for publish: mise's shim resolves oras from here.",
          '  work="$(git rev-parse --absolute-git-dir)/mountaya/siblings/$1"',
          '  rm -rf "$work"',
          '  mkdir -p "$work"',
          `  if ! out=$(oras pull --output "$work/at" "$${variable}/$1:$2" 2>&1); then`,
          "    printf '%s\\n' \"$out\" >&2",
          `    die "The registry holds no bundle of $1 at $2." "$1's CI publishes one for every pushed commit: wait for its run on $2 to pass its publish step, or re-run it."`,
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
    ...(reads
      ? [
          "checkout() {",
          "  check",
          "  for name in $siblings; do",
          '    [ ! -e "../$name" ] || die "../$name already exists, and checkout never overwrites one."',
          '    commit=$(pinned "$name")',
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
    'case "${1:-}" in',
    ...(reads ? ['  pin) shift; pin "$@" ;;', "  check) check ;;", "  checkout) checkout ;;"] : []),
    ...(publishes ? ["  publish) publish ;;"] : []),
    "  -h | --help) sed -n '2,/^set -eu$/p' \"$0\" | sed -n 's/^# \\{0,1\\}//p' ;;",
    `  *) die "Usage: sh .agents/siblings ${usage}" ;;`,
    "esac",
    "",
  ].join("\n");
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
    "# Sourced, never executed: . \"$(dirname \"$0\")/lib/common.sh\"",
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

function installHook(hooks) {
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
    "# stamps and log it kept. The gate runs in CI now, so they go.",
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
          "# Copies of this hook a rechaining left where nothing runs them any more.",
          'for old in "$hooks"/pre-push.*; do',
          '  if [ "$old" != "$at" ] && ours "$old"; then',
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
    ".githooks/pre-commit": tasks.quick ? preCommitHook() : null,
    ".githooks/pre-push": tasks.ci ? prePushHook(manifest) : null,
    // Rendered by an earlier version, and removed wherever they are still found.
    ".githooks/reference-transaction": null,
    ".githooks/post-push": null,
  };
  const hooks = ["pre-commit", "pre-push"].filter((hook) => files[`.githooks/${hook}`]);
  files[".githooks/install"] = hooks.length > 0 ? installHook(hooks) : null;
  // The gate runs in CI, except where the manifest says no runner can build this repository.
  files[".depot/workflows/ci.yml"] = tasks.ci && manifest.runner !== "none" ? ciWorkflow(repo, manifest, tasks) : null;
  files[".agents/siblings"] = (manifest.siblings ?? []).length > 0 || publishesBundles(repo) ? siblingsScript(repo, manifest) : null;
  // A sibling on Entire reaches CI only as the bundle its own CI publishes.
  for (const name of siblingsOnEntire(manifest).filter((sibling) => !baseline.siblings.published.includes(sibling))) {
    problem(repo, `${name} is a sibling on Entire, and its CI publishes no bundle for CI here to fetch: add it to \`siblings.published\` in ai/workspace/baseline.json, then render ${name}`);
  }
  for (const [relative, content] of Object.entries(files)) {
    if (content) emit(repo, relative, content);
    else if (exists(path.join(repo, relative)) && fs.readFileSync(path.join(repo, relative), "utf8").includes(GENERATED)) remove(repo, relative);
  }
  removeEmptyDir(repo, ".depot/workflows");
  removeEmptyDir(repo, ".depot");
  checkSiblingsLock(repo, manifest);
  if (!files[".githooks/install"] || !isGitRepository(repo)) return;
  const missing = hooks.filter((hook) => !hookInstalled(repo, hook));
  const stale = STALE_HOOKS.filter((hook) => hookInstalled(repo, hook));
  if (missing.length === 0 && stale.length === 0) return;
  if (CHECK) {
    if (missing.length > 0) problem(repo, `the git hooks are not installed in this clone (${missing.join(", ")}): run \`sh .githooks/install\``);
    if (stale.length > 0) problem(repo, `this clone still runs a hook nothing renders any more (${stale.join(", ")}): run \`sh .githooks/install\``);
    return;
  }
  // A rendered hook that is not wired runs nowhere, so rendering it wires it.
  const install = spawnSync("sh", [".githooks/install"], { cwd: repo, encoding: "utf8" });
  if (install.status === 0) console.log(`  installed the git hooks (${[...missing, ...stale.map((hook) => `removed ${hook}`)].join(", ")})`);
  else problem(repo, `sh .githooks/install failed: ${`${install.stderr}${install.stdout}`.trim()}`);
}

// A lock that pins something other than the manifest's siblings tests the wrong thing in CI.
// A missing one is not reported here: it is written once the siblings are pushed, and CI
// stops on it with the command that writes it.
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
          '  if ask "Clone mountayaapp/ai, the shared conventions and this setup, beside this repository as ../ai?"; then',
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
  for (const tool of ["node", "npm", "depot", "oras"]) {
    const pinned = new RegExp(`^${tool}\\s*=\\s*"([^"]+)"`, "m").exec(mise)?.[1];
    if (pinned && pinned !== pins[tool]) problem(repo, `mise.toml pins ${tool} ${pinned}: every repository pins ${pins[tool]} (ai/workspace/baseline.json \`toolchain\`)`);
  }
  // Node comes with npm, and a repository whose gate runs Node pins both, so its lockfile has one author.
  if (/^node\s*=/m.test(mise) && !/^npm\s*=/m.test(mise)) problem(repo, `mise.toml pins node and no npm: pin npm = "${pins.npm}" beside it (ai/workspace/baseline.json \`toolchain\`)`);
  // A repository with a CI workflow pins the CLI that reads its runs and runs its gate on local changes.
  if (exists(path.join(repo, ".depot/workflows/ci.yml")) && !/^depot\s*=/m.test(mise)) {
    problem(repo, `mise.toml pins no depot, and .depot/workflows/ci.yml runs this repository's gate: pin depot = "${pins.depot}"`);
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
// import path names a module, not a place to fetch it from.
const GITHUB_ADDRESS = /(?:https?:\/\/github\.com\/|git@github\.com:)mountayaapp\/([\w.-]+)/g;
const FORGE_SKIP = new Set([".git", "node_modules", ".entire", ".codegraph", "worktrees", "dist", "build", "coverage", ".turbo"]);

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
// the addresses it named.
const DECISION_RECORD = /(^|\/)adrs?\//;

function checkForge(repo) {
  for (const relative of trackedFiles(repo)) {
    if (DECISION_RECORD.test(relative)) continue;
    const file = path.join(repo, relative);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) continue;
    const content = fs.readFileSync(file);
    if (content.subarray(0, 8000).includes(0)) continue;
    content
      .toString("utf8")
      .split("\n")
      .forEach((line, index) => {
        for (const [address, raw] of line.matchAll(GITHUB_ADDRESS)) {
          const name = raw.replace(/\.git$/, "").replace(/\.$/, "");
          if (baseline.forge.github.includes(name)) continue;
          problem(repo, `${path.normalize(relative)}:${index + 1} names ${address}: the repository lives at ${forgeUrl(name)} (clone it with \`${cloneCommand(name)}\`)`);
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

// One copy of the shared helpers in every repository with shell scripts in scripts/.
function commonScripts(repo) {
  const dir = path.join(repo, "scripts");
  const has = exists(dir) && fs.readdirSync(dir).some((name) => name.endsWith(".sh"));
  if (has) emit(repo, "scripts/lib/common.sh", commonShell());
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
    links(repo);
    checkRulesAndSkills(repo);
    agentsFile(repo, manifest, list);
    claudeFile(repo);
    contributingFile(repo, manifest, list);
    agentsDirReadme(repo, manifest);
    gitignore(repo);
    editorconfig(repo);
    gitattributes(repo);
    checkPaths(repo);
    checkToolchain(repo, manifest);
    checkStandalone(repo);
    checkScripts(repo, manifest, { standalone: true });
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
  commonScripts(repo);
  linkedSkills(repo, manifest);
  links(repo);
  checkRulesAndSkills(repo);
  agentsFile(repo, manifest, list);
  claudeFile(repo);
  contributingFile(repo, manifest, list);
  agentsDirReadme(repo, manifest);
  gitignore(repo);
  editorconfig(repo);
  gitattributes(repo);
  checkPaths(repo);
  checkToolchain(repo, manifest);
  checkForge(repo);
  checkScripts(repo, manifest);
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

for (const entry of problems) console.error(`error: ${entry}`);
for (const file of drift) console.error(`drift: ${file}`);
if (drift.length > 0) console.error("\nRun `node ../ai/scripts/apply.mjs` in the repository (or `--all` from here) and commit the result.");
process.exit(problems.length > 0 || drift.length > 0 ? 1 : 0);
