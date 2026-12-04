#!/usr/bin/env node
// Checks every skill and manifest in this repository. Exits 1 on the first run
// that finds a problem, after listing all of them.
//
// Usage: node scripts/validate.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (...parts) => path.join(ROOT, ...parts);
const errors = [];
const fail = (file, message) => errors.push(`${file}: ${message}`);

// Names the website retired. A product skill that still uses one is describing a
// product that no longer exists under that name.
const RETIRED = ["Outdoor Intelligence", "Outdoor Tiles", "Outdoor Map SDKs", "Map Embedding"];
// Every Mountaya repository lives on Entire but the open-source libraries the
// baseline's `forge.github` names. A GitHub link to any other one is dead, but a
// mirror's (`forge.mirrors`) web address, where a public repository is read and a
// package manager installs it from. One under the organisation's former name
// (`forge.githubFormer`) is flagged wherever it points: GitHub redirects it only until
// another account takes it. A link to a page on Entire is flagged too: Entire's
// repositories are private, and its pages open for their members alone.
const FORGE = JSON.parse(fs.readFileSync(at("workspace/baseline.json"), "utf8")).forge;
const organisation = (web) => new URL(web).pathname.replace(/^\/+|\/+$/g, "");
const [GITHUB_ORG, GITHUB_FORMER_ORG] = [FORGE.githubWeb, FORGE.githubFormer].map(organisation);
// What is wrong with each GitHub address and each Entire link the text holds, one message each.
function forgeFindings(text) {
  const entire = [...text.matchAll(/entire\.com\/et\/[\w./-]*/g)].map(
    ([link]) => `links ${link}, a page on Entire that only the repository's members can open: name a public repository by its mirror, ${FORGE.githubWeb}/<repo>`,
  );
  return entire.concat([...text.matchAll(new RegExp(`github\\.com([/:])(${GITHUB_ORG}|${GITHUB_FORMER_ORG})/([\\w.-]+)`, "g"))]
    .map(([, separator, org, raw]) => [separator, org, raw.replace(/\.git$/, "").replace(/\.$/, "")])
    .flatMap(([separator, org, name]) => {
      if (!FORGE.github.includes(name) && !(separator === "/" && FORGE.mirrors.includes(name))) {
        return [`names github.com${separator}${org}/${name}, which lives on Entire, as ${FORGE.project}/${name}, and has no mirror there`];
      }
      if (org === GITHUB_FORMER_ORG) {
        return [`names github.com${separator}${org}/${name}, under the GitHub organisation's former name: name github.com${separator}${GITHUB_ORG}/${name}`];
      }
      return [];
    }));
}
// The Tile API's layer catalog is /v1/tile-layers, under `tiles`. /v1/layers is the
// Map Studio API's, under `publishing`, so the Tile API's host never answers it,
// and the Tile API skill naming the bare path sends a `tiles`-only key to a 403.
const DEAD_ADDRESSES = ["tiles.mountaya.com/v1/layers"];
const TILE_API_SKILL = `${path.sep}mountaya-tile-api${path.sep}`;
const MAP_STUDIO_CATALOG = /(?<!api\.mountaya\.com)`(?:GET )?\/v1\/layers`/;
const PRODUCT_FRONTMATTER = ["name", "description", "allowed-tools"];
// Claims the product stopped making. The hosted embed asks its framing page for a
// session token as it loads, whether or not its `src` carried one, since it cannot
// read that token's expiry, so an ask said to come only to an embed loaded with no
// token leaves an integrator who put one in the `src` without an answer ready. A
// share token reaches the Tile API's catalog as well as the Map Studio API's, so a
// list of the catalogs it reaches that names `/v1/layers` alone leaves one out. Only
// the publishable key has to ride the embed's `src`: the framing page hands the
// session token over at runtime, so a page saying every credential travels in the
// query string has an integrator put a token there and never answer the ask. The
// embed's session script asks `/api/mountaya-embed-session`, a mint without `user_id`,
// so a page sending it to the Embedded Studio's `/api/mountaya-session` hands it a
// member's token, which it refuses. Removing a member stops their connectors at the
// next token refresh, not at once, so a grant said to end with the removal hides the
// token that keeps working until it expires. A saved segment's positions carry
// altitude and the terrain queries take two numbers per position, so a segment fed to
// them as it comes is refused. The export download URLs are bounded per organization
// as well as per address. A token in the embed's `src` is sent until the framing page
// first answers, and the embed then reads everything again with the answer, the base
// map included, so a sentence stopping at that answer leaves a `src` token that expired
// by load time looking fatal. A removal waits at most five seconds on ending the
// person's connector grants, which are tried again until they are, so a grant said to
// end at the next refresh, with nothing more, hides the refresh that still works
// meanwhile, and a removal said never to wait on them hides the five seconds it does.
// The embed rebuilds its map with the framing page's first token where it read
// without that token, and the new map posts `mountaya:ready` again, so a list of the
// ready events stopping at a load that ends in an error leaves out the second one an
// integrator counting them receives. A rule to pass `publishable_key` and
// `session_token` on the `src` is the every-credential claim again, in a list an agent
// is told is critical. A `5xx` answered before anything was written releases the
// idempotency key, so the write sent again under the same key runs, and a trap saying
// the write landed after any `5xx` has an agent read a resource that was never made.
// In key-pair mode the MCP server mints the session when a tool is called and relays a
// refused mint as a tool error, so a key-pair refusal said to answer `402` or `403`
// sends an agent looking for a status the answer never carries. The safety rules cap
// the overlays an embed draws, never its terrains, so a terrain list said to be held
// to an allowlist promises a cap no rule makes. A key-pair refusal's `FORBIDDEN` also
// answers keys of two organizations, and `PAYMENT_REQUIRED` is asked before the scope,
// so a pair said to be refused for lacking `mcp` alone has an agent enable a scope the
// key already holds. A removal ends every grant the person authorized, those made
// again before it is done included, so a removal's account that stops at the token
// kept until it expires, when the person was just told to authorize again, has them
// authorize into a grant about to be ended.
const STALE_CLAIMS = [
  { text: "when it loads with no token", why: "the embed asks its framing page as it loads, a `session_token` in its `src` or not" },
  { text: "when it loads with none", why: "the embed asks its framing page as it loads, a `session_token` in its `src` or not" },
  { text: "(`/v1/layers`, `/v1/activities`)", why: "a share token also reaches the Tile API's `/v1/tile-layers`" },
  { text: "Configuration and credentials travel in the query string", why: "only the publishable key rides the `src`; the framing page hands the session token over with `mountaya:setSessionToken`" },
  { text: "One command in (`mountaya:setItinerary`) and one event out", why: "the embed's public protocol is two commands in and two events out, the session-token pair included" },
  { text: "`/api/mountaya-session` by default", why: "the embed's session script asks `/api/mountaya-embed-session` by default; `/api/mountaya-session` is the Embedded Studio's, whose tokens name a member" },
  { text: "that person authorized, in every organization.", why: "the grant ends from the next token refresh: a token already issued keeps working until it expires" },
  { text: "Feed `segments[].geometry` into", why: "terrainProfile and analyzeGeometry take [longitude, latitude] positions, and a saved segment's carry altitude" },
  { text: "| 60 downloads a minute from one address |", why: "the export download URLs are also bounded at 6,000 a minute across one organization's" },
  { text: "is sent only until the page first answers.", why: "the embed reads everything again once the page first answers, the base map included, so a `src` token that expired by load time blanks it only until then" },
  { text: "in every organization, from its next token refresh:", why: "a removal waits at most five seconds on ending the grants, which are tried again until they are, so a refresh still works until then" },
  { text: "which the removal never waits on", why: "a removal waits at most five seconds on ending the grants, which are tried again until they are" },
  { text: "and when a load ends in an error.", why: "the embed posts `mountaya:ready` once more when it rebuilds its map with the framing page's first session token" },
  { text: "`publishable_key` and `session_token` on the `src`", why: "only the publishable key and the configuration ride the `src`; the session script hands the session token over with `mountaya:setSessionToken`, and a `src` token never replaces it" },
  { text: "or under a new key after a `5xx`. The write landed", why: "a `5xx` answered before anything was written releases the key, so the same key runs the write again; only the `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE` says the write landed" },
  { text: "in such an organization answers `402`, not `403`", why: "in key-pair mode the MCP server relays a refused mint as a tool error: `PAYMENT_REQUIRED`, not `FORBIDDEN`" },
  { text: "terrain lists are held to", why: "no safety rule caps an embed's terrains; the overlay list alone is held to `with_overlays`" },
  { text: "whose key lacks the `mcp` scope is refused when the server mints the session", why: "a refused key pair is a tool error, and `FORBIDDEN` also means keys of two organizations, while `PAYMENT_REQUIRED` is asked before the scope" },
  { text: "if they are invited back before then. Removing `mcp`", why: "a connector the person authorizes again before the removal has ended their grants, for another organization or for the one they left once invited back, is ended with them, and they authorize it once more" },
];

