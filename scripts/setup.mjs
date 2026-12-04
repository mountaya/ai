#!/usr/bin/env node
// Sets a clone of a Mountaya repository up to be worked in, and keeps it so.
//
// Usage, through the repository's own `sh .agents/setup`, which first makes sure the
// Entire CLI, the Entire login and ../ai exist:
//   node ../ai/scripts/setup.mjs <repo> [--yes | --check] [--brain-backfill]
//
//   --yes             do every step without asking
//   --check           ask nothing, change nothing, report; exit 1 when a step is missing
//   --brain-backfill  let `entire brain setup` distill past sessions (spends tokens)
//
// Each step checks first and does only what is missing, so running it again is the
// update. It asks before each change, prints the command it runs, and ends by rendering
// back with `apply.mjs` what those commands rewrote, then `apply.mjs --check`. It is the person's to run: it logs in, installs and turns
// Entire on. An agent runs it with --check only, which mountaya-core's guard enforces.
//
// What it reads: the repository's .agents/manifest.json (`siblings`, `setup`,
// `setupChecks`, `installEnv`, `installEnvFile`, `plugins`, `linkedSkills`), its mise.toml
// (the toolchain) and the baseline. What a deploy needs lives in CI, never on a person's machine.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import {
  AI,
  baseline,
  cloneCommand,
  ENTIRE_UNINSTALL,
  RETIRED_SKILLS,
  entireAgentHooksInstalled,
  entireEnableCommand,
  entireGitHooksInstalled,
  entireLeftovers,
  exists,
  gitCommonDir,
  hookInstalled,
  isGitRepository,
  isStandalone,
  readManifest,
  siblingNames,
  sq,
} from "./lib/workspace.mjs";

const args = process.argv.slice(2);
const FLAGS = ["--yes", "--check", "--brain-backfill"];
const unknown = args.filter((arg) => arg.startsWith("--") && !FLAGS.includes(arg));
if (unknown.length > 0) {
  console.error(`unknown flag: ${unknown.join(" ")}`);
  process.exit(2);
}
const CHECK = args.includes("--check");
const YES = args.includes("--yes");
const BACKFILL = args.includes("--brain-backfill");
if (CHECK && YES) {
  console.error("--check and --yes cannot go together: --check changes nothing");
  process.exit(2);
}

const repo = path.resolve(args.find((arg) => !arg.startsWith("--")) ?? ".");
const name = path.basename(repo);
const parent = path.dirname(repo);
const manifest = readManifest(repo);
if (!manifest) {
  console.error(`${repo} has no .agents/manifest.json: it is not a Mountaya repository this setup knows`);
  process.exit(2);
}
const git = isGitRepository(repo);
// A standalone repository lives on GitHub, outside Entire: Entire is never installed there.
const standaloneRepo = isStandalone(repo);
const stateDir = git ? path.join(gitCommonDir(repo), "mountaya", "setup") : null;
const aiPath = name === "ai" ? repo : path.join(parent, "ai");
const version = fs.readFileSync(path.join(AI, "VERSION"), "utf8").trim();
const tty = process.stdout.isTTY;
const paint = (code, text) => (tty ? `\u001b[${code}m${text}\u001b[0m` : text);

// --- Helpers -----------------------------------------------------------------------

const has = (command) => spawnSync("sh", ["-c", `command -v ${command}`], { stdio: "ignore" }).status === 0;

// What a read-only command prints, stdout and stderr together, whatever its exit status.
function read(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { encoding: "utf8", cwd: repo });
  return result.error ? "" : `${result.stdout ?? ""}${result.stderr ?? ""}`;
}

// older <version> <minimum>: true when version is below minimum.
function older(current, minimum) {
  const a = current.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) < (b[index] ?? 0);
  }
  return false;
}

const cliVersion = () => /Entire CLI v?([0-9][0-9.]*)/.exec(read("entire", ["--version"]))?.[1] ?? null;

function pluginVersion(plugin) {
  const root = process.env.ENTIRE_PLUGIN_DIR ?? path.join(process.env.XDG_DATA_HOME ?? path.join(process.env.HOME ?? "", ".local/share"), "entire/plugins");
  const manifestFile = path.join(root, "pkg", plugin, "manifest.yml");
  return exists(manifestFile) ? (/^tag:\s*v?([0-9][0-9.]*)/m.exec(fs.readFileSync(manifestFile, "utf8"))?.[1] ?? null) : null;
}

