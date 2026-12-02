import stylelint from "stylelint";
import { describe, expect, it } from "vite-plus/test";

import config from "../../stylelint.config.mjs";
import { PROPERTY_ORDER } from "./cssOrder.mjs";

/**
 * The style sheets' rules, each held to one violation it has to report.
 *
 * A plugin that did not load, or a rule whose option a release renamed, reports nothing and answers
 * as a clean sheet does. So each rule the configuration states is planted and has to be reported.
 */

/** One violation per rule, in the smallest sheet that holds it. */
const VIOLATIONS = {
  "at-rule-no-unknown": "@nonsense a { color: red; }",
  "block-no-empty": "a {}",
  "custom-property-no-missing-var-function": ":root { --a: red; } a { color: --a; }",
  "declaration-block-no-duplicate-custom-properties": "a { --a: 1px; --a: 2px; }",
  "declaration-block-no-duplicate-properties": "a { color: red; color: blue; }",
  "declaration-block-no-shorthand-property-overrides": "a { padding-left: 1px; padding: 2px; }",
  "declaration-no-important": "a { color: red !important; }",
  "font-family-no-duplicate-names": "a { font-family: Arial, Arial, serif; }",
  "font-family-no-missing-generic-family-keyword": "a { font-family: Arial; }",
  "function-linear-gradient-no-nonstandard-direction":
    "a { background: linear-gradient(top, red, blue); }",
  "function-no-unknown": "a { inline-size: nonsense(1px); }",
  "keyframe-block-no-duplicate-selectors": "@keyframes a { 0% { top: 0; } 0% { top: 1px; } }",
  "keyframe-declaration-no-important": "@keyframes a { from { top: 0 !important; } }",
  "media-feature-name-no-unknown": "@media (nonsense: 1px) { a { color: red; } }",
  "media-type-no-deprecated": "@media tv { a { color: red; } }",
  "named-grid-areas-no-invalid": 'a { grid-template-areas: "a b" "c"; }',
  "no-descending-specificity": ".a .b { color: red; }\n.b { color: blue; }",
  "no-duplicate-at-import-rules": '@import "a.css";\n@import "a.css";',
  "no-invalid-position-at-import-rule": 'a { color: red; }\n@import "a.css";',
  "no-irregular-whitespace": "a { color: red; }",
  "order/order": "a { color: red; --a: 1px; }",
  "order/properties-order": "a { color: red; position: absolute; }",
  "property-no-unknown": "a { nonsense: 1px; }",
  "selector-anb-no-unmatchable": "a:nth-child(0n) { color: red; }",
  "selector-pseudo-class-no-unknown": "a:nonsense { color: red; }",
  "selector-pseudo-element-no-unknown": "a::nonsense { color: red; }",
  "selector-type-no-unknown": "nonsense { color: red; }",
  "unit-no-unknown": "a { inline-size: 1nonsense; }",
};

const reportsOf = async (code) => {
  const { results } = await stylelint.lint({ code: `${code}\n`, config });

  return results.flatMap(({ invalidOptionWarnings, parseErrors, warnings }) => [
    ...warnings.map(({ rule }) => rule),
    ...parseErrors.map(({ text }) => text),
    ...invalidOptionWarnings.map(({ text }) => text),
  ]);
};

describe("the style rules", () => {
  it("each have a violation", () => {
    expect(Object.keys(config.rules).filter((rule) => !(rule in VIOLATIONS))).toEqual([]);
    expect(Object.keys(config.rules).length).toBeGreaterThan(20);
  });

  it.each(Object.keys(config.rules))("%s reports it", async (rule) => {
    expect(await reportsOf(VIOLATIONS[rule])).toContain(rule);
  });

  it("report nothing of a sheet in order, and an excuse nothing needs", async () => {
    expect(
      await reportsOf("a {\n  --b: 1px;\n\n  position: absolute;\n  color: var(--b);\n}"),
    ).toEqual([]);

    const unneeded = await stylelint.lint({
      code: "/* stylelint-disable-next-line unit-no-unknown -- planted. */\na {\n  color: red;\n}\n",
      config,
    });
    expect(unneeded.errored).toBe(true);
  });

  it("are handed the order every property is named in once", () => {
    const named = PROPERTY_ORDER.flat();

    expect(named.length).toBeGreaterThan(400);
    expect(named.filter((name, index) => named.indexOf(name) !== index)).toEqual([]);
  });
});