function staleClaimsIn(text) {
  return STALE_CLAIMS.filter((claim) => text.includes(claim.text));
}

// The MCP server answers a token it could not check for a moment `503` with
// `Retry-After`, as it answers a rate-limited exchange `429`, and neither is a broken
// connection. A file telling a client to wait out the `429` rather than reconnect,
// without saying the same of the `503`, has an assistant reconnect on a deploy.
const STAY_CONNECTED = /never reconnect|without reconnecting|do not reconnect/i;
function waitsOutA429ButNotA503(text) {
  return STAY_CONNECTED.test(text) && text.includes("`429") && !text.includes("`503");
}

// The base map (a terrain's style, its sources' tiles, sprites and glyphs, and the
// elevation raster) is recorded under the resource type `terrain` and never counted,
// on every surface, the hosted embed's included. A line counting the embed's
// `embedding` tiles without naming that exception has an integrator size an
// agreement on every base-map tile of every page view. A paragraph, a bullet and a
// table row are each one line.
const COUNTED = /\bcount(?:s|ed)?\b/;
function embedCountsLeavingOutTheBaseMap(text) {
  return text
    .split("\n")
    .filter((line) => line.includes("`embedding`") && COUNTED.test(line) && !line.includes("`terrain`"));
}

// A session token minted without `user_id` is held per client IP address exactly as
// a key sent without one is, on the Tile API and on Map Studio API reads. A sentence
// stating a per-address bound for "a key sent without a session token" alone leaves
// the `address` 429 a nameless token meets unexplained, so the token has to be named
// right after it. A table row is one sentence until its first full stop.
const ADDRESS_BOUND = /client(?:'s)? IP address|per address|visitor address/i;
const NAMELESS_TOKEN_NEXT = /^,? or with one minted without `user_id`/;
function addressBoundsLeavingOutANamelessToken(text) {
  return text
    .split(/\n|(?<=\.)\s+/)
    .filter((sentence) => ADDRESS_BOUND.test(sentence))
    .filter((sentence) =>
      sentence
        .split("without a session token")
        .slice(1)
        .some((rest) => !NAMELESS_TOKEN_NEXT.test(rest)),
    );
}

function walk(dir, match, found = []) {
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, match, found);
    else if (match(entry.name)) found.push(file);
  }
  return found;
}

