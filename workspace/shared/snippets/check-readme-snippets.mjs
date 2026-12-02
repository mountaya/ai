// Type-checks the TypeScript snippets in Markdown against the real source behind them.
//
// Prose is reviewed and a generated table is regenerated, so neither drifts. The code
// between them rots freely without this: a union renamed to SCREAMING_SNAKE, a
// required field added, a nullable return. None of it fails anything, and the first person
// to notice is the reader who pasted the snippet and got a type error the page promised
// they would not get.
//
//   node scripts/check/readme/check-readme-snippets.mjs                    # README.md
//   node scripts/check/readme/check-readme-snippets.mjs 'content/**/*.md'  # a documentation tree
//
// The files to check are the arguments, resolved against the package root and globbed here
// so a shell that does not expand a pattern is not a difference. With no arguments it is
// README.md, which is the whole of what a package repository has to check.
//
// One source, rendered by Mountaya's agent setup into each repository that runs it (a
// package repository and a documentation site), whose check refuses a copy edited by hand.
// The one capability only the site exercises, a language declared by the tag WRAPPING a
// fence rather than by the fence itself, is carried everywhere anyway. A package README has
// no such tags, so those lines never fire there: a few inert lines, against copies that
// could rot apart.
//
// The copy is this file and `lib/consumerSnippets.mjs`, the one module of this repository it
// imports: the options a consumer compiles with and the rule that turns a fence into a
// module, which `docblock-examples.test.mjs` reads from there too.
//
// Every ```ts and ```tsx fence is compiled; every other language tag is skipped by tag
// rather than by luck. A fence that genuinely cannot be checked (a fragment, a module the
// reader supplies) opts out with a marker on the line above it:
//
//   <!-- typecheck:skip why this one cannot be checked -->
//
// A marker whose reason runs over several lines is the same marker. The reason is required,
// and the count of skipped fences is printed on every run, so an opt-out that quietly swallows
// half the file is visible rather than comfortable.
//
// Snippets legitimately name things they never declare: a client, a map, an id.
// scripts/readme-prelude.d.ts declares those, with types read out of the packages' real
// exports rather than widened to `any`, so the ambient scope cannot become the hole the
// gate leaks through. It is compiled with the snippets, so an export it names that goes
// away fails here too.
//
// The compiler options are a consumer's and not this repository's: `strict`, and nothing
// past it. `lib/consumerSnippets.mjs` states them, with the reason `noUncheckedIndexedAccess`
// is absent.
//
// Nothing is written to disk. The snippets exist only as in-memory source files, which is
// the cheapest possible answer to "clean up after yourself, even when you crash".

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import ts from "@typescript/typescript6";

import {
  asAsyncModule,
  consumerOptions,
  reactTypePin,
  SOURCE_CONDITION,
  sourceEntries,
} from "./lib/consumerSnippets.mjs";

// The package being checked, which is the directory npm ran this from, NOT the directory
// this file sits in. One copy of this script serves every package in the workspace and a
// documentation site in another repository, and `import.meta.dirname` would name the
// place the script lives rather than the package whose README is under test. `npm run` sets
// the working directory to the package root in both places, so the two callers agree without
// either of them passing a path.
const ROOT = process.cwd();

const PATTERNS = process.argv.slice(2);

/**
 * globToRegExp reads one pattern as a whole-path expression: `**` crosses directories, `*` and
 * `?` stay inside one, and every other character stands for itself.
 *
 * The patterns are matched here rather than by `fs.globSync`, which prints an
 * ExperimentalWarning on the Node floor `engines.node` states, and a gate's output is its verdict.
 */
const globToRegExp = (pattern) => {
  let source = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === "*" && pattern[index + 1] === "*") {
      const crossesDirectory = pattern[index + 2] === "/";
      source += crossesDirectory ? "(?:.*/)?" : ".*";
      index += crossesDirectory ? 2 : 1;
    } else if (character === "*") {
      source += "[^/]*";
    } else if (character === "?") {
      source += "[^/]";
    } else {
      source += character.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
};

