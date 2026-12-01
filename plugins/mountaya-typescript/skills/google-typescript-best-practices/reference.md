# Google TypeScript Style: full reference

Condensed from <https://google.github.io/styleguide/tsguide.html>, with `[Mountaya]` notes
where Mountaya departs from the guide, or where a rule carries extra weight for a published
package.

RFC 2119 terminology: *must*, *must not*, *should*, *should not*, *may*. "Prefer" and
"avoid" mean *should* and *should not*.

---

## 1. Source file structure

A file is, **in order**, with exactly one blank line between present sections:

1. Copyright, if present
2. `@fileoverview` JSDoc, if present
3. Imports
4. Implementation

UTF-8. The ASCII space (0x20) is the only whitespace character outside line terminators.
Use the real Unicode character (`const units = "μs"`), not an escape, unless the character
is non-printable, and then escape it *and* comment it (`"﻿" // byte order mark`).

### Imports

Four forms, and only these:

```ts
import * as ns from "./ns";        // namespace
import { Foo } from "./foo";        // named
import Foo from "./foo";            // default: third-party only, never our own
import "./side-effect";             // side-effect only
```

- **Named imports** for symbols used often or with clear names; alias with `as` when a
  name is ambiguous.
- **Namespace imports** when pulling many symbols from a large API, so the module name
  does the namespacing (`tableview.Item` beats five aliased names). A namespace import is
  *not* a wildcard import: every export becomes a property of the name.
- **Relative paths** (`./sibling`, `../parent/file`) within a logical project, so the
  project can move. Limit `../../../` depth.
- **No `import x = require(…)`**, ever. ES module syntax only.

`[Mountaya]` `verbatimModuleSyntax` is on: a type-only import **must** say `import type`. This
is not cosmetic. A value import pulls a runtime dependency, and that can drag a renderer into
a package whose boundary test forbids one. Import *order* is the formatter's (`sortImports`):
builtins, third-party, `@mountaya/*`, relative. Never hand-sort.

### Exports

**Named exports in all code. No default exports.** A default export has no canonical name,
so `import Foo from "./bar"` and `import Bar from "./bar"` are both legal and neither errors
when the symbol is gone. Named imports fail loudly instead.

Default exports also push people to bundle everything into one class-as-namespace. Use file
scope for namespacing.

`[Mountaya]` `export default` exists only in a tool's own config file, where the tool
requires it.

**Export visibility.** TypeScript cannot restrict visibility of an exported symbol, so only
export what is used outside the module, and minimise the exported surface.

`[Mountaya]` This is the single most consequential rule in the file. Every exported symbol is
a public API commitment. A test that enumerates the exported surface pins it precisely, so
widening the surface is a deliberate, reviewed act rather than a side effect.

**Mutable exports are disallowed.** `export let` is out. Under ES modules importers observe
the change; under TypeScript re-export they may not. Export a getter:

```ts
let foo = 3;
export function getFoo() {
  return foo;
}
```

For a conditional export, do the condition first and export the result as `const`:

```ts
function pickApi() {
  return useOtherApi() ? OtherApi : RegularApi;
}
export const SOME_API = pickApi();
```

### Modules, not namespaces

`namespace Foo { … }` is disallowed except to interface with third-party code. Also
disallowed: `/// <reference path="…"/>` and `module Foo { … }`. Separate files are the
namespacing mechanism.

---

## 2. Type system

### `interface` over type-literal alias

For **object** shapes, declare an interface:

```ts
interface User {
  firstName: string;
  lastName: string;
}
```

not

```ts
type User = { firstName: string; lastName: string };
```

They are nearly equivalent, so pick one; interfaces additionally have better display and
performance characteristics in the checker. Use `type` for what an interface cannot model:
unions, tuples, primitives, mapped and conditional types, and repetitive type expressions.

### Structural types

TypeScript is structural, not nominal. When you build a value to satisfy a type, **annotate
at the declaration**:

```ts
const foo: Foo = { a: 123, b: "abc" };  // error lands here
const badFoo = { a: 123, b: "abc" };    // error lands at every call site instead
```

Define structural types with interfaces, not classes: a class used as a type drags its
implementation into the contract.

### `any`

`[Mountaya]` **Banned.** Google permits `any` with justification; Mountaya does not. Keep
shipped source at zero.

When you would reach for it:

- `unknown` when the value genuinely is unknown, narrowed immediately by a type guard.
- A declared `interface` for external JSON.
- A generic parameter when the code truly does not care about the type, but see
  "return-type-only generics".

### `unknown`

Legitimate only at a real boundary (a parsed response, an untyped third-party callback),
and narrowed in the same expression that produces it. **A published interface must never
have an `unknown` field**: it un-checks every consumer that touches it, and no amount of
documentation puts the checking back.