// A stamp in the clone's git directory: what a step did last, so running again does
// nothing until what it depends on changes.
const stampFile = (key) => (stateDir ? path.join(stateDir, key) : null);
const stamped = (key, value) => Boolean(stampFile(key)) && exists(stampFile(key)) && fs.readFileSync(stampFile(key), "utf8") === value;
function stamp(key, value) {
  if (!stateDir) return;
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(stampFile(key), value);
}

function hash(...parts) {
  const digest = createHash("sha256");
  for (const part of parts) digest.update(part).update("\0");
  return digest.digest("hex");
}

let prompt = null;
async function ask(question) {
  if (CHECK) return false;
  if (YES) return true;
  if (!process.stdin.isTTY) return false;
  prompt ??= readline.createInterface({ input: process.stdin, output: process.stderr });
  const answer = (await prompt.question(`${question} [Y/n] `)).trim().toLowerCase();
  return answer === "" || answer === "y" || answer === "yes";
}

function run(command, env = {}) {
  console.log(paint("2", `  + ${command}`));
  return spawnSync("sh", ["-c", command], { stdio: "inherit", cwd: repo, env: { ...process.env, ...env } }).status === 0;
}

// --- Steps -------------------------------------------------------------------------
//
// A step is { title, required, check() -> { ok, detail }, command?, env?, action?, after? }.
// `command` is a shell line shown and run, with `env()` added to its environment;
// `action` is done in-process (a file written). A step that is not required (an optional tool, what only a deploy needs)
// is reported and offered, and never fails the run.

const install = baseline.entire.install;
const minimum = baseline.entire.minimum;
const steps = [];

if (!standaloneRepo) {
steps.push({
  title: `Entire CLI ${minimum.cli} or newer`,
  required: true,
  check: () => {
    const current = cliVersion();
    if (!current) return { ok: false, detail: "not installed" };
    return older(current, minimum.cli) ? { ok: false, detail: `${current}, older than ${minimum.cli}` } : { ok: true, detail: current };
  },
  command: () => (has("brew") ? (cliVersion() ? install.brewUpgrade : install.brew) : install.script),
});

steps.push({
  title: "Logged in to Entire",
  required: true,
  check: () => {
    const status = read("entire", ["auth", "status"]);
    return status.trim() !== "" && !/not logged in/i.test(status) ? { ok: true, detail: "" } : { ok: false, detail: "not logged in" };
  },
  command: () => "entire login",
});

for (const plugin of ["brain", "graph"]) {
  steps.push({
    title: `Entire ${plugin} plugin ${minimum[plugin]} or newer`,
    required: true,
    check: () => {
      const current = pluginVersion(plugin);
      if (!current) return { ok: false, detail: "not installed" };
      return older(current, minimum[plugin]) ? { ok: false, detail: `${current}, older than ${minimum[plugin]}` } : { ok: true, detail: current };
    },
    command: () => `entire plugin ${pluginVersion(plugin) ? "upgrade" : "install"} ${plugin}`,
  });
}
}

const missingSiblings = () => siblingNames(repo, manifest).filter((sibling) => !exists(path.join(parent, sibling)));
steps.push({
  title: `Repositories beside this one: ${siblingNames(repo, manifest).join(", ") || "none"}`,
  required: true,
  check: () => {
    const missing = missingSiblings();
    return missing.length === 0 ? { ok: true, detail: "" } : { ok: false, detail: `missing ${missing.join(", ")}` };
  },
  command: () => missingSiblings().map((sibling) => `${cloneCommand(sibling)} ${JSON.stringify(path.join(parent, sibling))}`).join(" && "),
});

// The git hooks go in before Entire is turned on: Entire then finds this
// repository's pre-push and chains it as pre-push.pre-entire.
const renderedHooks = () => ["pre-commit", "pre-push"].filter((hook) => exists(path.join(repo, ".githooks", hook)));
if (git && exists(path.join(repo, ".githooks/install"))) {
  steps.push({
    title: "Git hooks (pre-commit and pre-push)",
    required: true,
    check: () => {
      const missing = renderedHooks().filter((hook) => !hookInstalled(repo, hook));
      return missing.length === 0 ? { ok: true, detail: "" } : { ok: false, detail: `${missing.join(", ")} not installed` };
    },
    command: () => "sh .githooks/install",
  });
}