/** Every file under the package root, as a root-relative path, `node_modules` and dot directories left out. */
const filesUnderRoot = (directory = "") =>
  fs.readdirSync(path.join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
    const relative = directory === "" ? entry.name : `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      return entry.name === "node_modules" || entry.name.startsWith(".")
        ? []
        : filesUnderRoot(relative);
    }
    return entry.isFile() ? [relative] : [];
  });

const SOURCES =
  PATTERNS.length === 0
    ? [path.join(ROOT, "README.md")]
    : (() => {
        const expressions = PATTERNS.map(globToRegExp);
        return filesUnderRoot()
          .filter((file) => expressions.some((expression) => expression.test(file)))
          .sort()
          .map((match) => path.resolve(ROOT, match));
      })();

const PRELUDE = path.join(ROOT, "scripts", "readme-prelude.d.ts");

/**
 * The fence languages that carry code these packages are responsible for, in every spelling
 * a page writes them.
 *
 * `typescript` and `ts` are the same snippet, and a set holding only one of the two skips
 * the other BY TAG, which on a passing run reads exactly like a fence that was checked.
 */
const CHECKED = new Set(["ts", "tsx", "typescript", "typescriptreact"]);

const SKIP = /^<!--\s*typecheck:skip\s+(?<reason>.+?)\s*-->$/;

/**
 * The opt-out for the narrowest-entry rule below, with a mandatory reason like every other
 * opt-out here. A snippet importing from a package's ROOT when a narrower entry serves every
 * name it takes is teaching the wider address on purpose, or it is a mistake, and only one of
 * those is worth writing down.
 */
const ROOT_ENTRY_SKIP = /^<!--\s*entry:skip\s+(?<reason>.+?)\s*-->$/;

/**
 * An opening fence, in the shapes a Markdown author actually writes.
 *
 * Bare, ```ts. INDENTED, which is what a fence nested under a list item or a numbered step
 * is. And ATTRIBUTED, ```ts title="quickstart.ts", which is how Markdoc and MDX carry a
 * filename or a highlight range.
 *
 * Missing either of the last two is not one snippet quietly going unchecked, which would be
 * the tolerable version. A line this fails to recognise is read as prose, so the delimiter
 * CLOSING that block is read as one OPENING the next, and every fence below it is off by
 * one: the rest of the page gets checked with the prose as code and the code as prose, and
 * passes or fails on whatever the parity happens to give.
 *
 * The language is the first token of the info string, so a tag this does not know is still
 * skipped BY TAG rather than by failing to parse. The indent is carried on the open fence
 * because the closer is matched at the opener's own indent: exact rather than lenient, so an
 * author who indents one delimiter and not the other gets the unclosed-fence error below
 * rather than a snippet that silently runs to the end of the page.
 */
const FENCE = /^(?<indent>[ \t]*)```(?<info>[^`]*)$/;

/**
 * A language declared by the tag ENCLOSING a fence rather than by the fence itself.
 *
 * A documentation framework that renders code through its own component takes the language
 * as an attribute on that component and leaves the fence bare: Markdoc's
 * `{% code-block language="typescript" %}`, an MDX `<CodeBlock language="tsx">`, a
 * directive's `:::code{language="ts"}`. The fence below any of them is then
 * indistinguishable from a plain block, so a gate reading only the info string skips every
 * snippet the page renders that way, and skips it silently, which is the one failure this
 * whole file exists to refuse.
 *
 * Matched on the SHAPE rather than on one framework's spelling: a line opening a tag, then
 * a quoted `language` attribute anywhere along it. The opener must be followed by a letter,
 * which is what keeps an HTML comment from reading as a tag, the opt-out marker above being
 * one. A form this does not recognise inherits nothing, and the fence is skipped by its own
 * bare tag.
 */
const DECLARED = /^(?:\{%\s*|<|:{3})[A-Za-z][^\n]*\blanguage\s*=\s*["'](?<language>[^"'\s]+)["']/;

/**
 * A heading, which opens a section. A reader reads the fences of one section as one piece of
 * code, each going on from the one above it, and a heading is where that stops.
 */
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;

/** Where a fence lives, as the reader would cite it: a path relative to the package root. */
const where = (file) => path.relative(ROOT, file);

/**
 * commentClosingAt reads the HTML comment that closes on one line and opens on a line above
 * it, as the one line its author could have written: each line trimmed, joined by a space. It
 * answers the line the comment opens on with that text, or nothing where the line closes no
 * such comment.
 *
 * A comment is a comment however many lines it takes, and an author who wraps a long reason is
 * writing the marker this file documents. Read one line at a time, its last line is no marker,
 * the walk stops there, and the fence is compiled under a page that says it is skipped.
 *
 * The walk up ends at the line that opens the comment. It gives up at a line that closes
 * another comment and at a fence, so a stray `-->` reads as the prose it is and never reaches
 * a marker that belongs to a fence further up.
 */
const commentClosingAt = (lines, at) => {
  const closing = lines[at].trim();
  if (!closing.endsWith("-->") || closing.includes("<!--")) {
    return undefined;
  }

  const parts = [closing];

  for (let above = at - 1; above >= 0; above -= 1) {
    const line = lines[above].trim();
    if (line.includes("-->") || FENCE.test(lines[above])) {
      return undefined;
    }

    if (line !== "") {
      parts.unshift(line);
    }

    if (line.includes("<!--")) {
      return { from: above, text: parts.join(" ") };
    }
  }

  return undefined;
};

/**
 * markers reads what the lines immediately above a fence say about it: the opt-out, and the
 * language its enclosing tag declares.
 *
 * Blank lines are walked past, because a page's markers sit in their own paragraph and a
 * gate that silently ignored one written that way would be a fence the author believes is
 * skipped and a lint run that disagrees. A marker written over several lines is read as one,
 * through `commentClosingAt`, for the same reason. The two markers are read in whichever order
 * the author wrote them: a fence rendered through a tag can carry its opt-out inside that tag
 * or above it, and neither placement is the wrong one to have chosen.
 *
 * Anything else stops the walk on the line it appears, so a marker belonging to some fence
 * further up the page is never borrowed by this one.
 */
const markers = (lines, index) => {
  const found = {};

  for (let at = index - 1; at >= 0; at -= 1) {
    let line = lines[at].trim();
    if (line === "") {
      continue;
    }

    const comment = commentClosingAt(lines, at);
    if (comment !== undefined) {
      line = comment.text;
      at = comment.from;
    }

    const skip = SKIP.exec(line);
    if (skip !== null && found.skip === undefined) {
      found.skip = skip.groups?.reason;
      continue;
    }

    const rootEntry = ROOT_ENTRY_SKIP.exec(line);
    if (rootEntry !== null && found.rootEntry === undefined) {
      found.rootEntry = rootEntry.groups?.reason;
      continue;
    }

    const declared = DECLARED.exec(line);
    if (declared !== null && found.language === undefined) {
      found.language = declared.groups?.language;
      continue;
    }

    break;
  }

  return found;
};

/**
 * snippets reads one Markdown file and returns one entry per fenced block, carrying the
 * 1-based line of the fence's opening delimiter so a diagnostic can name where the reader
 * is.
 *
 * Hand-rolled rather than parsed with a Markdown library because the fence grammar this
 * needs is a delimiter, an indent and an info string, and a dependency here would be one
 * more thing to install before `npm run lint` can answer. What it will not do is guess: a
 * fence still open at the end of the file means the pairing was lost somewhere above, so it
 * says so instead of returning the blocks it happened to match.
 */
const snippets = (file) => {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const found = [];

  let open = null;
  // The line of the nearest heading above, which is the section a fence is read in.
  let section = 0;

  for (const [index, line] of lines.entries()) {
    if (open === null) {
      const fence = FENCE.exec(line);
      if (fence === null) {
        if (HEADING.test(line)) {
          section = index + 1;
        }

        continue;
      }

      const marker = markers(lines, index);
      const [tagged = ""] = (fence.groups?.info ?? "").trim().split(/\s+/);

      open = {
        body: [],
        file,
        indent: fence.groups?.indent ?? "",
        // The fence's own tag wins: a page that writes one is saying what this block is,
        // and an enclosing tag is only ever the answer for a fence that gives none.
        language: tagged === "" ? (marker.language ?? "") : tagged,
        line: index + 1,
        rootEntry: marker.rootEntry,
        section,
        skip: marker.skip,
      };
      continue;
    }

    if (line.trimEnd() === `${open.indent}\`\`\``) {
      found.push(open);
      open = null;
      continue;
    }

    open.body.push(line);
  }

  if (open !== null) {
    console.error(
      `check-readme-snippets: ${where(file)}:${open.line} (\`\`\`${open.language}) is never closed.`,
    );
    console.error("A fence closes on three backticks at the opening fence's own indent.");
    process.exit(1);
  }

  return found;
};