// The frontmatter is read by a YAML parser, js-yaml, as the skills CLI and every agent read it,
// so a skill a parser cannot read, or reads otherwise than its author wrote it, fails here
// rather than being skipped wherever it is installed: a folded description whose first line is
// indented deeper than the next ends there, and the line after it is no field. It is the one
// dependency of this repository, which `npm ci` installs and `sh .agents/setup` runs. Another
// repository runs this file too (platform's gate), from a checkout of this one that its CI
// made and installed nothing in, so the command to run is named from where it was run.
let yaml;
try {
  yaml = await import("js-yaml");
} catch {
  const here = path.relative(process.cwd(), ROOT) || ".";
  console.error(`validate: js-yaml is not installed in ${here}, and the skills' frontmatter is read with it. Run \`npm ci --prefix ${here}\`.`);
  process.exit(1);
}

// Answers `{ fields }`, the frontmatter as a YAML parser reads it, or `{ invalid }`, why no
// parser reads it as its author meant, or null where the file has none.
function frontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) return null;
  for (const line of match[1].split("\n")) {
    const top = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    // A plain scalar holding " #" ends there, the rest read as a comment, and one holding ": "
    // is no scalar at all: such a value has to be folded or quoted.
    if (top && !/^(>-?|\||["'].*["'])?$/.test(top[2]) && /: | #/.test(top[2])) {
      return { invalid: `field "${top[1]}" is a plain value containing ": " or " #": fold it with >-` };
    }
  }
  let fields;
  try {
    fields = yaml.load(match[1], { schema: yaml.CORE_SCHEMA });
  } catch (error) {
    const reason = (error.reason ?? error.message).split("\n")[0];
    const where = error.mark ? ` (frontmatter line ${error.mark.line + 1})` : "";
    return { invalid: `the frontmatter is not YAML a parser reads, so the skill is skipped wherever it is installed: ${reason}${where}` };
  }
  if (fields === null || typeof fields !== "object" || Array.isArray(fields)) return { invalid: "the frontmatter is not a mapping of fields" };
  for (const key of ["name", "description"]) {
    if (key in fields && typeof fields[key] !== "string") return { invalid: `field "${key}" is not a string` };
  }
  return { fields };
}

// The control for the parser: the frontmatter that shipped with its folded description's first
// line indented deeper than the next fails it, and its correction, and a plain value, pass it.
{
  const shipped = ["---\nname: shipped\ndescription: >-\n    A first line indented four spaces,\n  and a second indented two. Use when testing.\n---\n"];
  const through = [
    "---\nname: corrected\ndescription: >-\n  A first line indented two spaces,\n  and a second indented two. Use when testing.\n---\n",
    "---\nname: plain\ndescription: One plain line. Use when testing.\nmetadata:\n  version: \"1.1.0\"\n---\n",
  ];
  const missed = shipped.filter((text) => !frontmatter(text)?.invalid);
  const flagged = through.filter((text) => !frontmatter(text)?.fields);
  if (missed.length > 0 || flagged.length > 0) {
    fail("scripts/validate.mjs", `the frontmatter parser misses ${missed.length} shipped frontmatter(s) and refuses ${flagged.length} correct one(s)`);
  }
}

function checkSkill(file, { product }) {
  const relative = path.relative(ROOT, file);
  const text = fs.readFileSync(file, "utf8");
  const read = frontmatter(text);
  if (!read) return fail(relative, "no frontmatter");
  if (read.invalid) return fail(relative, read.invalid);
  const { fields } = read;
  const dir = path.basename(path.dirname(file));
  if (fields.name !== dir) fail(relative, `name "${fields.name}" does not match its directory "${dir}"`);
  const length = (fields.description ?? "").length;
  if (length < 80 || length > 1024) fail(relative, `description is ${length} characters, expected 80 to 1024`);
  if (!/\b(use|triggers? on)\b/i.test(fields.description ?? "")) fail(relative, "description does not say when to use the skill");
  // An engineering skill sits beside others that cover nearby ground, so it says where it stops.
  if (!product && !/\bSKIP\b/.test(fields.description ?? "")) fail(relative, "description has no SKIP clause saying when another skill, or none, applies instead");
  if (product) {
    for (const key of Object.keys(fields)) {
      if (!PRODUCT_FRONTMATTER.includes(key)) fail(relative, `frontmatter field "${key}" is not allowed in a product skill`);
    }
  }
}

// Products are always named in one order, the order of workspace/product.json.
// A line that names two of them, and a table or list whose rows each lead with
// one, must follow it. A skill directory counts as each product it covers: every SDK's skill
// covers SDKs & Elements, and the TypeScript one Embedded Studio too.
const PRODUCTS = JSON.parse(fs.readFileSync(at("workspace/product.json"), "utf8")).products;
for (const product of PRODUCTS) {
  for (const skill of product.skills ?? []) {
    if (!fs.existsSync(at("skills", skill, "SKILL.md"))) fail("workspace/product.json", `${product.name} names the skill ${skill}, which skills/ does not hold`);
  }
}
const PRODUCT_TERMS = PRODUCTS.flatMap((product, rank) => [
  { regex: new RegExp(product.name.replace(/[.*+?^${}()|[\]\\&]/g, (c) => (c === "&" ? "&" : `\\${c}`)).replace(/ /g, "\\s+"), "g"), rank },
  ...(product.name === "MCP Server" ? [{ regex: /\bMCP server\b/g, rank }] : []),
  ...(product.skills ?? []).map((skill) => ({ regex: new RegExp(`\\b${skill}\\b`, "g"), rank })),
]);

function productRanks(line) {
  const found = [];
  for (const term of PRODUCT_TERMS) {
    for (const match of line.matchAll(term.regex)) found.push({ index: match.index, rank: term.rank });
  }
  // A product named twice in one line counts once, where it first appears.
  const seen = new Set();
  return found
    .sort((left, right) => left.index - right.index)
    .map((entry) => entry.rank)
    .filter((rank) => !seen.has(rank) && seen.add(rank));
}

const ORDER = PRODUCTS.map((product) => product.name).join(" > ");
function checkProductOrder(file) {
  const relative = path.relative(ROOT, file);
  let fenced = false;
  let block = [];
  const flush = () => {
    const leads = block.filter((entry) => entry.rank !== undefined);
    for (let index = 1; index < leads.length; index += 1) {
      if (leads[index].rank < leads[index - 1].rank) {
        fail(`${relative}:${leads[index].line}`, `this row's product comes before the previous row's; the order is ${ORDER}`);
        break;
      }
    }
    block = [];
  };
  // Prose is checked by logical line: a wrapped paragraph or list item is one
  // statement, and a list split across two physical lines is still one list.
  const logical = [];
  fs.readFileSync(file, "utf8").split("\n").forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      logical.push({ text: "", index });
      return;
    }
    if (fenced) return;
    const starts = /^\s*(\||[-*] |\d+\. |#|---)/.test(line) || /^[\w-]+:/.test(line) || line.trim() === "";
    const previous = logical.at(-1);
    if (!starts && previous && previous.text.trim() !== "" && !previous.text.trimStart().startsWith("|") && !previous.text.trimStart().startsWith("#")) {
      previous.text += ` ${line.trim()}`;
    } else {
      logical.push({ text: line, index });
    }
  });
  logical.forEach(({ text: line, index }) => {
    const ranks = productRanks(line);
    for (let position = 1; position < ranks.length; position += 1) {
      if (ranks[position] < ranks[position - 1]) {
        fail(`${relative}:${index + 1}`, `names products out of order; the order is ${ORDER}`);
        break;
      }
    }
    // In a table or a list, a row is ordered by what it leads with: a table's
    // first cell, or a list item's label (up to its first colon or full stop).
    // A list of rules that each happen to mention a product is not a product list.
    if (/^\s*(\||[-*] |\d+\. )/.test(line)) {
      const lead = line.trimStart().startsWith("|") ? line.split("|")[1] : line.split(/[:.](?:\s|$)/)[0];
      block.push({ line: index + 1, rank: productRanks(lead)[0] });
    }
    else flush();
  });
  flush();
}