if (git && standaloneRepo) {
  steps.push({
    title: "Entire is not installed here",
    required: true,
    check: () => {
      const left = entireLeftovers(repo);
      return left.length === 0 ? { ok: true, detail: "" } : { ok: false, detail: `${left.join(", ")} remain` };
    },
    command: () => ENTIRE_UNINSTALL,
  });
}

if (git && !standaloneRepo) {
  steps.push({
    title: "Entire records every agent's sessions here",
    required: true,
    check: () => {
      const missing = [
        ...(exists(path.join(repo, ".entire/settings.json")) ? [] : [".entire/settings.json"]),
        ...(entireGitHooksInstalled(repo) ? [] : ["its git hooks"]),
        ...(entireAgentHooksInstalled(repo) ? [] : ["its agent hooks"]),
      ];
      return missing.length === 0 ? { ok: true, detail: "" } : { ok: false, detail: `missing ${missing.join(", ")}` };
    },
    command: () => entireEnableCommand(repo),
  });
}

const marketplaceRegistered = () => /(^|\s)mountaya(\s|$)/m.test(read("claude", ["plugin", "marketplace", "list"]));
if (has("claude") && !baseline.marketplaces.mountaya.source) {
  steps.push({
    title: "Claude Code knows the mountaya marketplace",
    required: true,
    check: () => (marketplaceRegistered() ? { ok: true, detail: "" } : { ok: false, detail: "not registered" }),
    command: () => `claude plugin marketplace add ${JSON.stringify(aiPath)}`,
  });
}

// Codex and Cursor read a repository's skills from its .agents/skills, where the language
// conventions are rendered, so nothing of the repository's is installed for the user. What they
// cannot read from it are Entire's skills, which Claude Code gets from Entire's plugin: those are
// installed for the user (-g). The step also takes out what an earlier version installed for the
// user, the conventions under their old names, which would now be read twice.
const skillAgents = [...(has("codex") ? ["codex"] : []), ...(has("cursor-agent") || has("cursor") ? ["cursor"] : [])];
if (skillAgents.length > 0) {
  const agents = skillAgents.join(",");
  const key = `skills-${skillAgents.join("-")}`;
  const value = hash(version, standaloneRepo ? "standalone" : "entire", ...RETIRED_SKILLS);
  steps.push({
    title: standaloneRepo ? `No retired Mountaya skills for ${skillAgents.join(", ")}` : `Entire's skills for ${skillAgents.join(", ")}`,
    required: true,
    check: () => (stamped(key, value) ? { ok: true, detail: `ai ${version}` } : { ok: false, detail: `not installed for ai ${version}` }),
    command: () =>
      [
        // A name that is not installed is no reason to stop: the removal is a cleanup.
        `(npx -y skills remove -g -y -a ${agents} ${RETIRED_SKILLS.join(" ")} || true)`,
        ...(standaloneRepo ? [] : [`npx -y skills add https://github.com/entireio/skills -g -y -a ${agents} --skill '*'`]),
      ].join(" && "),
    after: () => stamp(key, value),
  });
}

const brainPath = () => read("entire", ["brain", "path", repo]).trim().split("\n").pop() ?? "";
const workspaces = () => read("entire", ["brain", "workspace", "list", "--json"]);
if (!standaloneRepo) {
steps.push({
  title: "Entire Brain for this repository",
  required: true,
  check: () => {
    const where = brainPath();
    return where && exists(where) ? { ok: true, detail: "" } : { ok: false, detail: "not set up" };
  },
  command: () => `entire brain setup ${BACKFILL ? "" : "--no-backfill --no-daemon "}${JSON.stringify(repo)}`,
});
// The checkouts the mountaya Brain workspace holds, as Brain records them. `workspace list` prints
// each workspace's name and its count alone, so it cannot say whether this one is among them.
function workspaceMembers() {
  const root = process.env.ENTIRE_PLUGIN_DIR ?? path.join(process.env.XDG_DATA_HOME ?? path.join(process.env.HOME ?? "", ".local/share"), "entire/plugins");
  try {
    return JSON.parse(fs.readFileSync(path.join(root, "data/brain/workspaces/mountaya/workspace.json"), "utf8")).repos ?? [];
  } catch {
    return [];
  }
}
// Entire pushes a repository's sessions with its commits, and a clone with no origin on Entire has
// nowhere to push either. Creating the repository is the person's, so this step only says how.
if (git) {
  steps.push({
    title: "This repository's origin on Entire",
    required: true,
    check: () => {
      const url = read("git", ["remote", "get-url", "origin"]).trim();
      if (/\/et\/[\w.-]+\/[\w.-]+/.test(url)) return { ok: true, detail: "" };
      return {
        ok: false,
        detail: `${/^[\w+.-]+:\/\/|@/.test(url) ? `origin is ${url}` : "no origin"}: create the repository with \`entire repo create ${name} --project ${path.basename(baseline.forge.project)}\`, then make it this clone's origin (\`entire repo remote add\`)`,
      };
    },
  });
}
steps.push({
  title: "This repository in the mountaya Brain workspace",
  required: true,
  check: () => (workspaceMembers().some((member) => member.local_path_hint === repo) ? { ok: true, detail: "" } : { ok: false, detail: "not in it" }),
  command: () =>
    `${/"mountaya"|\bmountaya\b/.test(workspaces()) ? "" : "entire brain workspace create mountaya && "}entire brain workspace add mountaya ${JSON.stringify(repo)}`,
});
}