/**
 * wrap turns a fence into a compilable module without moving a single line, so a
 * diagnostic's line number is still the page's.
 *
 * The rule is `asAsyncModule`'s: what a fence declares for its reader stays at module scope,
 * and everything from its first statement that runs goes inside a function, so a bare `return`
 * and a bare `await` are legal. The function opens on that statement's own line and its closer
 * is the one line added.
 */
const wrap = (snippet) => asAsyncModule(snippet.body.join("\n"), "readmeSnippet");

/**
 * entryPoints records one package's public specifiers, from the conditions it declares.
 *
 * `SOURCE_CONDITION` is read as a key here AND asked for by the compiler options, and the
 * two have to agree: this half builds the `paths` map that makes a specifier resolvable at all,
 * so a spelling that matches nothing yields an EMPTY map and every `@mountaya` import in every
 * snippet fails with "cannot find module", a failure that names the snippet rather than the
 * mismatch, as a renamed condition does.
 */
const entryPoints = (dir, paths) => {
  for (const [specifier, source] of sourceEntries(dir)) {
    // Nearer wins: this package's own entry points are recorded before any sibling's.
    paths[specifier] ??= [source];
  }
};

/**
 * publicPaths maps every @mountaya specifier a snippet can name onto the source behind it.
 *
 * Two layers. This package's own entry points, which are unreachable by resolution when a
 * package is not installed into itself. Then every @mountaya package reachable by descending
 * through `node_modules/@mountaya`, however deep: where the packages are linked rather than
 * hoisted, node resolves a linked package's peers out of ITS OWN node_modules, and a snippet
 * at this package's root cannot see in there.
 *
 * Both layers are empty in a workspace, and in a consumer that merely installs the packages.
 * Both hoist the family to one place that ordinary resolution already reaches, so there is
 * nothing here to add, and that is the correct answer in both. `assertSourceResolution` below
 * is what holds the line once this map stops holding it: an empty map is indistinguishable
 * from a correct one, and only the resolution it was standing in for can tell them apart.
 *
 * Read out of `exports` rather than written down, so a new entry point is covered the day
 * it is added. Resolved to src rather than to dist because `npm run lint` runs before any
 * build: a gate needing one would be green on a stale artifact and red on a clean checkout.
 */