function checkProse(file) {
  checkProductOrder(file);
  const relative = path.relative(ROOT, file);
  const text = fs.readFileSync(file, "utf8");
  for (const finding of new Set(forgeFindings(text))) fail(relative, finding);
  for (const name of RETIRED) {
    if (text.includes(name)) fail(relative, `uses the retired name "${name}"`);
  }
  for (const address of DEAD_ADDRESSES) {
    if (text.includes(address)) fail(relative, `names ${address}, which no Mountaya API serves`);
  }
  for (const claim of staleClaimsIn(text)) {
    fail(relative, `says "${claim.text}", which no longer holds: ${claim.why}`);
  }
  if (file.includes(TILE_API_SKILL) && MAP_STUDIO_CATALOG.test(text)) {
    fail(relative, "names the Map Studio API's /v1/layers as the Tile API's catalog, which is /v1/tile-layers");
  }
  for (const sentence of addressBoundsLeavingOutANamelessToken(text)) {
    fail(relative, `holds "a key without a session token" per client IP address without naming the token minted without user_id that is held the same way: "${sentence.slice(0, 160)}"`);
  }
  for (const line of embedCountsLeavingOutTheBaseMap(text)) {
    fail(relative, `counts the hosted embed's \`embedding\` tiles without naming the base map, recorded under \`terrain\` and never counted: "${line.slice(0, 160)}"`);
  }
  if (waitsOutA429ButNotA503(text)) {
    fail(relative, "tells a client to wait out a `429` rather than reconnect without saying the same of the `503` the MCP server answers a token it could not check");
  }
  for (const [, target] of text.matchAll(/\]\((?!https?:|mailto:|#)([^)\s]+)\)/g)) {
    const resolved = path.resolve(path.dirname(file), target.split("#")[0]);
    if (!fs.existsSync(resolved)) fail(relative, `link to missing file ${target}`);
  }
}

// The control for the forge rule: a GitHub link or clone of a repository with no
// mirror fails it, and so do an Entire link, a mirror cloned over SSH and any address
// under the organisation's former name; the libraries still on GitHub, a mirror's web
// address and the bare organization pass it.
{
  // Spelled in two halves, so apply.mjs's forge check never reads these as links.
  const org = "github.com/" + GITHUB_ORG;
  const former = "github.com/" + GITHUB_FORMER_ORG;
  const shipped = [
    `The marketing site's source: https://${org}/website`,
    // Spelled in two halves as well, so the Entire link is this fixture's alone.
    "The schema source: https://entire" + ".com/et/mountaya/schemas (`graphql/data/`)",
    `git clone git@${org.replace("/", ":")}/sdk-typescript.git`,
    `git clone git@${org.replace("/", ":")}/sdk-swift.git`,
    `.package(url: "https://${former}/sdk-swift", from: "0.1.0")`,
    `https://${former}/helix.go`,
  ];
  const through = [
    `The contract's \`$ref\`s point at https://raw.githubusercontent.com/${GITHUB_ORG}/helix.go/refs/tags/v0.28.0/`,
    `https://${org}/helix.go and https://${org}/helix.go.git`,
    `The versioned contract every surface is generated from: https://${org}/schemas`,
    `Follow https://${org} for the open-source libraries.`,
    `.package(url: "https://${org}/sdk-swift", from: "0.1.0")`,
  ];
  const missed = shipped.filter((line) => forgeFindings(line).length !== 1);
  const flagged = through.filter((line) => forgeFindings(line).length !== 0);
  if (missed.length > 0 || flagged.length > 0) {
    fail("scripts/validate.mjs", `the forge rule misses ${missed.length} shipped line(s) and flags ${flagged.length} correct one(s)`);
  }
}

// The control: the statements that shipped without the nameless token fail the
// per-address rule, and the corrected ones, and a sentence stating no bound per
// address, pass it. Without it a drifted pattern would pass every skill unread.
{
  const shipped = [
    "| `address` | The bound on one client IP address: on the Tile API, for a key sent without a session token, the iframe's included, and for a share token; on both APIs for a `studio-embedded` token minted without `user_id` | Both |",
    "- Before the organization's limit, a key sent without a session token, the hosted embed's included, is held per client IP address to the larger of 120 a minute.",
    "A key sent without a session token, or with one minted without `user_id`, is held per client IP address, and a key without a session token per visitor address.",
  ];
  const through = [
    "A key sent without a session token, or with one minted without `user_id`, is held to the larger of 120 a minute for each client IP address.",
    "for a key sent without a session token or with one minted without `user_id`, the bound on the client's IP address",
    "Sent without a session token, the listing returns the organization's public collections.",
  ];
  const missed = shipped.filter((sentence) => addressBoundsLeavingOutANamelessToken(sentence).length !== 1);
  const flagged = through.filter((sentence) => addressBoundsLeavingOutANamelessToken(sentence).length !== 0);
  if (missed.length > 0 || flagged.length > 0) {
    fail("scripts/validate.mjs", `the nameless-token rule misses ${missed.length} shipped sentence(s) and flags ${flagged.length} correct one(s)`);
  }
}

// The control for the base-map rule: the lines that shipped counting the embed's
// tiles whole fail it, and the corrected ones, and a line naming the surface without
// counting it, pass it.
{
  const shipped = [
    "- **Credential.** `publishable_key=pk_...` with the `publishing` scope. They are recorded as the organization's `embedding` usage and count toward its Tile API limit and allowance as its own clients' tiles do.",
    "Tile usage, `getOrganizationUsageTiles`, is recorded under `api` and `embedding` (the Map Publishing iframe), both counted, and `studio-embedded`, `studio-online` and `share`, none of them counted.",
    "- **Only your own clients and the Map Publishing iframe count.** The iframe's tiles (`embedding`, recorded apart), `api` requests and `mcp` requests count toward the per-minute limits.",
  ];
  const through = [
    "Its overlay and content tiles are recorded as `embedding` usage and count toward the Tile API limit; the base map they are drawn on is recorded under `terrain` and never counted.",
    "- **Naming.** The usage surface the iframe's tiles are recorded under is still `embedding`.",
  ];
  const missed = shipped.filter((line) => embedCountsLeavingOutTheBaseMap(line).length !== 1);
  const flagged = through.filter((line) => embedCountsLeavingOutTheBaseMap(line).length !== 0);
  if (missed.length > 0 || flagged.length > 0) {
    fail("scripts/validate.mjs", `the base-map rule misses ${missed.length} shipped line(s) and flags ${flagged.length} correct one(s)`);
  }
}

// The control for the 503 rule: the paragraphs that shipped waiting out the `429`
// alone fail it, and the corrected ones, and a paragraph telling no one to stay
// connected, pass it.
{
  const shipped = [
    "A `429` with `Retry-After` is not such a failure: the exchange of its token was rate limited, so wait it out and retry, never reconnect.",
    "A `429 Too Many Requests` with `Retry-After` is not one of these. The server answers it when the exchange is rate limited: wait and send the request again, without reconnecting.",
  ];
  const through = [
    "A `429` with `Retry-After` is not such a failure, so never reconnect. Nor is a `503` with `Retry-After`: wait and retry the same way.",
    "A `429` names its wait in `Retry-After`. Reopen a closed stream on `reconnect` with a fresh token.",
  ];
  const missed = shipped.filter((paragraph) => !waitsOutA429ButNotA503(paragraph));
  const flagged = through.filter((paragraph) => waitsOutA429ButNotA503(paragraph));
  if (missed.length > 0 || flagged.length > 0) {
    fail("scripts/validate.mjs", `the 503 rule misses ${missed.length} shipped paragraph(s) and flags ${flagged.length} correct one(s)`);
  }
}

// The control for the stale claims: the lines that shipped making one each meet
// exactly one, and their corrections, and a line naming both embed parameters only to
// reserve their names, meet none.
{
  const shipped = [
    "- *Always pass credentials as query parameters.* `publishable_key` and `session_token` on the `src`. An `X-API-Key` header is never sent by an iframe.",
    "- Sending a write again after a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`, or under a new key after a `5xx`. The write landed: read the resource instead.",
    "In key-pair mode the product is asked before the scope, so a key lacking `mcp` in such an organization answers `402`, not `403`.",
    "Overrides are held to the organization's safety rules exactly as URL parameters are: a capability locked off stays off, and the overlay and terrain lists are held to the allowlists.",
    "A pair that validates but whose key lacks the `mcp` scope is refused when the server mints the session. Enable `mcp` on the key.",
    "A token already issued keeps working until it expires in the member's other organizations, and in the one they left if they are invited back before then. Removing `mcp` from the key only suspends its connections, which come back with the scope.",
  ];
  const through = [
    "- *Always pass the publishable key and the configuration as query parameters.* An `X-API-Key` header is never sent by an iframe. The session token is handed over by the session script with `mountaya:setSessionToken`; a `session_token` on the `src` is only the secondary form, and never replaces the script.",
    "The Map Publishing iframe is a page, not an API: `publishable_key` and `session_token` on its `src` are its own parameters (the `mountaya-map-publishing` skill).",
    "- Sending a write again under a new key after a `5xx`. Send it under the same key: it runs again if nothing was written, and is answered the `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE` if the write was made.",
    "- Sending a write again after that `409`, under any key. The write landed: read the resource instead, at `location` where the write created one.",
    "In key-pair mode the product is asked before the scope, so a key lacking `mcp` in such an organization gets a `PAYMENT_REQUIRED` tool error, not `FORBIDDEN`.",
    "a capability locked off stays off, and the overlay list is held to the organization's overlay allowlist (the `with_overlays` safety rule). No safety rule caps the terrains.",
    "A pair the server accepts in shape but Mountaya refuses comes back as a tool error, not a `401`: the server mints the session when a tool is called, and relays the refusal with the Data API's envelope and its code.",
    "| `FORBIDDEN` | The two keys belong to different organizations: both must belong to one. Or the publishable key lacks the `mcp` scope: enable `mcp` on the key. The message says which |",
    "A token already issued keeps working until it expires in the member's other organizations, and in the one they left if they are invited back before then. A connector they authorize again before Mountaya has ended the grants, for another organization or for the one they left once invited back, is ended with them, and they authorize it once more. Removing `mcp` from the key only suspends its connections, which come back with the scope.",
  ];
  const missed = shipped.filter((line) => staleClaimsIn(line).length !== 1);
  const flagged = through.filter((line) => staleClaimsIn(line).length !== 0);
  if (missed.length > 0 || flagged.length > 0) {
    fail("scripts/validate.mjs", `the stale claims miss ${missed.length} shipped line(s) and flag ${flagged.length} correct one(s)`);
  }
}

// The prose rule (AGENTS.md) refuses the em dash, and a skill is prose an agent writes its own
// answers from, so a dash in one reaches every answer it shapes. Each line holding one fails, a
// fence's included, since a snippet's comments are prose too.
const EM_DASH = "—";
function checkEmDashes(file) {
  const relative = path.relative(ROOT, file);
  fs.readFileSync(file, "utf8").split("\n").forEach((line, index) => {
    if (line.includes(EM_DASH)) fail(`${relative}:${index + 1}`, "holds an em dash, which the prose rule refuses: write a colon, a comma or two sentences");
  });
}

for (const file of walk(at("skills"), (name) => name === "SKILL.md")) checkSkill(file, { product: true });
for (const file of walk(at("plugins"), (name) => name === "SKILL.md")) checkSkill(file, { product: false });
for (const file of walk(at("conventions"), (name) => name === "SKILL.md")) checkSkill(file, { product: false });
for (const file of walk(at("skills"), (name) => name.endsWith(".md"))) checkProse(file);
for (const file of walk(at("skills"), (name) => name.endsWith(".md"))) checkEmDashes(file);
for (const file of walk(at("plugins"), (name) => name.endsWith(".md")).filter((file) => file.includes(`${path.sep}skills${path.sep}`))) checkEmDashes(file);
for (const file of walk(at("conventions"), (name) => name.endsWith(".md"))) checkEmDashes(file);

// Every skill this repository ships carries the mountaya- prefix, so a reader tells it from a
// vendored one wherever it lands, and no two share a name: a repository receives skills from
// several of these folders at once, and a loader keeps only one of two with the same name.
{
  const seen = new Map();
  for (const root of ["skills", "conventions", "plugins"]) {
    for (const file of walk(at(root), (name) => name === "SKILL.md")) {
      const relative = path.relative(ROOT, file);
      const name = path.basename(path.dirname(file));
      if (!name.startsWith("mountaya-")) fail(relative, `skill "${name}" is not named mountaya-<name>`);
      if (seen.has(name)) fail(relative, `skill "${name}" is also ${seen.get(name)}`);
      seen.set(name, relative);
      const lines = fs.readFileSync(file, "utf8").split("\n").length;
      if (lines > 500) fail(relative, `is ${lines} lines: keep a SKILL.md under 500 and move the detail into a reference beside it`);
    }
  }
}
for (const name of ["README.md", "AGENTS.md", "CONTRIBUTING.md"]) checkProductOrder(at(name));

for (const file of [...walk(ROOT, (name) => name.endsWith(".json"))].filter((file) => !file.includes("node_modules"))) {
  try {
    JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    fail(path.relative(ROOT, file), `invalid JSON: ${error.message}`);
  }
}

// The Entire versions the agent setup needs are named once, in the baseline. The
// session banner warns below them and the install line asks for them, so both
// must say the same numbers.
{
  const baseline = JSON.parse(fs.readFileSync(at("workspace/baseline.json"), "utf8"));
  const banner = fs.readFileSync(at("plugins/mountaya-core/hooks/session-start.sh"), "utf8");
  const install = baseline.tools.find((tool) => tool.name === "entire")?.install ?? "";
  for (const [part, version] of Object.entries(baseline.entire.minimum)) {
    if (!banner.includes(`ENTIRE_MIN_${part.toUpperCase()}=${version}\n`)) {
      fail("plugins/mountaya-core/hooks/session-start.sh", `ENTIRE_MIN_${part.toUpperCase()} is not ${version}, the minimum workspace/baseline.json names`);
    }
    if (!install.includes(version)) fail("workspace/baseline.json", `the entire install line does not ask for ${part} ${version}, its own minimum`);
  }
  // .agents/setup runs entire.install's commands; the tooling table tells a person the same.
  for (const command of [baseline.entire.install.brew, baseline.entire.install.script]) {
    if (!install.includes(command)) fail("workspace/baseline.json", `the entire install line does not name \`${command}\`, which .agents/setup runs`);
  }
}

for (const name of fs.readdirSync(at("plugins"))) {
  const manifest = at("plugins", name, ".claude-plugin/plugin.json");
  if (!fs.existsSync(manifest)) continue;
  if (JSON.parse(fs.readFileSync(manifest, "utf8")).name !== name) fail(path.relative(ROOT, manifest), `name does not match its directory "${name}"`);
  const hooks = at("plugins", name, "hooks/hooks.json");
  if (!fs.existsSync(hooks)) continue;
  for (const [, script] of fs.readFileSync(hooks, "utf8").matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\\ ]+)/g)) {
    if (!fs.existsSync(at("plugins", name, script))) fail(path.relative(ROOT, hooks), `references missing script ${script}`);
  }
}