// Every tool a repository's commands run is pinned in its mise.toml: the toolchain
// step installs them all.
const miseFile = path.join(repo, "mise.toml");
const pinned = exists(miseFile);
const pins = (pattern) => pinned && pattern.test(fs.readFileSync(miseFile, "utf8"));

// What the install needs that only a person holds, in the gitignored file the manifest names
// (`installEnvFile`, `installEnv`): a licensed package's key, for one. It comes before the
// toolchain, whose install reads it: a package's install script reads its environment, and
// npm never reads a file.
const envFileName = manifest.installEnvFile ?? "";
const envFile = path.join(repo, envFileName);
const installValues = () =>
  envFileName && exists(envFile)
    ? Object.fromEntries(
        fs
          .readFileSync(envFile, "utf8")
          .split("\n")
          .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
          .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1).replace(/^"|"$/g, "")]),
      )
    : {};
if (envFileName) {
  const names = manifest.installEnv ?? [];
  const ignored = () => !git || spawnSync("git", ["-C", repo, "check-ignore", "-q", envFileName]).status === 0;
  steps.push({
    title: `What the install needs (${envFileName})`,
    // The install itself stops, naming the key, when a package needs one that is empty.
    required: false,
    check: () => {
      if (!ignored()) return { ok: false, detail: `.gitignore does not ignore ${envFileName}, so it is never written` };
      if (!exists(envFile)) return { ok: false, detail: `missing: ${names.join(", ")}` };
      const empty = names.filter((key) => !installValues()[key]);
      return empty.length === 0 ? { ok: true, detail: "" } : { ok: false, detail: `fill in ${empty.join(", ")}` };
    },
    action: () => {
      if (!ignored()) return;
      const current = installValues();
      const lines = [
        ...(exists(envFile) ? [] : ["# What the install needs. Gitignored: never commit it.", ""]),
        ...names.filter((key) => !(key in current)).map((key) => `${key}=`),
      ];
      if (lines.length > 0) fs.appendFileSync(envFile, `${lines.join("\n")}\n`);
    },
  });
}

// mise installs the toolchain mise.toml pins: the git hooks run every step on it,
// and so does the toolchain step below.
if (pinned) {
  steps.push({
    title: "mise, which installs the toolchain mise.toml pins",
    required: true,
    check: () => (has("mise") ? { ok: true, detail: "" } : { ok: false, detail: "not installed" }),
    command: () => (has("brew") ? "brew install mise" : "curl https://mise.run | sh"),
  });
  steps.push({
    title: "Optional: mise activated in your shell",
    required: false,
    check: () =>
      process.env.MISE_SHELL
        ? { ok: true, detail: "" }
        : { ok: false, detail: 'add `eval "$(mise activate zsh)"` (or bash, fish) to your shell profile, so `node` and the rest are the pinned ones' },
  });
}

