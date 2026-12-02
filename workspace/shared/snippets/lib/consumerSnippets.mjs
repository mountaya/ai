// What a snippet a reader pastes is compiled as, and under which options.
//
// Two gates compile text a reader copies: `check-readme-snippets.mjs` the fences of a Markdown
// file, and `docblock-examples.test.mjs` the `@example` blocks of a published declaration. Both
// read the same reader, so both compile with the same options against the same sources, and
// both turn an excerpt into a module by the same rule. Each of those is stated here once.
//
// It imports the TypeScript package and Node's own modules and nothing else of this
// repository, because a documentation site in another repository runs a copy of the README
// gate, and a copy travels with every module it imports.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import ts from "@typescript/typescript6";

/**
 * The export condition every `@mountaya` package resolves to its own source.
 *
 * Scoped so that nothing sets it by accident: a name like `development` is one Vite applies by
 * default, which would have every consumer of the published packages resolve TypeScript sources
 * in place of the build. One constant, because a gate uses the name twice, as the key it reads
 * out of each `exports` map and as the condition it asks the compiler for, and the two agreeing
 * is what makes an `@mountaya` import in a snippet resolvable.
 */
export const SOURCE_CONDITION = "@mountaya/source";

/**
 * The entry points one package publishes as TypeScript sources, as `[specifier, file]` pairs:
 * the specifier a consumer writes, and the module the manifest's source condition names for it.
 *
 * Read out of `exports`, so an entry point is covered the day its manifest names it. An entry
 * with no source condition (a stylesheet, the manifest itself, a built worker) is no module a
 * snippet imports types from, and is left out.
 */
export const sourceEntries = (dir) => {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));

  return Object.entries(manifest.exports ?? {}).flatMap(([subpath, entry]) => {
    const source = typeof entry === "string" ? entry : entry?.[SOURCE_CONDITION];
    if (typeof source !== "string" || !/\.tsx?$/.test(source)) {
      return [];
    }

    const specifier =
      subpath === "." ? manifest.name : `${manifest.name}/${subpath.replace(/^\.\//, "")}`;

    return [[specifier, path.join(dir, source)]];
  });
};

/**
 * React's types mapped onto the one copy resolvable from `from`, as a `paths` fragment.
 *
 * React brands `void` with a unique symbol, so two structurally identical copies of
 * `@types/react` are two different types with one name, and every `ref` that crosses from one
 * to the other fails to assign. A program that resolves each `@mountaya` sibling to its source
 * brings in the copy each sibling installs for itself, and a component that forwards a ref is
 * all it takes. A program assembled in JavaScript inherits no pin from a tsconfig, so the pin
 * is stated here, resolved from the package under test: a caller spreads it last, over every
 * other path.
 *
 * It answers an empty map where React is not installed, which is the answer for a package whose
 * snippets render nothing.
 */
export const reactTypePin = (from) => {
  const require = createRequire(path.join(from, "package.json"));
  const pin = {};

  for (const name of ["react", "react-dom"]) {
    let types;
    try {
      types = path.dirname(require.resolve(`@types/${name}/package.json`));
    } catch {
      continue;
    }

    pin[name] = [types];
    pin[`${name}/*`] = [path.join(types, "*")];
  }

  return pin;
};

/**
 * The compiler options a consumer compiles with, over the `paths` a gate resolved.
 *
 * They are a consumer's and not this repository's: `strict`, and nothing past it.
 * `noUncheckedIndexedAccess` is absent on purpose. It is not in `strict`, most consumers do not
 * enable it, and a page that had to satisfy it would teach a dialect of TypeScript in place of
 * these packages.
 *
 * Resolution asks for the source condition, since a sibling's `dist` may not be built when a
 * lint runs. `skipLibCheck` is on, or the program would type-check every declaration file under
 * `node_modules`. Node's types are loaded because a server-side snippet reads `process.env`,
 * which is a fact about the reader's runtime.
 */
export const consumerOptions = (paths) => ({
  customConditions: [SOURCE_CONDITION],
  esModuleInterop: true,
  jsx: ts.JsxEmit.ReactJSX,
  lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  module: ts.ModuleKind.ESNext,
  moduleDetection: ts.ModuleDetectionKind.Force,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
  paths,
  skipLibCheck: true,
  strict: true,
  target: ts.ScriptTarget.ES2023,
  types: ["node"],
});

/**
 * Whether a statement only declares, and emits nothing: an import, an ambient declaration (one
 * carrying `declare`, which `declare module` and `declare global` both do), an interface or a
 * type alias.
 */
export const declaresOnly = (statement) =>
  ts.isImportDeclaration(statement) ||
  ts.isInterfaceDeclaration(statement) ||
  ts.isTypeAliasDeclaration(statement) ||
  (ts.canHaveModifiers(statement) &&
    (ts.getModifiers(statement) ?? []).some(({ kind }) => kind === ts.SyntaxKind.DeclareKeyword));

/**
 * An excerpt as a module the compiler takes, with no line of it moved: everything from its
 * first statement that runs goes inside an exported `async` function called `name`.
 *
 * An excerpt ends in a bare `return` or opens with a bare `await`, each a parse error at the
 * top level of a file that says nothing about whether the code is right. What it declares and
 * emits nothing for (its imports, its ambient declarations, its interfaces and its type
 * aliases) stays at module scope, the one place the compiler takes an import or a `declare`.
 * So an ambient declaration stands under the imports and above the first statement that runs:
 * one written below it is inside the function, where the compiler refuses its modifier.
 *
 * The function opens where that statement starts, on a line the excerpt already has, and
 * closes on one line added after the last, so a diagnostic's line is still the excerpt's. It
 * has no return type: a fragment that ends in `return <Prompt />` returns the component it was
 * excerpted from, and an annotation would fail it for the wrapper's reasons.
 *
 * An excerpt that exports something is already a module, and one that only declares has
 * nothing to run. Both are answered as written.
 *
 * It answers the module's `text` and where the function `opened`: the offset in the excerpt and
 * the width of what was written there, or `null` when nothing was. A caller that reports a
 * column takes the width off a position on that line at or past the offset.
 */
export const asAsyncModule = (text, name) => {
  const source = ts.createSourceFile(
    "excerpt.tsx",
    text,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.TSX,
  );

  const exported = source.statements.some(
    (statement) =>
      ts.isExportDeclaration(statement) ||
      ts.isExportAssignment(statement) ||
      (ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Export) !== 0,
  );
  const first = source.statements.find((statement) => !declaresOnly(statement));
  if (exported || first === undefined) {
    return { opened: null, text };
  }

  const at = first.getStart(source);
  const opener = `export async function ${name}() {`;

  return {
    opened: { at, width: opener.length },
    text: `${text.slice(0, at)}${opener}${text.slice(at)}\n}`,
  };
};