### `{}`

Means "any non-nullish value" and is almost never what you meant. Prefer:

- `unknown`: any value at all, including nullish
- `Record<string, T>`: dictionary-shaped, explicit about `T`
- `object`: non-nullish functions and objects, no assumption about properties

### `Array<T>`

Syntax sugar for simple element types (alphanumerics and dots), long form for anything with
braces, parens or a union. Applies at every level of nesting:

```ts
let a: string[];
let b: readonly string[];
let d: string[][];
let e: Array<{ n: number; s: string }>;
let f: Array<string | number>;
let i: ReadonlyArray<string[]>;
let j: Array<readonly string[]>;
```

### Indexable types

Label the key. The label is documentation and nothing else, which is exactly why it must
be meaningful:

```ts
const fileSizes: { [fileName: string]: number } = {};   // good
const users: { [key: string]: number } = {};            // useless label
```

Prefer `Map` and `Set` over object-as-dictionary: objects have surprising behaviour and
only string keys. `Record<Keys, ValueType>` is for statically-known key sets, which is a
different thing from an associative array.

### Undefined and null

- **Prefer optional (`?`) over `| undefined`** for parameters and fields. Optional lets a
  caller omit the key; `| undefined` forces them to write it.
- **A type alias must not include `| null` or `| undefined`.** Add it where the alias is
  used, not where it is declared. A nullable alias hides which values may be absent and
  usually means null is travelling too many layers from its source.

```ts
type CoffeeResponse = Latte | Americano;                     // good
getLatte(): CoffeeResponse | undefined { … }

type CoffeeResponse = Latte | Americano | undefined;         // bad
```

For classes, prefer initialising fields over making them optional.

### Type inference

Rely on it for trivially inferred types; annotate when the expression is complex enough
that a reader would have to run the checker:

```ts
const x = 15;                                   // good
const x: boolean = true;                        // noise
const x: Set<string> = new Set();               // noise
const x = new Set<string>();                    // good, otherwise unknown
const value: string[] = await rpc.get().map();  // good, non-obvious
```

### Return-type-only generics

Avoid them. `function parse<T>(s: string): T` is an unchecked cast with a type parameter
in front of it. When calling an existing API shaped that way, always pass the type
argument explicitly rather than letting the call site infer it.

---

## 3. Assertions and suppressions

### Type and non-nullability assertions

`x as SomeType` and `y!` are **unsafe**: they silence the checker and insert no runtime
check, so they crash at runtime instead of failing to compile. Prefer a real check:

```ts
if (x instanceof Foo) x.foo();
if (y) y.bar();
```

When a local property genuinely makes the assertion safe, keep it and say why:

```ts
// x is a Foo, because the caller narrowed on `kind` two frames up.
(x as Foo).foo();
```

Assertions **must** use `as`, never `<Foo>x`, because the `as` form forces parentheses when
you then access a member, which is a readability property rather than a syntax preference.

### Object literals: annotate, do not assert

```ts
const foo: Foo = { a: 123 };   // error if a field is missing
const foo = { a: 123 } as Foo; // silently accepts a missing field
```

### `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`

Do not use them. A compiler error is usually a symptom of something bigger, and a
suppression makes the surrounding types unpredictable. Google permits `@ts-expect-error`
in unit tests reluctantly; `[Mountaya]` **it is not permitted anywhere, tests included**.
When a test must exercise an unchecked runtime value, cast that single expression and
comment it.

---

## 4. Language features

### Local variables

`const` by default, `let` when reassigned, **never `var`** (function-scoped, and a
reliable source of confusing bugs). Never use a variable before its declaration. One
variable per declaration, no `let a = 1, b = 2`.

### Control structures

- Braced blocks always, even for one statement. Exception: a one-line `if (x) x.doFoo();`.
- **`===` / `!==` always.** Exception: `== null` / `!= null` to cover null and undefined
  together.
- Avoid assignment inside a control statement; when it is genuinely wanted, double the
  parens (`while ((x = next()))`) to show it was intentional.
- `for…of` over arrays. `for…of Object.keys/values/entries(obj)` over objects. `for…in`
  only on dict-style objects and only with a `hasOwnProperty` guard, and never over an
  array, where it yields string indices.

### Exceptions

- Prefer throwing over ad-hoc error channels (error-out params, `{ error }` result objects).
- **Always `new Error(...)`**, never `Error(...)`.
- **Only throw `Error` subclasses.** A thrown string carries no stack. Same for
  `Promise.reject(obj)`, which is `throw obj` in an async function.