const publicPaths = () => {
  const paths = {};
  const seen = new Set();
  const queue = [ROOT];

  while (queue.length > 0) {
    const dir = fs.realpathSync(queue.shift());
    if (seen.has(dir) || !fs.existsSync(path.join(dir, "package.json"))) {
      continue;
    }

    seen.add(dir);
    entryPoints(dir, paths);

    const scope = path.join(dir, "node_modules", "@mountaya");
    if (!fs.existsSync(scope)) {
      continue;
    }

    for (const name of fs.readdirSync(scope)) {
      queue.push(path.join(scope, name));
    }
  }

  return paths;
};

// The options are a consumer's, stated in `lib/consumerSnippets.mjs`. The react pin goes LAST
// so it wins: a sibling's own @types/react is exactly what it is there to displace.
const options = consumerOptions({ ...publicPaths(), ...reactTypePin(ROOT) });

// A pattern that matches nothing is the one way this gate can pass without reading a line
// of the thing it guards, so it is the one input it refuses.
if (SOURCES.length === 0) {
  console.error(`check-readme-snippets: ${PATTERNS.join(" ")} matched no files under ${ROOT}.`);
  process.exit(1);
}

const checked = SOURCES.flatMap(snippets).filter((snippet) => CHECKED.has(snippet.language));
const skipped = checked.filter((snippet) => snippet.skip !== undefined);
const compiled = checked.filter((snippet) => snippet.skip === undefined);

/** Virtual file name per snippet, named for the file and line the reader would be on. */
const nameOf = (snippet) => {
  const relative = where(snippet.file);
  const stem = relative.slice(0, relative.length - path.extname(relative).length);

  return path.join(ROOT, `${stem.replaceAll(path.sep, "-")}.snippet-${snippet.line}.tsx`);
};

const modules = new Map(compiled.map((snippet) => [nameOf(snippet), wrap(snippet)]));
const virtual = new Map([...modules].map(([name, { text }]) => [name, text]));

const host = ts.createCompilerHost(options, true);
const readFile = host.readFile.bind(host);
const fileExists = host.fileExists.bind(host);
const getSourceFile = host.getSourceFile.bind(host);

host.fileExists = (fileName) => virtual.has(fileName) || fileExists(fileName);
host.readFile = (fileName) => virtual.get(fileName) ?? readFile(fileName);
host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
  const text = virtual.get(fileName);

  return text === undefined
    ? getSourceFile(fileName, languageVersion, onError, shouldCreate)
    : ts.createSourceFile(fileName, text, languageVersion, true, ts.ScriptKind.TSX);
};

const roots = [...virtual.keys()];
if (fs.existsSync(PRELUDE)) {
  roots.push(PRELUDE);
}

const program = ts.createProgram(roots, options, host);

/** The flags of a type that says nothing about a value: `any` and `unknown`. */
const LOOSE_TYPE_FLAGS = ts.TypeFlags.Any | ts.TypeFlags.Unknown;

/**
 * Whether a type node names something declared elsewhere: an import type, a reference, a
 * `typeof` query, an indexed access, or the type a heritage clause extends. Those are the nodes
 * that stop resolving when an export is renamed, where a keyword and a literal cannot.
 */
const namesADeclaration = (node) =>
  ts.isImportTypeNode(node) ||
  ts.isTypeReferenceNode(node) ||
  ts.isTypeQueryNode(node) ||
  ts.isIndexedAccessTypeNode(node) ||
  ts.isExpressionWithTypeArguments(node);

/**
 * assertTypedPrelude refuses a prelude whose declarations have quietly become `any`.
 *
 * skipLibCheck is on (it has to be, or this would type-check every .d.ts in node_modules),
 * and it means a declaration file is not checked at all. So a prelude naming an export
 * that has since been renamed does not fail: the type resolves to `any`, and every snippet
 * using that identifier is waved through. That is precisely the hole this gate exists to
 * close, on the one file whose entire job is to be exact, so it is closed by asking the
 * checker what each ambient actually resolved to rather than by trusting the file.
 *
 * The type aliases are read for the same reason as the values, and they are the half that
 * carries further. An alias is the layer most of the `declare const`s are written in terms
 * of, and `any` propagates through an indexed access, a `Parameters<>` and a `NonNullable<>`
 * without ever failing to resolve, so one rotted alias widens every name derived from it,
 * and each of those still reads as precisely typed on the page. Reading only the values
 * would leave the widest failure the file can have as the one nothing reports.
 *
 * A name is read at every depth of its type, and every kind of declaration is read. An export
 * that is gone under an array, a member, a parameter or a return leaves the name itself typed
 * as an array, an object or a function, so the name passes a check of its own type while
 * `places[0].anything()` compiles. So each type node of a declaration that names something
 * declared elsewhere is put to the checker, in a `declare function`, an interface and a
 * `declare global` block as much as in a `declare const`.
 */