// Nothing here may describe how Mountaya is built: no service, vendor, private
// repository or internal path. The vocabulary that would catch one is itself a
// description of the internals, so it is not in this repository. It is supplied
// at run time through MOUNTAYA_LEAK_PATTERNS, a JSON array of
//   [{ "pattern": "...", "flags": "i", "why": "..." }]
// and the shape rules below run either way.
const SHAPES = [
  { pattern: "/Users/[^/\\s]+/", why: "an absolute home-directory path" },
  { pattern: "\\.claude/(?:agent-memory|adrs|runbooks|queue)/", why: "a path into a repository's private agent material" },
];

function leakPatterns() {
  const source = process.env.MOUNTAYA_LEAK_PATTERNS;
  if (!source) {
    console.error("Note: MOUNTAYA_LEAK_PATTERNS is not set. Shape rules only; named vocabulary not checked.");
    return SHAPES;
  }
  const named = JSON.parse(fs.readFileSync(source, "utf8"));
  if (!Array.isArray(named)) throw new Error(`MOUNTAYA_LEAK_PATTERNS at ${source} is not a JSON array`);
  return [...SHAPES, ...named];
}

const TEXT = /\.(md|json|mjs|js|sh|py|toml|ya?ml)$|^(Makefile|VERSION|\.gitignore|\.gitattributes)$/;
const SKIP = new Set([".git", "node_modules", ".codegraph", ".entire", "__pycache__"]);
// A scanner contains the shapes it looks for, so it is the one file not scanned.
const SELF = path.join(ROOT, "scripts", "validate.mjs");
const rules = leakPatterns().map((rule) => ({ ...rule, regex: new RegExp(rule.pattern, rule.flags ?? "") }));
function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scan(file);
      continue;
    }
    if (!TEXT.test(entry.name) || file === SELF) continue;
    const lines = fs.readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      for (const rule of rules) {
        if (rule.regex.test(line)) fail(`${path.relative(ROOT, file)}:${index + 1}`, `internal reference (${rule.why})`);
      }
    });
  }
}
scan(ROOT);

for (const error of errors) console.error(error);
console.log(errors.length === 0 ? "validate: ok" : `\nvalidate: ${errors.length} problem(s)`);
process.exit(errors.length === 0 ? 0 : 1);
