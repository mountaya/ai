---
name: google-typescript-best-practices
description: Google's TypeScript Style Guide as Mountaya applies it, plus the four places Mountaya deliberately departs from it and why. Use when writing or reviewing any .ts/.tsx file, designing a published type or export, deciding between interface and type alias, reaching for a type assertion or `unknown`, or naming anything. SKIP for React render/performance concerns (use `vercel-react-best-practices`) and for component prop-API shape (use `vercel-composition-patterns`).
license: Apache-2.0
metadata:
  source: https://google.github.io/styleguide/tsguide.html
  version: "1.0.1"
---

# Google TypeScript style, as Mountaya applies it

The normative source is [Google's TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html).
This skill is that guide filtered to what a **published, multi-runtime library** needs, with
Mountaya's deliberate departures called out. `reference.md` holds the full rule set;
this file is what you need in your head while writing.

Terminology is RFC 2119: *must*, *must not*, *should*, *should not*, *may*.

## The departures: read these first

Four rules differ from Google, each for a stated reason. Everything else in
`reference.md` applies as written.

| Google says | Mountaya | Why |
|---|---|---|
| Single quotes | **Double quotes** | The formatter's default. Formatting is delegated to a formatter, not to reviewers. `npm run format` is the arbiter. |
| 80-column lines | **100 columns** | `printWidth` in the formatter's configuration. Same reason. |
| `@ts-expect-error` *may* be used in tests | **Never, tests included** | A suppression over-matches. Keep `@ts-expect-error` and `as any` both at zero. |
| `unknown` over `any` | **Neither, as a shortcut** | `any` is banned outright. `unknown` is legitimate *only* at a genuine boundary (a parsed response, a third-party callback) and must be narrowed in the same expression. A field typed `unknown` in a published interface is a bug: it un-checks every consumer. |

Two Google rules deserve extra weight here rather than a departure:

- **Export visibility.** Google says "only export symbols used outside the module". In a
  published package that is not a tidiness preference: **every exported symbol is API you
  owe support for at the next major.** An accidental export is a breaking change waiting
  to happen. A test that enumerates the exported surface is what makes adding one a
  deliberate act.
- **Nullable type aliases.** Google's "a type alias must not include `|null` or
  `|undefined`" is the rule that keeps `strictNullChecks` honest across a package
  boundary. Where `noUncheckedIndexedAccess` is on, do not defeat it with an alias that
  smuggles `undefined` past the point where it should have been handled.

## The rules you will actually reach for

### Types

- **`interface` for object shapes.** `type` for unions, tuples, primitives, mapped and
  conditional types. A published package is overwhelmingly `export interface` already, so
  match it. (Interfaces also produce better editor display and faster checks.)
- **Use structural types, and annotate at the declaration.** `const foo: Foo = {…}` puts
  the error where the object is written; an inferred `const foo = {…}` puts it at every
  call site instead.
- **Never `{}`.** It means "any non-nullish value". Use `unknown`, `Record<string, T>`, or
  `object`, whichever you actually meant.
- **`T[]` and `readonly T[]` for simple element types**, `Array<T>` / `ReadonlyArray<T>`
  when the element type contains braces, parens or a union. The rule applies at each level
  of nesting.
- **Optional over `| undefined`.** `milk?: Whole` rather than `milk: Whole | undefined`:
  the optional form lets a caller omit the key. In a published interface that difference is
  visible to every consumer.
- **No return-type-only generics.** `function parse<T>(s: string): T` is a cast wearing a
  hat. If you must call an API shaped that way, always pass the type argument explicitly.
- **Rely on inference for trivially inferred types**, annotate when the expression is
  complex enough that a reader would have to run the checker in their head. Do annotate
  when inference would land on `unknown` (`new Set<string>()`).

### Assertions

`x as Foo` and `y!` are **unsafe**: they silence the checker and insert nothing at runtime.
Prefer a real check (`if (x instanceof Foo)`, `if (y)`). When a local property genuinely
makes the assertion safe, say so in a comment on the line above: *why*, not *what*. Every
`as unknown as` site carries one; that is the bar.

Assertions must use `as`, never angle brackets. Object literals use annotations, not
assertions: `const foo: Foo = {…}`, never `{…} as Foo`, because the assertion form silently
accepts a missing field.

### Modules

- **Named exports only.** No `export default` outside tool configs. No `namespace`. No
  `import x = require(…)`. No `export let`; export a getter if a binding must change.
- **`import type` is explicit** (`verbatimModuleSyntax`). A value import of something only
  used as a type is a runtime dependency you did not intend, and it can drag a renderer
  into a package that must not have one.
- **Relative imports within a package**, and keep the `../../../` count low. Cross-package
  goes through the package name, so it resolves the way a consumer's will.
- Import order is the formatter's, configured where the repository configures it (`sortImports`):
  node builtins, third-party, `@mountaya/*`, then relative. Do not hand-sort.

### Naming

`UpperCamelCase` for classes, interfaces, types, enums, type parameters and React
components. `lowerCamelCase` for variables, parameters, functions, methods, properties.
`CONSTANT_CASE` for module-level constants and enum values, and *only* module level: a
constant declared inside a function is `lowerCamelCase` because it is instantiated more
than once. No `#private` fields; use `private`.

Names describe *what*, not *how*. No `_` prefixes or suffixes, with one exception: a
deliberate type-level assertion, a dead value whose only job is to fail compilation.

### Language

- `const` by default, `let` when reassigned, never `var`.
- `===` / `!==` always. The one exception is `== null` to catch both nullish values.
- Braced blocks for all control flow. `for…of` over arrays; `for…of Object.keys/values/entries`
  over objects; never bare `for…in`.
- Only ever `throw new Error(...)` or a subclass. A non-`Error` throw carries no stack,
  and `Promise.reject(obj)` is the same mistake.
- Never `new String/Number/Boolean`. Call them as functions to coerce; `!!` is fine.
- Spread only objects into objects and iterables into arrays; never spread a
  possibly-`undefined` value into an object literal.
- Prefer `Map`/`Set` over object-as-dictionary. Use `Record<K, V>` when the keys are
  statically known.
- Function declarations for named functions; arrow functions where a type annotation or
  lexical `this` requires one.

### Comments

Document *why*, not *what*; the code already says what. Use JSDoc (`/** … */`) for
anything exported, because it is what a consumer sees in their editor, and line comments
(`//`) for implementation notes. A tag occupies its own line. Do not restate a type in
prose; the signature is not going to drift, and the sentence is.

Some comments carry an unusual load: they explain a failure a guard test is catching, or a
race a build-graph edge closes. When you change one of those mechanisms, the comment is
part of the change.

## Checklist before you call a change done

1. Nothing new is exported that a consumer does not need.
2. No `any`, no bare `unknown` in a signature, no `@ts-*` suppression, no unexplained
   assertion.
3. Object shapes are `interface`; unions and mapped types are `type`.
4. Type-only imports say `import type`.
5. New exports are reflected in the test that enumerates the surface, and in the
   package README (whose snippets are compiled).
6. `npm run lint`, and if it complains about formatting, `npm run format`, not a manual fix.

Full rule set with examples: `reference.md`.