const assertTypedPrelude = () => {
  const source = program.getSourceFile(PRELUDE);
  if (source === undefined) {
    return;
  }

  const checker = program.getTypeChecker();
  const loose = [];
  const note = (name) => {
    if (!loose.includes(name)) {
      loose.push(name);
    }
  };

  const holdsALooseType = (node) => {
    let found = false;

    const visit = (each) => {
      if (found) {
        return;
      }

      if (
        namesADeclaration(each) &&
        (checker.getTypeFromTypeNode(each).flags & LOOSE_TYPE_FLAGS) !== 0
      ) {
        found = true;
        return;
      }

      ts.forEachChild(each, visit);
    };

    visit(node);

    return found;
  };

  const read = (statements) => {
    for (const statement of statements) {
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const type = checker.getTypeAtLocation(declaration);
          if ((type.flags & LOOSE_TYPE_FLAGS) !== 0 || holdsALooseType(declaration)) {
            note(declaration.name.getText(source));
          }
        }

        continue;
      }

      // A `declare global` or a `declare module` block holds declarations of its own.
      if (ts.isModuleDeclaration(statement) && statement.body !== undefined) {
        if (ts.isModuleBlock(statement.body)) {
          read(statement.body.statements);
        }

        continue;
      }

      const name = statement.name?.getText(source);
      if (name === undefined) {
        continue;
      }

      const aliased =
        ts.isTypeAliasDeclaration(statement) &&
        (checker.getTypeAtLocation(statement).flags & LOOSE_TYPE_FLAGS) !== 0;
      if (aliased || holdsALooseType(statement)) {
        note(name);
      }
    }
  };

  read(source.statements);

  if (loose.length === 0) {
    return;
  }

  console.error(
    `check-readme-snippets: ${path.relative(ROOT, PRELUDE)} declares ${loose.length} name(s) that resolve to any or unknown, or whose type holds one that does:`,
  );
  for (const name of loose) {
    console.error(`  ${name}`);
  }
  console.error("An export they are derived from has most likely been renamed or removed.");
  process.exitCode = 1;
};

assertTypedPrelude();

/**
 * assertSourceResolution refuses a run where a `@mountaya` specifier landed on built types.
 *
 * The whole point of asking for the `@mountaya/source` condition is that `npm run lint` runs
 * before any build: a gate reading `dist/` would be green on a stale artifact and red on a
 * clean checkout. But losing the condition does not fail: `dist/` is a real, importable,
 * type-correct build, so the snippets go on compiling against whatever was last built, and
 * the run reports the same green while proving something weaker.
 *
 * A `publicPaths` map pinning every specifier at `src` would make that impossible, and inside
 * one workspace it is empty and correctly so: the packages are hoisted, and plain resolution
 * reaches all of them. Which leaves the condition as the only thing holding the line, and a
 * line nothing checks is a line nothing holds.
 *
 * Asked of the specifiers the snippets actually name, so a README that imports nothing from
 * the family says nothing here rather than inventing a claim.
 */
const assertSourceResolution = () => {
  const specifiers = new Set();

  for (const name of virtual.keys()) {
    const source = program.getSourceFile(name);
    if (source === undefined) {
      continue;
    }

    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) {
        continue;
      }

      const specifier = statement.moduleSpecifier;
      // A stylesheet a package exports from `dist` alone is no source claim.
      if (
        specifier !== undefined &&
        ts.isStringLiteral(specifier) &&
        specifier.text.startsWith("@mountaya/") &&
        !specifier.text.endsWith(".css")
      ) {
        specifiers.add(specifier.text);
      }
    }
  }

  const containing = path.join(ROOT, "index.ts");
  const built = [];

  for (const specifier of [...specifiers].sort()) {
    const resolved = ts.resolveModuleName(specifier, containing, options, host).resolvedModule
      ?.resolvedFileName;

    if (resolved === undefined || !resolved.split(path.sep).includes("src")) {
      built.push(`  ${specifier} → ${resolved ?? "unresolved"}`);
    }
  }

  if (built.length === 0) {
    return;
  }

  console.error(
    `check-readme-snippets: ${built.length} @mountaya specifier(s) did not resolve to source:`,
  );
  for (const line of built) {
    console.error(line);
  }
  console.error(
    `The '${SOURCE_CONDITION}' condition is what puts them there. A snippet checked against dist/ is checked against the last build, not against this tree.`,
  );
  process.exitCode = 1;
};