- Define custom error classes when `Error` is not specific enough. `[Mountaya]` In a
  published package the error taxonomy is itself API: extend the declared hierarchy rather
  than throwing a bare `Error` from a new code path.

### Primitives and coercion

- `String(x)`, `Boolean(x)`, `!!x`, template literals. Never `new String/Number/Boolean`,
  because `new Boolean(false)` is truthy.
- Never coerce an enum value with `Boolean()` or `!!`: the first member is `0` and
  therefore falsy. Compare explicitly.
- Template literals over multi-part concatenation. No line continuations (a trailing
  backslash inside a string literal).
- `[Mountaya]` Double quotes, the formatter's default. Google's single-quote rule does not apply.

### Objects and arrays

- Spread only objects into object literals and iterables into array literals. Never spread
  a possibly-`undefined` value (`{ ...(flag && obj) }` is a bug); hoist the conditional.
- Avoid spreading values with a non-`Object` prototype: only enumerable own properties are
  copied.
- Destructuring: prefer object over array destructuring for multiple values, since it names
  each element. An optional destructured array parameter defaults to `[]` with defaults on
  the left: `function f([a = 4, b = 2] = []) {}`.
- Do not mix quoted/computed and unquoted keys in one object literal.

### Functions

- **Function declarations for named functions.** Arrow functions where an explicit type
  annotation or lexical `this` requires one, and for callbacks.
- `[Mountaya]` React components are function declarations, `UpperCamelCase`, and never
  `React.FC` (which forces an implicit `children` and blocks generic components). In
  React 19 there is no `forwardRef`: `ref` is an ordinary prop.

### Classes

- **No `#private` fields.** Use `private`: `#` down-levels badly and buys nothing when the
  checker enforces visibility.
- Mark never-reassigned properties `readonly`.
- Use parameter properties (`constructor(private readonly svc: Svc) {}`) rather than
  plumbing an obvious initializer.
- Initialise non-parameter members where declared; that often removes the constructor.
- Accessors: at least one of a getter/setter pair must do real work. A pass-through pair
  that only hides a field should just be a public (or `readonly`) property. Never define
  accessors with `Object.defineProperty`.
- Computed properties only for symbols. Define `[Symbol.iterator]` on anything logically
  iterable.

### Decorators

Do not define new decorators. Only use a framework's. They diverged from the TC39 proposal
and carry known unfixed bugs. `[Mountaya]` Do not introduce one.

---

## 5. Naming

| Style | Category |
|---|---|
| `UpperCamelCase` | class, interface, type, enum, decorator, type parameter, TSX component |
| `lowerCamelCase` | variable, parameter, function, method, property, module alias |
| `CONSTANT_CASE` | module-level constants, enum values |
| `#ident` | never used |

**`CONSTANT_CASE` is for module level only.** A value that can be instantiated more than
once over the program's lifetime (a local in a function, a static on a class nested in a
function) is `lowerCamelCase`, even if it is `const`. `CONSTANT_CASE` signals *intent* not
to modify; it does not require deep freezing.

Type parameters may be a single uppercase letter (`T`) or `UpperCamelCase`.

Descriptive names over abbreviations. No `_` prefix or suffix for privacy. Do not encode
the type in the name.

---

## 6. Comments and documentation

- **JSDoc (`/** … */`) for anything exported**: it is what a consumer sees in their
  editor. Line comments (`//`) for implementation notes.
- Multi-line JSDoc uses `/**` and `*/` on their own lines. A tag occupies its own line and
  may not be combined.
- Do not restate types in prose. The signature will not drift; the sentence will.
- Document **why**, not what. `[Mountaya]` Many comments explain a failure mode a guard
  test catches, or a race a build-graph edge closes. When you change one of those
  mechanisms, updating the comment is part of the change, not a follow-up.
- `[Mountaya]` No counts in prose or READMEs. A number is right the day it is written and
  wrong forever after.

---

## 7. Toolchain notes for a published package

- `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`,
  `isolatedModules`, `useDefineForClassFields`, `verbatimModuleSyntax`: all on.
- `types: []` in the shipped config: **`@types/node` must not reach shipped source.** A
  package that also runs in browsers and React Native compiles a stray `Buffer` or
  `process` on the developer's machine and fails on the consumer's. Tests get Node types
  from their own `tsconfig.test.json`.
- A `lib` wide enough for every package (`["ES2023", "DOM", "DOM.Iterable"]`) is wider than
  most of them need. It is **not** a licence to touch `document`, `window` or
  `localStorage`: a boundary test holds that line by scanning source.
- `skipLibCheck: true` means hand-written `.d.ts` files are not checked by `tsc`. A gate
  that compiles the README snippets is what checks the preludes; a green `tsc` does not
  cover them.
