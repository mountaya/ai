#!/usr/bin/env node
// Builds everything in this repository that is derived from something else.
//
// Sources (edit these):
//   VERSION                 the one version every manifest carries
//   skills/                 product skills, plus skills/_shared/
//   plugins/                engineering plugins (hooks only: mountaya-core, mountaya-dart)
//   conventions/            the language conventions, which scripts/apply.mjs renders into the
//                           repositories whose manifest names them; nothing here derives from them
//   mcp/servers.json        the MCP catalog
//   workspace/product.json  the product plugin's metadata
//   workspace/baseline.json where this repository lives (`forge`)
//
// Outputs (never edit these):
//   skills/*/**/*.md             the shared policy block and MCP config blocks
//   skills/*/scripts/_mountaya_http.py
//   plugins/*/.claude-plugin/plugin.json   version, homepage, repository
//   providers/{claude,cursor,codex}/plugin/
//   .claude-plugin/, .cursor-plugin/, .codex-plugin/ marketplace.json
//   gemini-extension.json
//
// Usage: node scripts/sync.mjs [--check]   (--check writes nothing, exits 1 on drift)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = process.argv.includes("--check");
const at = (...parts) => path.join(ROOT, ...parts);
const read = (...parts) => fs.readFileSync(at(...parts), "utf8");
const readJson = (...parts) => JSON.parse(read(...parts));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const dirs = (...parts) =>
  fs
    .readdirSync(at(...parts), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
    .map((entry) => entry.name)
    .sort();

const version = read("VERSION").trim();
const product = readJson("workspace/product.json");
// Every manifest names this repository by its public mirror on GitHub, which a reader of a plugin
// can open: its source lives on Entire, whose pages open for its members alone.
const repository = `${readJson("workspace/baseline.json").forge.githubWeb}/ai`;
const mountaya = readJson("mcp/servers.json").servers.mountaya;
const drift = [];
const malformed = [];

const unknownFlags = process.argv.slice(2).filter((arg) => arg !== "--check");
if (unknownFlags.length > 0) {
  console.error(`unknown argument: ${unknownFlags.join(" ")}`);
  process.exit(2);
}

function emit(relative, content) {
  const file = at(relative);
  const current = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const next = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (current?.equals(next)) return;
  if (CHECK) {
    drift.push(relative);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
  console.log(`wrote ${relative}`);
}

// --- 1. Shared blocks inside the product skills ---------------------------------

// Documentation shows placeholder keys, never an environment reference: a reader
// copies the block into a client that may not expand one.
const MCP_BLOCKS = {
  "claude-code": () =>
    [
      "```bash",
      // Name and URL come first: --header is variadic and swallows whatever follows it.
      `claude mcp add --transport http mountaya ${mountaya.url} \\`,
      ...Object.entries(mountaya.placeholders).map(
        ([header, value], index, all) => `  --header "${header}: ${value}"${index < all.length - 1 ? " \\" : ""}`,
      ),
      "```",
    ].join("\n"),
  cursor: () => fenced({ mcpServers: { mountaya: { url: mountaya.url } } }),
  vscode: () => fenced({ servers: { mountaya: { type: "http", url: mountaya.url } } }),
  "vscode-key-pair": () => fenced({ servers: { mountaya: { type: "http", url: mountaya.url, headers: mountaya.placeholders } } }),
};

function fenced(value) {
  return ["```json", JSON.stringify(value, null, 2), "```"].join("\n");
}

const count = (text, needle) => text.split(needle).length - 1;

function stamp(text, name, body, file) {
  const begin = `<!-- ${name}:begin -->`;
  const end = `<!-- ${name}:end -->`;
  const begins = count(text, begin);
  const ends = count(text, end);
  if (begins === 0 && ends === 0) return text;
  const start = text.indexOf(begin);
  const stop = text.indexOf(end);
  if (begins !== 1 || ends !== 1 || stop < start) {
    malformed.push(`${file}: the "${name}" markers must be exactly one begin followed by one end`);
    return text;
  }
  return `${text.slice(0, start)}${begin}\n${body.trim()}\n${text.slice(stop)}`;
}

// A marker this script does not know (a typo, a lost space) would otherwise be
// read as "nothing to stamp" and its block would silently stop being updated.
function unknownMarkers(text, file) {
  const known = new Set(["shared:agent-usage-policy", ...Object.keys(MCP_BLOCKS).map((name) => `mcp-config:${name}`)]);
  for (const [, marker] of text.matchAll(/<!--\s*((?:shared|mcp-config):[\w-]+?):(?:begin|end)\s*-->/g)) {
    if (!known.has(marker)) malformed.push(`${file}: unknown marker "${marker}"`);
  }
  for (const [raw] of text.matchAll(/<!--\s*(?:shared|mcp-config):[^>]*-->/g)) {
    if (!/^<!-- (?:shared|mcp-config):[\w-]+:(?:begin|end) -->$/.test(raw)) malformed.push(`${file}: malformed marker ${raw}`);
  }
}

const policy = read("skills/_shared/agent-usage-policy.md");
const helper = fs.readFileSync(at("skills/_shared/mountaya_http.py"));
const skills = dirs("skills");

for (const skill of skills) {
  const documents = ["SKILL.md", ...(fs.existsSync(at("skills", skill, "references")) ? fs.readdirSync(at("skills", skill, "references")).map((file) => `references/${file}`) : [])];
  for (const document of documents.filter((file) => file.endsWith(".md"))) {
    let text = read("skills", skill, document);
    const file = `skills/${skill}/${document}`;
    unknownMarkers(text, file);
    text = stamp(text, "shared:agent-usage-policy", policy, file);
    for (const [name, render] of Object.entries(MCP_BLOCKS)) text = stamp(text, `mcp-config:${name}`, render(), file);
    emit(`skills/${skill}/${document}`, text);
  }
  if (fs.existsSync(at("skills", skill, "scripts"))) emit(`skills/${skill}/scripts/_mountaya_http.py`, helper);
}

// --- 2. Engineering plugin manifests --------------------------------------------

const plugins = dirs("plugins").map((name) => {
  const relative = `plugins/${name}/.claude-plugin/plugin.json`;
  const { repository: _repository, ...manifest } = readJson(relative);
  const next = {
    ...manifest,
    version,
    homepage: product.homepage,
    repository,
  };
  emit(relative, json(next));
  return next;
});

// --- 3. Provider plugins: one self-contained copy of the product skills each ----

function tree(dir, prefix = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".DS_Store" || entry.name === "__pycache__") return [];
    const relative = path.join(prefix, entry.name);
    return entry.isDirectory() ? tree(path.join(dir, entry.name), relative) : [relative];
  });
}