assertSourceResolution();

const failures = new Map();

for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
  const file = diagnostic.file;
  if (file === undefined || !virtual.has(file.fileName)) {
    // The prelude, or a package's own declarations. Either is a real failure, but it is
    // not one a fence can be blamed for.
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n  ");
    console.error(`check-readme-snippets: ${file?.fileName ?? "program"}: ${message}`);
    process.exitCode = 1;
    continue;
  }

  const snippet = compiled.find((entry) => nameOf(entry) === file.fileName);
  const start = diagnostic.start ?? 0;
  const at = ts.getLineAndCharacterOfPosition(file, start);
  // The wrapper's closer is the one line this adds, and it sits past the fence.
  const line = Math.min(snippet.line + at.line + 1, snippet.line + snippet.body.length);
  // The wrapper's opener is written on a line the fence has, so a position on that line at or
  // past it is that much further right than the page's.
  const { opened } = modules.get(file.fileName);
  const shifted =
    opened !== null &&
    start >= opened.at + opened.width &&
    at.line === ts.getLineAndCharacterOfPosition(file, opened.at).line;
  const column = at.character + 1 - (shifted ? opened.width : 0);

  const entry = failures.get(snippet) ?? [];
  failures.set(snippet, entry);
  entry.push(
    `${where(snippet.file)}:${line}:${column} - error TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n      ")}`,
  );
}

// Reported in page order rather than in the order the compiler happened to walk the
// program, so the list reads down the page the way the reader does.
for (const snippet of compiled) {
  const messages = failures.get(snippet);
  if (messages === undefined) {
    continue;
  }

  console.error(
    `check-readme-snippets: ${where(snippet.file)}:${snippet.line} (\`\`\`${snippet.language}) does not type-check.`,
  );
  for (const message of messages) {
    console.error(`  ${message}`);
  }
}

if (failures.size > 0) {
  console.error(
    "Fix the snippet, or mark the fence `<!-- typecheck:skip reason -->` when it cannot be checked.",
  );
  process.exitCode = 1;
}

/** The statements of a fence as its author wrote them, whichever of them the wrapper holds. */
const statementsOf = (source) =>
  source.statements.flatMap((statement) =>
    ts.isFunctionDeclaration(statement) &&
    statement.name?.text === "readmeSnippet" &&
    statement.body !== undefined
      ? [...statement.body.statements]
      : [statement],
  );

/**
 * The names a fence declares for the fences below it, each with the node that binds it: a
 * `const`, `let` or `var` at the fence's top level, destructured or not, a function, a class,
 * and a value it imports.
 */
const declaredBy = (source) => {
  const found = new Map();
  const bind = (name) => {
    if (ts.isIdentifier(name)) {
      found.set(name.text, name);
    } else {
      for (const element of name.elements) {
        if (!ts.isOmittedExpression(element)) {
          bind(element.name);
        }
      }
    }
  };

  for (const statement of statementsOf(source)) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        bind(declaration.name);
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      bind(statement.name);
    } else if (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly !== true) {
      const clause = statement.importClause;
      if (clause?.name !== undefined) {
        bind(clause.name);
      }

      const bindings = clause?.namedBindings;
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        bind(bindings.name);
      } else if (bindings !== undefined) {
        for (const element of bindings.elements) {
          if (!element.isTypeOnly) {
            bind(element.name);
          }
        }
      }
    }
  }

  return found;
};

/**
 * assertOneValuePerSection refuses a fence that reads a name from the prelude where an earlier
 * fence of its section declares that name as a value the prelude's type does not describe.
 *
 * The prelude declares what a snippet names and never declares: a client, a map, an id. It is
 * right while every fence of the page means the same thing by the name. A section about a map
 * the reader built with the renderer's own constructor opens with `const map = new Map(...)`,
 * and the fence under it that goes on with `map` is compiled against the prelude's map: it
 * passes on a member the reader's map does not have, and throws for the reader who pasted both.
 *
 * So within one section, the fences between two headings, what an earlier fence declares under
 * a name must be assignable to what the prelude declares under it, since that is the type a
 * later fence reads the name as. The question is asked one way. A first fence that constructs
 * what the prelude declares is the ordinary page, and passes; so does one that binds an id to a
 * literal where the prelude declares a string, or builds a value that holds more than the
 * prelude's: every use the later fence makes of the name holds for the reader's value. A name
 * either side could not resolve says nothing, and is the type rule's to report.
 */
