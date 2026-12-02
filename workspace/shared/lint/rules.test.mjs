import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { lint } from "../../oxc.config.mjs";
import { VIOLATIONS } from "./violations.mjs";

/**
 * The lint rules, each held to one violation it has to report.
 *
 * A linter that loads no plugin, or a rule whose option a release renamed, reports nothing and
 * exits 0: the same answer as a clean tree. So each rule this repository states is planted, linted
 * by the linter the gate runs, under the configuration the gate hands it, and has to be reported
 * against the module that breaks it.
 */

const require = createRequire(import.meta.url);
const ROOT = join(import.meta.dirname, "..", "..");

/** The linter Vite+ runs, at the version Vite+ installs. */
const OXLINT = join(
  dirname(require.resolve("oxlint/package.json", { paths: [require.resolve("vite-plus")] })),
  "bin",
  "oxlint",
);

/** How a rule's own name is written in a report: `no-eval`, `jsx-a11y/alt-text`. */
const nameOf = (code) => {
  const [, plugin, rule] = /^([\w@/-]+?)\(([\w-]+)\)$/.exec(code ?? "") ?? [];
  const short = plugin
    ?.replace(/^eslint-plugin-/, "")
    .replace(/^typescript-eslint$/, "typescript")
    .replace(/^@typescript-eslint$/, "typescript")
    .replace(/^react-hooks$/, "react");

  return short === undefined ? undefined : short === "eslint" ? rule : `${short}/${rule}`;
};

const fileOf = (rule, { extension }) => `${rule.replaceAll("/", "__")}.${extension}`;

const planted = realpathSync(mkdtempSync(join(tmpdir(), "lint-rules-")));

afterAll(() => {
  rmSync(planted, { force: true, recursive: true });
});

/** What the linter reports of a directory, as `[file, rule]` pairs, under this repository's rules. */
const reportsOf = (directory, config) => {
  writeFileSync(join(directory, "oxlintrc.json"), JSON.stringify(config));
  const { status, stderr, stdout } = spawnSync(
    process.execPath,
    [OXLINT, "--config", "oxlintrc.json", "--format", "json", "."],
    { cwd: directory, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (!stdout.startsWith("{")) {
    throw new Error(`the linter answered ${status}:\n${stderr}${stdout}`);
  }

  return JSON.parse(stdout).diagnostics.map(({ code, filename }) => [filename, nameOf(code)]);
};

/** What the gate hands the linter, with its plugin named from anywhere and no path it leaves out. */
const CONFIG = {
  ...lint,
  ignorePatterns: [],
  jsPlugins: lint.jsPlugins.map((path) => join(ROOT, path)),
  overrides: [],
};

describe("the lint rules", () => {
  let reports = [];

  beforeAll(() => {
    const directory = join(planted, "violations");
    mkdirSync(directory);
    writeFileSync(join(directory, "package.json"), JSON.stringify({ name: "planted" }));
    for (const [rule, violation] of Object.entries(VIOLATIONS)) {
      writeFileSync(join(directory, fileOf(rule, violation)), violation.code);
    }
    reports = reportsOf(directory, CONFIG);
  }, 60_000);

  it("each have a violation, and every violation a rule", () => {
    // A rule of the shared table this repository leaves off still has its violation there.
    expect(Object.keys(lint.rules).filter((rule) => !(rule in VIOLATIONS))).toEqual([]);
    expect(Object.keys(lint.rules).length).toBeGreaterThan(100);
  });

  it("each report it", () => {
    const silent = Object.keys(lint.rules).filter(
      (rule) =>
        !reports.some(([file, name]) => name === rule && file === fileOf(rule, VIOLATIONS[rule])),
    );

    expect(silent).toEqual([]);
  });

  it("are each an error, so a report fails the gate", () => {
    expect(
      Object.entries(lint.rules)
        .filter(([, setting]) => [setting].flat()[0] !== "error")
        .map(([rule]) => rule),
    ).toEqual([]);
    expect(lint.options).toEqual({ denyWarnings: true, reportUnusedDisableDirectives: "error" });
  });

  it("are silenced by a directive that names them, and a directive that silences nothing is reported", () => {
    const directory = join(planted, "directives");
    mkdirSync(directory);
    writeFileSync(join(directory, "package.json"), JSON.stringify({ name: "planted" }));
    writeFileSync(
      join(directory, "silenced.js"),
      "// oxlint-disable-next-line mountaya/use-flat-map -- planted.\nexport const a = (l) => l.map((v) => v.b).flat();\n",
    );
    writeFileSync(
      join(directory, "unused.js"),
      "// oxlint-disable-next-line no-eval -- planted.\nexport const b = 1;\n",
    );

    expect(reportsOf(directory, CONFIG).map(([file]) => file)).toEqual(["unused.js"]);
  });
});