// The toolchain runs again when its commands or what it installs from change.
const LOCKFILES = ["package-lock.json", "frontend/package-lock.json", "go.sum", "backend/go.work.sum", "mise.toml", "Package.resolved", "gradle/libs.versions.toml"];
const toolchain = [
  ...(pinned ? ["mise install"] : []),
  ...((manifest.setup ?? []).length > 0 ? [pinned ? `mise exec -- sh -c ${sq(manifest.setup.join(" && "))}` : manifest.setup.join(" && ")] : []),
];
if (toolchain.length > 0) {
  const value = () =>
    hash(JSON.stringify(toolchain), ...LOCKFILES.filter((file) => exists(path.join(repo, file))).map((file) => fs.readFileSync(path.join(repo, file))));
  steps.push({
    title: "Toolchain and dependencies",
    required: true,
    check: () => (stamped("toolchain", value()) ? { ok: true, detail: "up to date" } : { ok: false, detail: "not installed for these lockfiles" }),
    command: () => toolchain.join(" && "),
    // The values the install env file holds, for an install that needs one.
    env: () => Object.fromEntries(Object.entries(installValues()).filter(([key, value]) => value !== "" && (manifest.installEnv ?? []).includes(key))),
    after: () => stamp("toolchain", value()),
  });
}

// What this repository adds to its setup, from its manifest: a tool's credentials, for one.
// Each runs on the pinned toolchain and counts as done once its check prints something.
for (const item of manifest.setupChecks ?? []) {
  const done = () => {
    const result = spawnSync("mise", ["exec", "--", "sh", "-c", item.check], { encoding: "utf8", cwd: repo });
    return result.status === 0 && result.stdout.trim() !== "";
  };
  steps.push({
    title: item.title,
    required: false,
    check: () => (done() ? { ok: true, detail: "" } : { ok: false, detail: item.missing }),
    command: () => (has("mise") ? `mise exec -- ${item.fix}` : null),
  });
}

for (const tool of baseline.tools.filter((tool) => !tool.required)) {
  steps.push({
    title: `Optional: ${tool.name}`,
    required: false,
    check: () =>
      (tool.name === "context-mode" ? /context-mode/.test(read("claude", ["plugin", "marketplace", "list"])) : has(tool.name))
        ? { ok: true, detail: "" }
        : { ok: false, detail: `not installed (${tool.install})` },
  });
}

// --- Run ---------------------------------------------------------------------------

console.log(paint("1", `${name}: ${CHECK ? "checking" : "setting up"} with mountaya/ai ${version}`));
let failed = 0;
let changed = false;
for (const step of steps) {
  let result = step.check();
  let proposed = null;
  if (!result.ok && (step.command || step.action)) {
    const command = step.command?.() ?? null;
    if (CHECK) {
      proposed = command;
    } else if (await ask(`${step.title}: ${result.detail}. ${command ? `Run \`${command}\`?` : "Fix it?"}`)) {
      const done = step.action ? (step.action(), true) : command ? run(command, step.env?.()) : false;
      if (done) {
        step.after?.();
        changed = true;
      }
      result = step.check();
    }
  }
  const mark = result.ok ? paint("32", "✓") : step.required ? paint("31", "✗") : paint("33", "!");
  console.log(`${mark} ${step.title}${result.detail ? `: ${result.detail}` : ""}`);
  if (proposed) console.log(paint("2", `    would run: ${proposed}`));
  if (!result.ok && step.required) failed += 1;
}
prompt?.close();

// Entire's commands rewrite the files they share with the generator: `entire enable` and
// `entire agent add` the agent settings, `entire brain setup` its guide into AGENTS.md and
// CLAUDE.md. Rendered back once every step ran, so no step after the last render leaves drift.
if (changed) spawnSync("node", [path.join(AI, "scripts/apply.mjs"), repo], { stdio: "ignore" });

const check = spawnSync("node", [path.join(AI, "scripts/apply.mjs"), "--check", repo], { encoding: "utf8" });
const problems = `${check.stdout}${check.stderr}`
  .split("\n")
  .filter((line) => /^(error|drift):/.test(line));
if (problems.length > 0) {
  console.log(paint("31", "✗ The agent setup this repository renders:"));
  for (const line of problems) console.log(`  ${line}`);
  failed += 1;
} else {
  console.log(`${paint("32", "✓")} The agent setup matches .agents/manifest.json`);
}

if (failed > 0) {
  console.log(CHECK ? `\n${failed} step(s) missing: run \`sh .agents/setup\` to do them.` : `\n${failed} step(s) still missing.`);
  process.exit(1);
}
console.log(`\n${name} is set up.`);