const assertOneValuePerSection = () => {
  const prelude = program.getSourceFile(PRELUDE);
  if (prelude === undefined) {
    return;
  }

  const checker = program.getTypeChecker();
  const servesAs = (declared, read) => checker.isTypeAssignableTo(declared, read);

  let section = null;
  let declared = new Map();

  for (const snippet of compiled) {
    const source = program.getSourceFile(nameOf(snippet));
    if (source === undefined) {
      continue;
    }

    const key = `${snippet.file}:${snippet.section}`;
    if (key !== section) {
      section = key;
      declared = new Map();
    }

    const own = declaredBy(source);
    const reported = new Set();

    const visit = (node) => {
      const earlier = ts.isIdentifier(node) ? declared.get(node.text) : undefined;
      if (earlier !== undefined && !own.has(node.text) && !reported.has(node.text)) {
        const symbol = checker.getSymbolAtLocation(node);
        const ambient = symbol?.valueDeclaration;

        if (
          ambient !== undefined &&
          ambient.getSourceFile() === prelude &&
          (ts.isVariableDeclaration(ambient) || ts.isFunctionDeclaration(ambient))
        ) {
          const read = checker.getTypeOfSymbolAtLocation(symbol, node);
          const loose = ((read.flags | earlier.type.flags) & ts.TypeFlags.Any) !== 0;

          if (!loose && !servesAs(earlier.type, read)) {
            reported.add(node.text);

            const at = ts.getLineAndCharacterOfPosition(source, node.getStart(source));
            console.error(
              `check-readme-snippets: ${where(snippet.file)}:${snippet.line + at.line + 1} reads \`${node.text}\` as the prelude declares it (\`${checker.typeToString(read)}\`), and the fence at ${where(snippet.file)}:${earlier.line}, under the same heading, declares its own (\`${checker.typeToString(earlier.type)}\`).`,
            );
            console.error(
              `  A reader reads this fence against that one. Declare \`${node.text}\` in this fence too, or put the fence under a heading of its own.`,
            );
            process.exitCode = 1;
          }
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(source);

    for (const [name, node] of own) {
      // Through the symbol, as the reading side is typed: the type at a class's name is an
      // instance of the class, and what the fence binds under the name is the class itself.
      const bound = checker.getSymbolAtLocation(node);
      const type =
        bound === undefined
          ? checker.getTypeAtLocation(node)
          : checker.getTypeOfSymbolAtLocation(bound, node);
      declared.set(name, { line: snippet.line, type });
    }
  }
};

assertOneValuePerSection();

/** The package a specifier names: its first segment, or its first two under a scope. */
const packageOf = (specifier) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

/**
 * importedPaths maps the entry points of every package a snippet imports from onto their
 * sources, for the packages `publicPaths` does not hold.
 *
 * `publicPaths` starts at the package under test and descends, which finds a sibling only where
 * the packages are linked. A workspace hoists the family to its own `node_modules`, above every
 * package, so the map holds the README's own package and no other, and an import from a
 * sibling's root would be asked nothing. A sibling is found the way the snippet finds it: by
 * resolving its manifest from the package under test. A package that publishes no source
 * condition is not this family's, and adds nothing.
 */
const importedPaths = (known) => {
  const require = createRequire(path.join(ROOT, "package.json"));
  const paths = {};
  const seen = new Set(Object.keys(known).map(packageOf));

  for (const name of virtual.keys()) {
    for (const statement of program.getSourceFile(name)?.statements ?? []) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
        continue;
      }

      const imported = packageOf(statement.moduleSpecifier.text);
      if (seen.has(imported) || imported.startsWith(".")) {
        continue;
      }

      seen.add(imported);

      let manifest;
      try {
        manifest = require.resolve(`${imported}/package.json`);
      } catch {
        // Not installed, or its manifest is not published: the type rule reports the first,
        // and the second is a package with no entry this rule could name.
        continue;
      }

      entryPoints(fs.realpathSync(path.dirname(manifest)), paths);
    }
  }

  return paths;
};

/**
 * packageEntries maps each package name to the names each of its NON-root entries exports.
 *
 * Built from the same `paths` map the compiler resolves against, so an entry point added to a
 * manifest joins this table on the day it is published and a renamed export moves with it,
 * and from the entry points of each sibling a snippet imports from, wherever npm installed it.
 * Resolved through the TypeScript checker rather than by reading `export` statements, so a
 * barrel that re-exports from a sibling reports what a consumer can actually import.
 */
const packageEntries = () => {
  const known = publicPaths();
  const resolved = { ...importedPaths(known), ...known };
  const roots = Object.values(resolved).map(([file]) => file);
  const entryProgram = ts.createProgram(roots, { ...options, paths: resolved });
  const checker = entryProgram.getTypeChecker();
  const byPackage = new Map();

  for (const [specifier, [file]] of Object.entries(resolved)) {
    const source = entryProgram.getSourceFile(file);
    const symbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);
    if (symbol === undefined) {
      continue;
    }

    const at = specifier.indexOf("/", specifier.startsWith("@") ? specifier.indexOf("/") + 1 : 0);
    const name = at === -1 ? specifier : specifier.slice(0, at);
    const entry = byPackage.get(name) ?? { entries: new Map(), root: new Set() };
    byPackage.set(name, entry);

    // Keyed by name, valued by the DECLARATION the name resolves to. A name alone cannot
    // answer the question below: `@mountaya/client` and `@mountaya/client/browser` both
    // publish `Mountaya`, and they are different classes: one holds a secret key and one
    // may not. Following the alias is what tells a slice of the root from a variant of it.
    const exported = new Map(
      checker.getExportsOfModule(symbol).map((each) => {
        const target = each.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(each) : each;

        return [each.name, target.declarations?.[0]];
      }),
    );

    if (specifier === name) {
      entry.root = exported;
    } else {
      entry.entries.set(specifier, exported);
    }
  }

  return byPackage;
};