function mirror(target) {
  const expected = new Map();
  for (const skill of skills) {
    for (const file of tree(at("skills", skill))) {
      expected.set(path.join(skill, file), fs.readFileSync(at("skills", skill, file)));
    }
  }
  const actual = fs.existsSync(at(target)) ? tree(at(target)) : [];
  for (const stale of actual.filter((file) => !expected.has(file))) {
    if (CHECK) drift.push(`${target}/${stale} (stale)`);
    else fs.rmSync(at(target, stale));
  }
  for (const [file, content] of expected) emit(`${target}/${file}`, content);
}

const base = {
  name: product.name,
  version,
  description: product.description,
  author: product.author,
  homepage: product.homepage,
  repository,
  license: product.license,
  keywords: product.keywords,
};

const providers = {
  claude: {
    manifest: ".claude-plugin/plugin.json",
    body: { $schema: "https://json.schemastore.org/claude-code-plugin-manifest.json", displayName: product.displayName, ...base },
    mcpFile: ".mcp.json",
    // Claude Code authenticates with the key pair: its OAuth flow for custom
    // servers is not dependable, and a header pair works unattended.
    mcp: { mcpServers: { mountaya: { type: "http", url: mountaya.url, headers: mountaya.headers } } },
  },
  cursor: {
    manifest: ".cursor-plugin/plugin.json",
    body: base,
    mcpFile: "mcp.json",
    mcp: { mcpServers: { mountaya: { url: mountaya.url } } },
  },
  codex: {
    manifest: ".codex-plugin/plugin.json",
    body: {
      ...base,
      skills: "./skills/",
      mcpServers: "./.mcp.json",
      interface: {
        displayName: product.displayName,
        shortDescription: product.shortDescription,
        longDescription: product.description,
        category: "Developer Tools",
        websiteURL: "https://www.mountaya.com",
      },
    },
    mcpFile: ".mcp.json",
    mcp: { mcpServers: { mountaya: { url: mountaya.url } } },
  },
};

for (const [name, provider] of Object.entries(providers)) {
  const root = `providers/${name}/plugin`;
  emit(`${root}/${provider.manifest}`, json(provider.body));
  emit(`${root}/${provider.mcpFile}`, json(provider.mcp));
  mirror(`${root}/skills`);
}

// --- 4. Marketplaces and the Gemini extension -----------------------------------

const owner = { name: "Mountaya", email: "engineering@mountaya.com", url: "https://www.mountaya.com" };
const entry = (name, source, description, extra = {}) => ({ name, source, description, version, ...extra });
// Codex requires an install policy and a category on every entry.
const codexExtra = { policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, category: "Developer Tools" };

emit(
  ".claude-plugin/marketplace.json",
  json({
    $schema: "https://json.schemastore.org/claude-code-plugin-marketplace.json",
    name: "mountaya",
    owner,
    metadata: { description: "Mountaya's product plugin and the engineering conventions its repositories share", version },
    plugins: [
      entry(product.name, "./providers/claude/plugin", product.description, { category: product.category, keywords: product.keywords }),
      ...plugins.map((plugin) =>
        entry(plugin.name, `./plugins/${plugin.name}`, plugin.description, { category: "development", keywords: plugin.keywords }),
      ),
    ],
  }),
);

for (const name of ["cursor", "codex"]) {
  emit(
    `.${name}-plugin/marketplace.json`,
    json({
      name: "mountaya",
      owner,
      plugins: [entry(product.name, `./providers/${name}/plugin`, product.description, name === "codex" ? codexExtra : {})],
    }),
  );
}

emit(
  "gemini-extension.json",
  json({ name: product.name, version, mcpServers: { mountaya: { httpUrl: mountaya.url, oauth: { enabled: true } } } }),
);

for (const problem of malformed) console.error(`error: ${problem}`);
for (const file of drift) console.error(`drift: ${file}`);
if (drift.length > 0) console.error("\nRun `node scripts/sync.mjs` and commit the result.");
process.exit(drift.length > 0 || malformed.length > 0 ? 1 : 0);