/**
 * A snippet must import from the NARROWEST published entry that serves every name it takes.
 *
 * The reason is a cost a reader cannot see. `@mountaya/elements`' root brings maplibre-gl;
 * `./errors`, `./profile`, `./geo` and `./icons` exist precisely so a consumer who wants only
 * those pays no renderer. A snippet catching a `MountayaElementsError` from the root teaches a
 * `catch` block that evaluates a map engine, and ESM tree-shaking does not save it: a dev
 * server and a CJS `require` evaluate the barrel either way.
 *
 * Such a snippet can sit under a paragraph saying "None of this touches MapLibre, which is the
 * point", and nothing but this rule reads the two together.
 *
 * It fires only when ONE non-root entry serves the whole statement. A snippet whose names are
 * split across entries, or that takes a name the root alone publishes, is importing from the
 * root correctly and this says nothing about it.
 *
 * What it cannot see: a fence carrying `typecheck:skip` is not in the program at all, so its
 * imports are unread here too. That is the same blind spot the type rule has, it is bounded by
 * the same printed skip count, and it is why `entry:skip` is a separate marker rather than a
 * second meaning for the first: a snippet that cannot be COMPILED usually still has a correct
 * address, and one opt-out standing for both would hide the address question behind the
 * compilation one.
 */
const ENTRIES = packageEntries();

for (const snippet of compiled) {
  if (snippet.rootEntry !== undefined) {
    continue;
  }

  const source = program.getSourceFile(nameOf(snippet));
  if (source === undefined) {
    continue;
  }

  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }

    const published = ENTRIES.get(statement.moduleSpecifier.text);
    const bindings = statement.importClause?.namedBindings;
    if (published === undefined || bindings === undefined || !ts.isNamedImports(bindings)) {
      continue;
    }

    const names = bindings.elements.map((element) => (element.propertyName ?? element.name).text);
    // A candidate serves the statement only when it publishes, for every name the statement
    // takes, the SAME DECLARATION the root does, and that is the whole subtlety: a slice of the
    // root passes, and a variant wearing the root's names (below) never does.
    const narrower = [...published.entries]
      .filter(([, exported]) => {
        // A VARIANT is excluded outright rather than per statement.
        // `@mountaya/client/browser` publishes `Mountaya`, `Transport` and every error class
        // the root does; most of those names resolve to the SAME declaration and one (the
        // client itself) does not, because it is the browser-safe client that may not hold a
        // secret key. So the entry is a different thing wearing the root's names, and it is
        // never the narrower address for any of them: a reader sent there for a wire TYPE
        // would be one auto-import away from the wrong runtime. An entry that redeclares any
        // shared name is out; one that re-exports the root's own declarations, as `./profile`
        // and `./geo` do, is a slice and stays in.
        for (const [name, declaration] of exported) {
          const root = published.root.get(name);
          if (root !== undefined && root !== declaration) {
            return false;
          }
        }

        return names.every((name) => {
          const declaration = exported.get(name);

          return declaration !== undefined && declaration === published.root.get(name);
        });
      })
      .map(([specifier]) => specifier);

    if (narrower.length === 0) {
      continue;
    }

    const at = ts.getLineAndCharacterOfPosition(source, statement.getStart());
    console.error(
      `check-readme-snippets: ${where(snippet.file)}:${snippet.line + at.line + 1} imports { ${names.join(", ")} } from the package root.`,
    );
    console.error(
      `  Every name is published by ${narrower.join(" or ")}, which costs a consumer less. Import from one of those,`,
    );
    console.error(
      "  or mark the fence `<!-- entry:skip reason -->` when the wider address is the point.",
    );
    process.exitCode = 1;
  }
}

if (process.exitCode) {
  process.exit(1);
}

const scope = SOURCES.length === 1 ? where(SOURCES[0]) : `${SOURCES.length} files`;
const detail = skipped.length === 0 ? "" : `, ${skipped.length} skipped`;
console.log(`check-readme-snippets: ${compiled.length} snippets in ${scope} type-check${detail}`);
