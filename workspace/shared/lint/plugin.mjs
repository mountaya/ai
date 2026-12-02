// The lint rules Oxlint does not have, written for its plugin API.
//
// Oxlint loads this file through `jsPlugins` (`scripts/lint/rules.mjs` names each rule), so a rule
// here reports in `npm run lint` and in the editor, and a line is excused with an
// `oxlint-disable` comment that names the rule, as for one of Oxlint's own.
//
// A rule reads the tree and nothing about types: the plugin API has none to offer.

import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join } from "node:path";

import { definePlugin, defineRule } from "vite-plus/lint/plugins";

import { compareNames, inOrder } from "./order.mjs";
import { HANDLERS } from "./rules.mjs";

/** A rule with one message, which is the sentence a reader is given. */
const rule = (message, create, { fixable, schema = [] } = {}) =>
  defineRule({
    create: (context) =>
      create(context, (node, extra = {}) => context.report({ messageId: "found", node, ...extra })),
    meta: {
      ...(fixable ? { fixable: "code" } : {}),
      messages: { found: message },
      schema,
      type: "problem",
    },
  });

const isIdentifier = (node, name) => node?.type === "Identifier" && node.name === name;

/** What an expression is under the optional chain it may be written as. */
const unchained = (node) => (node?.type === "ChainExpression" ? node.expression : node);

/** The text a node is, where it is written out: a string, or a template with nothing to fill in. */
const staticText = (node) =>
  node?.type === "Literal" && typeof node.value === "string"
    ? node.value
    : node?.type === "TemplateLiteral" && node.expressions.length === 0
      ? node.quasis[0].value.cooked
      : undefined;

/** The name of the member a node reads, whichever of its spellings it is written in. */
const memberName = ({ computed, property }) =>
  computed ? staticText(property) : property.type === "Identifier" ? property.name : undefined;

/** The words of a list written as one text. */
const words = (text) => text.split(" ");

/** Calls `visit` with a node and every node under it, until it answers false for one. */
const walk = (node, { visitorKeys }, visit) => {
  if (visit(node) === false) {
    return;
  }
  for (const key of visitorKeys[node.type] ?? []) {
    for (const child of [node[key]].flat()) {
      if (child) {
        walk(child, { visitorKeys }, visit);
      }
    }
  }
};

/** Whether a name is one nothing in the file declares. */
const isUndeclared = ({ getScope }, node) => {
  const reference = getScope(node).references.find(({ identifier }) => identifier === node);

  return reference !== undefined && (reference.resolved?.defs.length ?? 0) === 0;
};

const isFunction = (node) =>
  node.type === "FunctionDeclaration" ||
  node.type === "FunctionExpression" ||
  node.type === "ArrowFunctionExpression";

const isLoop = (node) =>
  node.type === "ForStatement" ||
  node.type === "ForInStatement" ||
  node.type === "ForOfStatement" ||
  node.type === "WhileStatement" ||
  node.type === "DoWhileStatement";

const attribute = (element, name) =>
  element.attributes.find(
    (node) =>
      node.type === "JSXAttribute" && node.name.type === "JSXIdentifier" && node.name.name === name,
  );

/** What an attribute is written with: a node of the tree, or nothing where it is written bare. */
const attributeValue = (node) =>
  node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value;

/** What an attribute says, where it is written in the tree: a text, or nothing for an expression. */
const attributeText = (node) => {
  if (node === undefined) {
    return undefined;
  }
  const value = attributeValue(node);

  return value === null
    ? "true"
    : value.type === "Literal"
      ? String(value.value)
      : staticText(value);
};

/** Whether an attribute is written with a value that leaves it out: `{undefined}` or `{null}`. */
const isOmitted = (node) => {
  const value = attributeValue(node);

  return isIdentifier(value, "undefined") || (value?.type === "Literal" && value.value === null);
};

/** The name of an element the document has, nothing for a component or a custom element. */
const nativeName = ({ name }) =>
  name.type === "JSXIdentifier" && /^[a-z][a-z0-9]*$/.test(name.name) ? name.name : undefined;

/** The name of an element the document has or defines, nothing for a component. */
const elementName = ({ name }) =>
  name.type === "JSXIdentifier" && /^[a-z]/.test(name.name) ? name.name : undefined;

/** Whether a spread is written after a node, which may then say otherwise. */
const spreadAfter = (element, node) =>
  element.attributes
    .slice(element.attributes.indexOf(node) + 1)
    .some(({ type }) => type === "JSXSpreadAttribute");

/** Whether an element is hidden from assistive technology, or may be. */
const isHidden = (element) => {
  const hidden = attribute(element, "aria-hidden");

  return (
    hidden !== undefined &&
    attributeText(hidden) !== "false" &&
    !isOmitted(hidden) &&
    !spreadAfter(element, hidden)
  );
};

// ---------------------------------------------------------------------------
// Dependencies

const manifests = new Map();

/** The closest manifest above a directory: every package it declares, and its own name. */
const manifestAbove = (directory) => {
  const known = manifests.get(directory);
  if (known !== undefined) {
    return known;
  }

  const file = join(directory, "package.json");
  let found;
  if (existsSync(file)) {
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    found = {
      declared: new Set(
        ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap(
          (field) => Object.keys(manifest[field] ?? {}),
        ),
      ),
      name: manifest.name,
    };
  } else {
    const parent = dirname(directory);
    found = parent === directory ? { declared: new Set(), name: undefined } : manifestAbove(parent);
  }
  manifests.set(directory, found);

  return found;
};

/** The package a specifier names, or nothing for a path, an alias, a protocol or a Node module. */
const packageOf = (specifier) => {
  if (/^[./#~]/.test(specifier) || specifier.startsWith("@/") || /^[a-z]+:/i.test(specifier)) {
    return undefined;
  }
  const [scope, name] = specifier.split("/");
  const answer = scope.startsWith("@") ? `${scope}/${name ?? ""}` : scope;

  return builtinModules.includes(scope) || !/^(?:@[\w.-]+\/)?[\w.-]+$/.test(answer)
    ? undefined
    : answer;
};

/** The types package of a package, which a types-only import is declared by. */
const typesOf = (name) => `@types/${name.replace(/^@([^/]+)\//, "$1__")}`;

const noUndeclaredDependencies = rule(
  "This package is not in the closest package.json, so it resolves only where another package happens to bring it. Declare it there.",
  (context, report) => {
    const { declared, name } = manifestAbove(dirname(context.filename));
    const check = (source) => {
      const specifier = source?.type === "Literal" ? source.value : undefined;
      const wanted = typeof specifier === "string" ? packageOf(specifier) : undefined;
      if (
        wanted !== undefined &&
        wanted !== name &&
        !declared.has(wanted) &&
        !declared.has(typesOf(wanted))
      ) {
        report(source);
      }
    };

    return {
      CallExpression: (node) => {
        if (isIdentifier(node.callee, "require") && node.arguments.length === 1) {
          check(node.arguments[0]);
        }
      },
      ExportAllDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ImportDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source ?? node.argument?.literal),
    };
  },
);

// ---------------------------------------------------------------------------
// Accessibility
//
// What an element is announced as, from the two specifications that say so: WAI-ARIA 1.2 for what a
// role supports, HTML-AAM for the role an element has of its own.

/** The attributes every role supports. */
const GLOBAL = new Set(
  words(
    "atomic busy controls current describedby description details disabled dropeffect errormessage flowto grabbed haspopup hidden invalid keyshortcuts live owns relevant",
  ),
);

/** The attributes that name an element, and the roles nothing may name: their text is announced. */
const NAMING = new Set(words("braillelabel label labelledby"));
const UNNAMED = new Set(
  words(
    "caption code definition deletion emphasis generic insertion mark none paragraph strong subscript superscript term time",
  ),
);

/** The attributes that say what kind of thing an element is, which a generic one is no kind of. */
const DESCRIBING = new Set(words("brailleroledescription roledescription"));

/** What each role supports over what every role does. A role that is not here supports no more. */
const SUPPORTED = Object.fromEntries(
  Object.entries({
    alertdialog: "modal",
    application: "activedescendant expanded",
    article: "posinset setsize",
    button: "expanded pressed",
    cell: "colindex colspan rowindex rowspan",
    checkbox: "checked expanded readonly required",
    columnheader: "colindex colspan expanded readonly required rowindex rowspan selected sort",
    combobox: "activedescendant autocomplete expanded readonly required",
    dialog: "modal",
    grid: "activedescendant colcount multiselectable readonly rowcount",
    gridcell: "colindex colspan expanded readonly required rowindex rowspan selected",
    group: "activedescendant",
    heading: "level",
    link: "expanded",
    listbox: "activedescendant expanded multiselectable orientation readonly required",
    listitem: "posinset setsize",
    menu: "activedescendant orientation",
    menubar: "activedescendant orientation",
    menuitem: "expanded posinset setsize",
    menuitemcheckbox: "checked expanded posinset setsize",
    menuitemradio: "checked expanded posinset setsize",
    meter: "valuemax valuemin valuenow valuetext",
    option: "checked posinset selected setsize",
    progressbar: "valuemax valuemin valuenow valuetext",
    radio: "checked posinset setsize",
    radiogroup: "activedescendant orientation readonly required",
    row: "activedescendant colindex expanded level posinset rowindex selected setsize",
    rowheader: "colindex colspan expanded readonly required rowindex rowspan selected sort",
    scrollbar: "orientation valuemax valuemin valuenow valuetext",
    searchbox: "activedescendant autocomplete multiline placeholder readonly required",
    separator: "orientation valuemax valuemin valuenow valuetext",
    slider: "orientation readonly valuemax valuemin valuenow valuetext",
    spinbutton: "activedescendant readonly required valuemax valuemin valuenow valuetext",
    switch: "checked expanded readonly required",
    tab: "expanded posinset selected setsize",
    table: "colcount rowcount",
    tablist: "activedescendant multiselectable orientation",
    textbox: "activedescendant autocomplete multiline placeholder readonly required",
    toolbar: "activedescendant orientation",
    tree: "activedescendant multiselectable orientation required",
    treegrid: "activedescendant colcount multiselectable orientation readonly required rowcount",
    treeitem: "checked expanded level posinset selected setsize",
  }).map(([role, attributes]) => [role, new Set(words(attributes))]),
);

/** The roles that support nothing over what every role does. */
const PLAIN = new Set(
  words(
    "alert banner blockquote caption code complementary contentinfo definition deletion directory document emphasis feed figure form generic img insertion list log main marquee math navigation none note paragraph presentation region rowgroup search status strong subscript superscript tabpanel term time timer tooltip",
  ),
);

/** The attributes ARIA has, without their prefix. */
const ARIA = new Set([
  ...GLOBAL,
  ...NAMING,
  ...DESCRIBING,
  ...Object.values(SUPPORTED).flatMap((attributes) => [...attributes]),
]);

/** The elements each role is the own one of, where the element's attributes have no say in it. */
const OWNERS = {
  article: "article",
  blockquote: "blockquote",
  button: "button",
  caption: "caption figcaption legend",
  cell: "td",
  code: "code",
  columnheader: "th",
  complementary: "aside",
  definition: "dd",
  deletion: "del s",
  dialog: "dialog",
  document: "html",
  emphasis: "em",
  figure: "figure",
  form: "form",
  generic: "b bdi bdo body data div footer header i pre q samp small span u",
  group: "address details fieldset hgroup optgroup",
  heading: "h1 h2 h3 h4 h5 h6",
  insertion: "ins",
  list: "menu ol ul",
  listbox: "datalist",
  listitem: "li",
  main: "main",
  mark: "mark",
  meter: "meter",
  navigation: "nav",
  option: "option",
  paragraph: "p",
  progressbar: "progress",
  row: "tr",
  rowgroup: "tbody tfoot thead",
  search: "search",
  separator: "hr",
  status: "output",
  strong: "strong",
  subscript: "sub",
  superscript: "sup",
  table: "table",
  term: "dfn dt",
  textbox: "textarea",
  time: "time",
};

/** The types of an input each role is the own one of. */
const INPUTS = {
  button: "button image reset submit",
  checkbox: "checkbox",
  radio: "radio",
  searchbox: "search",
  slider: "range",
  spinbutton: "number",
  textbox: "email tel text url",
};

const byMember = (groups) =>
  Object.fromEntries(
    Object.entries(groups).flatMap(([group, members]) =>
      words(members).map((member) => [member, group]),
    ),
  );

const OWN_ROLES = byMember(OWNERS);
const INPUT_ROLES = byMember(INPUTS);

/** The role an element has when nothing gives it one, or nothing where it has none. */
const ownRole = (opening) => {
  const name = elementName(opening);
  const has = (attributeName) => attribute(opening, attributeName) !== undefined;

  if (name === "a" || name === "area") {
    return has("href") ? "link" : "generic";
  }
  if (name === "img") {
    return attributeText(attribute(opening, "alt")) === "" ? "presentation" : "img";
  }
  if (name === "input") {
    const type = attribute(opening, "type");

    return has("list")
      ? "combobox"
      : type === undefined
        ? "textbox"
        : INPUT_ROLES[attributeText(type) ?? "text"];
  }
  if (name === "section") {
    return has("aria-label") || has("aria-labelledby") || has("title") ? "region" : "generic";
  }
  if (name === "select") {
    const several = has("multiple") || Number(attributeText(attribute(opening, "size"))) > 1;

    return several ? "listbox" : "combobox";
  }

  return OWN_ROLES[name];
};

/** The first role an element is given that ARIA has. */
const givenRole = (opening) =>
  words(attributeText(attribute(opening, "role")) ?? "").find(
    (role) => Object.hasOwn(SUPPORTED, role) || PLAIN.has(role),
  );

const roleSupportsAriaProps = rule(
  "What this element is announced as does not support this attribute. Give the element the role that does, or leave the attribute out.",
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      const given = givenRole(node);
      if (elementName(node) === undefined || (nativeName(node) ?? given) === undefined) {
        return;
      }
      const role = given ?? ownRole(node);
      const supports = (name) =>
        GLOBAL.has(name) ||
        (NAMING.has(name) && !UNNAMED.has(role)) ||
        (DESCRIBING.has(name) && role !== "generic") ||
        (name === "expanded" && role === undefined && nativeName(node) === "svg") ||
        SUPPORTED[role]?.has(name) === true;

      for (const each of node.attributes) {
        const name = each.type === "JSXAttribute" ? /^aria-(.+)$/.exec(each.name.name)?.[1] : "";
        if (ARIA.has(name) && !isOmitted(each) && !supports(name)) {
          report(each);
        }
      }
    },
  }),
);

/** The attributes that are a whole number, and whether -1 says that the number is not known. */
const INTEGERS = {
  "aria-colcount": true,
  "aria-colindex": false,
  "aria-colspan": false,
  "aria-level": false,
  "aria-posinset": false,
  "aria-rowcount": true,
  "aria-rowindex": false,
  "aria-rowspan": false,
  "aria-setsize": true,
};

/** The attributes that are a text or the id of another element, which nothing is neither of. */
const TEXTS = new Set(
  words(
    "activedescendant braillelabel brailleroledescription description details errormessage keyshortcuts label placeholder roledescription valuetext",
  ).map((name) => `aria-${name}`),
);

const ariaAttributes = rule(
  "Write an ARIA attribute in lower case, with a text that is not empty, an id without a space, or a whole number.",
  (_context, report) => ({
    JSXAttribute: (node) => {
      const { name } = node.name;
      if (typeof name !== "string" || !/^aria-/i.test(name)) {
        return;
      }
      const text = attributeText(node);
      const id = name === "aria-activedescendant" || name === "aria-errormessage";
      if (
        name !== name.toLowerCase() ||
        (TEXTS.has(name) && text === "") ||
        (id && text !== undefined && /\s/.test(text)) ||
        (Object.hasOwn(INTEGERS, name) &&
          /^-?[\d.]+$/.test(text ?? "") &&
          !/^\d+$/.test(text) &&
          !(INTEGERS[name] && text === "-1"))
      ) {
        report(node);
      }
    },
  }),
);

/** The elements a person operates, whatever role they are given. */
const OPERATED = new Set(
  words(
    "audio button canvas datalist embed input object option select summary textarea th tr video",
  ),
);

const isOperated = (opening) => {
  const name = nativeName(opening);

  return (
    (OPERATED.has(name) &&
      !(name === "input" && attributeText(attribute(opening, "type")) === "hidden")) ||
    ((name === "a" || name === "area") && attribute(opening, "href") !== undefined)
  );
};

/** The roles a person operates. */
const OPERABLE = new Set(
  words(
    "button checkbox columnheader combobox grid gridcell link listbox menu menubar menuitem menuitemcheckbox menuitemradio option radio radiogroup row rowheader scrollbar searchbox separator slider spinbutton switch tab tablist textbox tree treegrid treeitem",
  ),
);

/** The elements that hold a text or a section, and say so whatever role they are given. */
const TEXTUAL = new Set(
  words("b bdi bdo body data frame hgroup i link math q s samp search section small svg td u"),
);

/** The roles of a text, which an element a person operates is not. */
const TEXT_ROLES = new Set(words("code emphasis generic meter strong subscript superscript"));

const roleFitsElement = rule(
  "This role is of another kind than its element. Use the element the role is of, or a div.",
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      const role = attributeText(attribute(node, "role"));
      if (
        (TEXTUAL.has(nativeName(node)) && OPERABLE.has(role)) ||
        (isOperated(node) && TEXT_ROLES.has(role))
      ) {
        report(node);
      }
    },
  }),
);

/** The own roles `jsx-a11y/no-redundant-roles` has no element for, each with its own. */
const UNSTATED = {
  caption: /^(?:figcaption|legend)$/,
  definition: /^dd$/,
  document: /^html$/,
  generic: /./,
  group: /^address$/,
  main: /^main$/,
  presentation: /^img$/,
  term: /^dt$/,
};

const noRedundantRoles = rule(
  "The element has this role of its own. Remove the attribute.",
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      const role = attributeText(attribute(node, "role"));
      const name = nativeName(node);
      if (name !== undefined && role === ownRole(node) && UNSTATED[role]?.test(name)) {
        report(node);
      }
    },
  }),
);

/** The roles an element takes the focus for, so that a keyboard reaches it. */
const FOCUSED = new Set(
  words(
    "button checkbox columnheader combobox gridcell link menuitem menuitemcheckbox menuitemradio option radio row rowheader scrollbar searchbox slider switch tab textbox treeitem",
  ),
);

const interactiveSupportsFocus = rule(
  "A keyboard reaches an element of this role through the focus, which this one does not take. Give it a tabIndex.",
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      if (
        nativeName(node) !== undefined &&
        FOCUSED.has(attributeText(attribute(node, "role"))) &&
        attribute(node, "tabIndex") === undefined &&
        !isOperated(node) &&
        !/^(?:a|area)$/.test(nativeName(node))
      ) {
        report(node);
      }
    },
  }),
);

/** Whether an element takes the focus: by its own nature, or by an index that is not negative. */
const takesFocus = (opening) => {
  const index = attributeText(attribute(opening, "tabIndex"));

  return index === undefined
    ? isOperated(opening) && !/^(?:canvas|datalist|th|tr)$/.test(nativeName(opening))
    : nativeName(opening) !== undefined && Number(index) >= 0;
};

const noAriaHiddenOnFocusable = rule(
  "This element takes the focus, and a screen reader is told that it is not there. Remove aria-hidden, or take the element out of the tab order.",
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      if (attributeText(attribute(node, "aria-hidden")) === "true" && takesFocus(node)) {
        report(node);
      }
    },
  }),
);

const noStaticElementInteractions = rule(
  "This element is announced as nothing a person operates, and a handler makes it one. Use the element that is, a button for a click.",
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      const name = nativeName(node);
      const handled = HANDLERS.some((handler) => {
        const written = attribute(node, handler);

        return written !== undefined && !isOmitted(written);
      });
      const focused = name === "td" && Number(attributeText(attribute(node, "tabIndex"))) >= 0;
      if (name === undefined || !(handled || focused)) {
        return;
      }
      const role = attributeText(attribute(node, "role"));
      if (
        role === "generic" ||
        role === "presentation" ||
        (attribute(node, "role") === undefined && /^(?:abbr|footer|td)$/.test(name))
      ) {
        report(node);
      }
    },
  }),
);

/** Whether an expression renders something, or may. */
const isContent = (node) => {
  const text = staticText(node);

  return text === undefined
    ? !isIdentifier(node, "undefined") && (node.type !== "Literal" || Boolean(node.value))
    : text !== "";
};

/** Whether any of an element's children is announced, or may be. */
const hasContent = (children) =>
  children.some((child) =>
    child.type === "JSXText"
      ? /[^ \t\r\n]/.test(child.value)
      : child.type === "JSXExpressionContainer"
        ? isContent(child.expression)
        : child.type === "JSXFragment"
          ? hasContent(child.children)
          : child.type !== "JSXElement" ||
            nativeName(child.openingElement) === undefined ||
            !isHidden(child.openingElement),
  );

/** A rule on the elements of a name, which have to have something a screen reader announces. */
const announces = (message, isOne, named) =>
  rule(message, (_context, report) => ({
    JSXElement: ({ children, openingElement: opening, parent }) => {
      if (!isOne(nativeName(opening) ?? "")) {
        return;
      }
      const given = attribute(opening, "children");
      const label = named ? attributeText(attribute(opening, "aria-label")) : undefined;
      const announced =
        hasContent(children) ||
        attribute(opening, "dangerouslySetInnerHTML") !== undefined ||
        opening.attributes.some(({ type }) => type === "JSXSpreadAttribute") ||
        (given !== undefined && given.value !== null && isContent(attributeValue(given))) ||
        (named && attribute(opening, "aria-label") !== undefined && label !== "") ||
        // A component given the element as a prop renders it around children of its own.
        (parent.type === "JSXExpressionContainer" && parent.parent.type === "JSXAttribute");
      if (isHidden(opening) || !announced) {
        report(opening);
      }
    },
  }));

const headingHasContent = announces(
  "A heading with nothing to announce, or hidden from what announces it, is a level of the page with no name. Give it a text.",
  (name) => /^h[1-6]$/.test(name),
  true,
);

const anchorHasContent = announces(
  "A link with nothing to announce, or hidden from what announces it, is announced by its address. Give it a text.",
  (name) => name === "a",
  false,
);

const anchorIsValid = rule(
  "This link does something where it stands. Use a button.",
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      if (nativeName(node) !== "a" || attribute(node, "onClick") === undefined) {
        return;
      }
      const href = attribute(node, "href");
      const text = attributeText(href);
      if (
        href === undefined
          ? node.attributes.some(({ type }) => type === "JSXSpreadAttribute")
          : text !== undefined && text !== "#" && text.includes("#")
      ) {
        report(node);
      }
    },
  }),
);

const noAutofocus = rule(
  "Focus that moves on its own takes a reader away from where they are. Remove autoFocus, whatever it is given, outside a dialog or a popover.",
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      if (elementName(node) === undefined || attribute(node, "autoFocus") === undefined) {
        return;
      }
      for (let at = node.parent.parent; at; at = at.parent) {
        const opening = at.type === "JSXElement" ? at.openingElement : undefined;
        const popover = opening && attribute(opening, "popover");
        if (
          (opening && nativeName(opening) === "dialog") ||
          (popover && attributeText(popover) !== "false" && !isOmitted(popover))
        ) {
          return;
        }
      }
      report(attribute(node, "autoFocus"));
    },
  }),
);

/** The elements a label is of. */
const CONTROL = /^(?:button|input|meter|output|progress|select|textarea)$/;

/** Whether any of an element's children is one a test holds for, whatever is around it. */
const holds = (children, test) =>
  children.some(
    (child) =>
      test(child) ||
      ((child.type === "JSXElement" || child.type === "JSXFragment") &&
        holds(child.children, test)),
  );

const isComponent = ({ openingElement, type }) =>
  type === "JSXElement" && elementName(openingElement) === undefined;

/** Whether a node of a label says something of its own. */
const isLabelText = (node) =>
  node.type === "JSXText"
    ? node.value.trim() !== ""
    : node.type === "JSXElement"
      ? ["alt", "aria-label", "aria-labelledby"].some((name) =>
          attribute(node.openingElement, name),
        )
      : node.type === "JSXExpressionContainer";

const labelHasControl = rule(
  "A label is of a control, and says what it is for: name the control in htmlFor or put it inside, with a text.",
  (_context, report) => ({
    JSXElement: ({ children, openingElement: opening }) => {
      // `jsx-a11y/label-has-associated-control` takes an expression or a component for either.
      if (
        nativeName(opening) !== "label" ||
        !holds(children, (child) => child.type === "JSXExpressionContainer" || isComponent(child))
      ) {
        return;
      }
      const tied =
        attribute(opening, "htmlFor") !== undefined ||
        attribute(opening, "for") !== undefined ||
        holds(
          children,
          (child) =>
            child.type === "JSXElement" && CONTROL.test(nativeName(child.openingElement) ?? ""),
        );
      const said =
        holds(children, isLabelText) ||
        attribute(opening, "aria-label") !== undefined ||
        attribute(opening, "aria-labelledby") !== undefined;
      if (!tied || !said) {
        report(opening);
      }
    },
  }),
);

/** The attributes whose text decides what the rules on an element say. */
const READ =
  /^(?:alt|aria-[a-z]+|autoComplete|href|htmlFor|kind|lang|rel|role|scope|tabIndex|target|title|type)$/;

const noBracedText = rule(
  "The rules on this attribute read a text only where it is written as one. Write it in quotes.",
  (_context, report) => ({
    "JSXAttribute > JSXExpressionContainer.value": (node) => {
      const text = staticText(node.expression);
      if (text !== undefined && READ.test(attributeName(node.parent))) {
        report(
          node,
          /["&\\\n]/.test(text) ? {} : { fix: (fixer) => fixer.replaceText(node, `"${text}"`) },
        );
      }
    },
  }),
  { fixable: true },
);

const noSvgWithoutTitle = rule(
  'An svg is announced by its title: make a non-empty <title> its child, or give it role="img" with aria-label or the id of one of its children in aria-labelledby, or hide it with aria-hidden.',
  (_context, report) => ({
    JSXElement: ({ children, openingElement: opening }) => {
      if (nativeName(opening) !== "svg" || opening.selfClosing) {
        return;
      }
      const hidden = attributeText(attribute(opening, "aria-hidden"));
      const role = attributeText(attribute(opening, "role"));
      if (
        (hidden !== undefined && hidden !== "false") ||
        role === "presentation" ||
        role === "none"
      ) {
        return;
      }
      const elements = children
        .filter(({ type }) => type === "JSXElement")
        .map((child) => [child.openingElement, child.children]);
      const label = attributeText(attribute(opening, "aria-labelledby")) ?? "";
      const labelled =
        attribute(opening, "aria-label") !== undefined ||
        elements.some(([child, held]) => {
          const id = attributeText(attribute(child, "id"));

          return id && held.length > 0 && label.split(/\s+/).includes(id);
        });
      const named =
        labelled && (role === "img" || (role === undefined && attribute(opening, "role")));
      const titled = elements.some(
        ([child, held]) =>
          nativeName(child) === "title" &&
          held.some((text) => text.type !== "JSXText" || text.value.trim() !== ""),
      );
      if (!named && !titled) {
        report(opening);
      }
    },
  }),
);

/** The elements each role has of its own, which carry what the role only claims. */
const ELEMENTS = {
  article: "article",
  banner: "header",
  blockquote: "blockquote",
  button: "button",
  caption: "caption figcaption legend",
  cell: "td",
  checkbox: "input[checkbox]",
  code: "code",
  columnheader: "th[col]",
  complementary: "aside",
  contentinfo: "footer",
  definition: "dd",
  deletion: "del s",
  emphasis: "em",
  figure: "figure",
  form: "form",
  generic: "div span",
  grid: "table",
  gridcell: "td",
  group: "fieldset",
  heading: "h1 h2 h3 h4 h5 h6",
  insertion: "ins",
  link: "a link",
  list: "ol ul",
  listitem: "li",
  main: "main",
  meter: "meter",
  navigation: "nav",
  paragraph: "p",
  progressbar: "progress",
  radio: "input[radio]",
  region: "section",
  row: "tr",
  rowgroup: "tbody tfoot thead",
  rowheader: "th[row]",
  search: "search",
  searchbox: "input[search]",
  separator: "hr",
  spinbutton: "input[number]",
  strong: "strong",
  subscript: "sub sup",
  superscript: "sub sup",
  table: "table",
  term: "dfn dt",
  textbox: "input[text] textarea",
  time: "time",
};

/** An element as the table names it: an input with its type, a header cell with its scope. */
const elementKind = (opening) => {
  const name = nativeName(opening);
  const kind = attributeText(
    attribute(opening, name === "input" ? "type" : name === "th" ? "scope" : ""),
  );

  return kind === undefined ? name : `${name}[${kind}]`;
};

const useSemanticElements = rule(
  "This role has an element of its own. Use the element.",
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      // A component decides what it renders, and a custom element has no role of its own.
      const role = attributeText(attribute(node, "role")) ?? "";
      if (
        nativeName(node) !== undefined &&
        Object.hasOwn(ELEMENTS, role) &&
        !words(ELEMENTS[role]).includes(elementKind(node))
      ) {
        report(node);
      }
    },
  }),
);

// ---------------------------------------------------------------------------
// Order

/**
 * Reports each run of named nodes that is out of order, and rewrites it in order.
 *
 * The nodes move between the places they already hold, so what separates them stays where it is. A
 * run with a comment in it is reported and left alone: nothing says which name the comment is of.
 */
const sortRun = (context, report, run, nameOf) => {
  if (inOrder(run.map(nameOf))) {
    return;
  }
  const { sourceCode } = context;
  const sorted = run.toSorted((left, right) => compareNames(nameOf(left), nameOf(right)));
  const commented = sourceCode
    .getAllComments()
    .some(
      ({ range }) =>
        range[0] >= run[0].range[0] &&
        range[1] <= run.at(-1).range[1] &&
        !run.some((node) => range[0] >= node.range[0] && range[1] <= node.range[1]),
    );
  report(
    run.find((node, index) => node !== sorted[index]),
    {
      ...(commented
        ? {}
        : {
            fix: (fixer) =>
              run.flatMap((node, index) =>
                node === sorted[index]
                  ? []
                  : [fixer.replaceText(node, sourceCode.getText(sorted[index]))],
              ),
          }),
    },
  );
};

/** The runs of a list between the nodes that end one. */
const runsOf = (nodes, ends) => {
  const runs = [[]];
  for (const node of nodes) {
    if (ends(node)) {
      runs.push([]);
    } else {
      runs.at(-1).push(node);
    }
  }

  return runs.filter((run) => run.length > 1);
};

const attributeName = ({ name }) =>
  name.type === "JSXNamespacedName" ? `${name.namespace.name}:${name.name.name}` : name.name;

const sortJsxAttributes = rule(
  "Write the attributes in order, on each side of a spread.",
  (context, report) => ({
    JSXOpeningElement: (node) => {
      for (const run of runsOf(node.attributes, ({ type }) => type === "JSXSpreadAttribute")) {
        sortRun(context, report, run, attributeName);
      }
    },
  }),
  { fixable: true },
);

/** The name a specifier is known by in its file: the local one, as a reader looks it up. */
const specifierName = ({ local }) => (local.type === "Literal" ? String(local.value) : local.name);

/** Where a module stands in a list of them: Node's own, a package, one of ours, an alias, a path. */
const bandOf = (specifier, own) => {
  if (specifier.startsWith("node:") || builtinModules.includes(specifier)) {
    return 0;
  }
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    return 4;
  }
  if (/^(?:[#~]|@\/)/.test(specifier)) {
    return 3;
  }

  return own.some((name) => specifier === name || specifier.startsWith(`${name}/`)) ? 2 : 1;
};

/** What stands between the parts of a module's name, in the order it sorts: `a/b`, `a.b`, `a_b`, `a-b`. */
const SEPARATORS = "/._-";

/**
 * What a module sorts by: its band, then how far up a path climbs, the furthest first, then its name.
 */
const moduleKey = (specifier, own) => {
  const climbs = specifier.match(/^(?:\.\.\/)+/)?.[0].length ?? 0;
  const name = specifier.replace(/[/._-]/g, (separator) =>
    String.fromCodePoint(SEPARATORS.indexOf(separator) + 1),
  );

  return `${bandOf(specifier, own)} ${999 - climbs} ${name}`;
};

/** A statement that publishes names of another module. */
const isReExport = ({ source, type }) =>
  type === "ExportAllDeclaration" || (type === "ExportNamedDeclaration" && Boolean(source));

const sortExports = rule(
  "Write the modules re-exported one after another in order.",
  (context, report) => {
    const own = context.options[0]?.own ?? [];
    const nameOf = ({ exportKind, source }) =>
      `${moduleKey(source.value, own)} ${exportKind === "type" ? 0 : 1}`;

    return {
      Program: ({ body }) => {
        for (const run of runsOf(body, (statement) => !isReExport(statement))) {
          if (inOrder(run.map(nameOf))) {
            continue;
          }
          const sorted = run.toSorted((left, right) => compareNames(nameOf(left), nameOf(right)));
          // Reported and left alone: what a comment is about, and the blank line between two bands,
          // are a person's to move.
          report(run.find((node, index) => node !== sorted[index]));
        }
      },
    };
  },
  {
    schema: [
      {
        additionalProperties: false,
        properties: { own: { items: { type: "string" }, type: "array" } },
        type: "object",
      },
    ],
  },
);

const sortSpecifiers = rule(
  "Write the names in order.",
  (context, report) => ({
    ExportNamedDeclaration: (node) => {
      if (node.source !== null && node.specifiers.length > 1) {
        sortRun(context, report, node.specifiers, specifierName);
      }
    },
    ImportDeclaration: (node) => {
      const named = node.specifiers.filter(({ type }) => type === "ImportSpecifier");
      if (named.length > 1) {
        sortRun(context, report, named, specifierName);
      }
    },
  }),
  { fixable: true },
);

const keyName = ({ key }) => (key.type === "Literal" ? String(key.value) : key.name);

const sortObjectKeys = rule(
  "Write the keys in order, on each side of a spread or a computed key.",
  (context, report) => ({
    ObjectExpression: (node) => {
      for (const run of runsOf(
        node.properties,
        ({ computed, type }) => type !== "Property" || computed,
      )) {
        sortRun(context, report, run, keyName);
      }
    },
  }),
  { fixable: true },
);

// ---------------------------------------------------------------------------
// JSX

const noBlankTarget = rule(
  'What opens in a new tab is handed the window that opened it. Say rel="noopener" or rel="noreferrer".',
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      const name = nativeName(node) ?? "";
      const target = attribute(node, "target");
      const address = attribute(node, name === "form" ? "action" : "href");
      if (!/^(?:a|area|form)$/.test(name) || target === undefined || address === undefined) {
        return;
      }
      const rel = attribute(node, "rel");
      const said = rel === undefined || isOmitted(rel) ? "" : attributeText(rel);
      if (
        attributeText(target) === "_blank" &&
        !spreadAfter(
          node,
          node.attributes.findLast((each) => each === target || each === rel),
        ) &&
        said !== undefined &&
        !/(?:^|\s)no(?:opener|referrer)(?:\s|$)/.test(said)
      ) {
        report(node);
      }
    },
  }),
);

/** The properties a call that creates an element gives it, each a name and what it is given. */
const createdWith = ({ arguments: [, given], callee }) =>
  (isIdentifier(callee, "createElement") ||
    (callee.type === "MemberExpression" &&
      isIdentifier(callee.object, "React") &&
      memberName(callee) === "createElement")) &&
  given?.type === "ObjectExpression"
    ? given.properties.filter(({ computed, type }) => type === "Property" && !computed)
    : [];

const isScript = (text) => /^\s*javascript:/i.test(text ?? "");

const noScriptUrl = rule(
  "An address that runs a script is a script no policy reads. Write a handler.",
  (_context, report) => ({
    CallExpression: (node) => {
      for (const property of createdWith(node)) {
        if (keyName(property) === "href" && isScript(staticText(property.value))) {
          report(property);
        }
      }
    },
    JSXOpeningElement: (node) => {
      const href = attribute(node, "href");
      // `react/jsx-no-script-url` reads the one that is written plainly on an anchor.
      if (
        isScript(attributeText(href)) &&
        (nativeName(node) !== "a" || href.value.type !== "Literal")
      ) {
        report(href);
      }
    },
  }),
);

const noPositiveTabindex = rule(
  "A tabIndex over 0 is an order of its own, before the page's. Write 0 or -1.",
  (_context, report) => ({
    CallExpression: (node) => {
      for (const property of createdWith(node)) {
        const { value } = property;
        const index =
          value.type === "UnaryExpression" && value.operator === "+" ? value.argument : value;
        if (
          keyName(property) === "tabIndex" &&
          index.type === "Literal" &&
          Number(index.value) > 0
        ) {
          report(property);
        }
      }
    },
  }),
);

const googleFontDisplay = rule(
  "A font is waited for, and its text hidden, unless the address says what to show meanwhile. Add display=swap or display=optional.",
  (_context, report) => ({
    JSXOpeningElement: (node) => {
      const href = attribute(node, "href");
      const address = attributeText(href);
      if (
        nativeName(node) === "link" &&
        /^https:\/\/fonts\.googleapis\.com\/css/.test(address ?? "") &&
        !/[?&]display=(?!auto|block|fallback)/.test(address)
      ) {
        report(href);
      }
    },
  }),
);

const noCommentText = rule(
  "This comment is rendered as text. Write it as {/* ... */}.",
  (_context, report) => ({
    JSXText: (node) => {
      if (/(?:^|[^:])\/\/|\/\*[\s\S]*?\*\//.test(node.raw ?? node.value)) {
        report(node);
      }
    },
  }),
);

/** The names a file knows React's own Fragment by. */
const fragmentNames = ({ body }) => {
  const names = new Set(["Fragment", "React.Fragment"]);
  for (const { source, specifiers = [], type } of body) {
    if (type !== "ImportDeclaration" || source.value !== "react") {
      continue;
    }
    for (const { imported, local, type: kind } of specifiers) {
      if (kind !== "ImportSpecifier") {
        names.add(`${local.name}.Fragment`);
      } else if (imported.name === "Fragment") {
        names.add(local.name);
      }
    }
  }

  return names;
};

const noUselessFragment = rule(
  "This fragment holds nothing its place does not. Write what is in it alone.",
  ({ sourceCode }, report) => {
    let names = new Set();

    const check = (node, children) => {
      const { parent } = node;
      const inJsx = parent.type === "JSXElement" || parent.type === "JSXFragment";
      const held = children.filter(
        ({ raw, type, value }) => type !== "JSXText" || !/^\s*\n\s*$/.test(raw ?? value),
      );
      const [only] = held;

      if (held.length > 1) {
        if (inJsx) {
          report(node);
        }

        return;
      }
      if (only?.type === "JSXText") {
        if (parent.type === "JSXFragment") {
          report(node);
        }

        return;
      }
      const kept =
        parent.type === "VariableDeclarator" ||
        parent.type === "PropertyDefinition" ||
        parent.type === "AssignmentPattern" ||
        parent.type === "ArrowFunctionExpression" ||
        parent.type === "Property" ||
        (only?.type === "JSXExpressionContainer" &&
          (parent.type === "ReturnStatement" || parent.type === "LogicalExpression"));
      if (!kept) {
        report(node);
      }
    };

    return {
      JSXElement: (node) => {
        const { attributes, name } = node.openingElement;
        if (
          names.has(sourceCode.getText(name)) &&
          attributes.every(
            (each) => each.type === "JSXSpreadAttribute" || attributeName(each) !== "key",
          )
        ) {
          check(node, node.children);
        }
      },
      JSXFragment: (node) => check(node, node.children),
      Program: (node) => {
        names = fragmentNames(node);
      },
    };
  },
);

const noSuspiciousSemicolonInJsx = rule(
  "This semicolon is rendered as text. Remove it.",
  (_context, report) => ({
    JSXText: (node) => {
      const siblings = node.parent.children ?? [];
      const previous = siblings[siblings.indexOf(node) - 1];
      if (previous?.type === "JSXElement" && /^;\s*(?:\n|$)/.test(node.value)) {
        report(node);
      }
    },
  }),
);

// ---------------------------------------------------------------------------
// Correctness

const noImplicitAnyLet = rule(
  "A variable with neither a type nor a value is `any` until it is assigned. Give it one.",
  (context, report) => ({
    VariableDeclaration: (node) => {
      if (!/\.[cm]?tsx?$/.test(context.filename) || node.declare === true) {
        return;
      }
      if (node.kind === "const" || /^For(?:In|Of)Statement$/.test(node.parent.type)) {
        return;
      }
      for (const declaration of node.declarations) {
        if (
          declaration.init === null &&
          declaration.id.type === "Identifier" &&
          !declaration.id.typeAnnotation
        ) {
          report(declaration);
        }
      }
    },
  }),
);

const noConstEnum = rule(
  "A const enum is inlined by the compiler that reads it, which a file compiled alone cannot do. Declare a plain enum.",
  (context, report) => ({
    TSEnumDeclaration: (node) => {
      if (node.const === true && !/\.d\.[cm]?ts$/.test(context.filename)) {
        report(node);
      }
    },
  }),
);

const CASES = {
  toLowerCase: (text) => text.toLowerCase(),
  toUpperCase: (text) => text.toUpperCase(),
};

const noStringCaseMismatch = rule(
  "This comparison is never true: the text is not in the case the method returns.",
  (_context, report) => {
    /** Whether a text is none that a call can answer, the call being one that changes the case. */
    const isOther = (node, compared) => {
      const call = unchained(node);
      const method =
        call.type === "CallExpression" && call.callee.type === "MemberExpression"
          ? (memberName(call.callee) ?? "")
          : "";
      const text = staticText(compared);

      return Object.hasOwn(CASES, method) && text !== undefined && CASES[method](text) !== text;
    };

    return {
      BinaryExpression: (node) => {
        if (
          /^[!=]==?$/.test(node.operator) &&
          (isOther(node.left, node.right) || isOther(node.right, node.left))
        ) {
          report(node);
        }
      },
      SwitchStatement: ({ cases, discriminant }) => {
        for (const { test } of cases) {
          if (test !== null && isOther(discriminant, test)) {
            report(test);
          }
        }
      },
    };
  },
);

const noThisInStatic = rule(
  "In a static member `this` and `super` are the class, which its name says plainly. Write the class's name.",
  (_context, report) => {
    /** Whether the closest member around a node is static, stopping at a function with its own `this`. */
    const inStatic = (node) => {
      for (let at = node.parent; at !== null && at !== undefined; at = at.parent) {
        if (at.type === "MethodDefinition" || at.type === "PropertyDefinition") {
          return at.static === true;
        }
        if (at.type === "StaticBlock") {
          return true;
        }
        if (
          (at.type === "FunctionExpression" && at.parent.type !== "MethodDefinition") ||
          at.type === "FunctionDeclaration" ||
          at.type === "ClassDeclaration" ||
          at.type === "ClassExpression"
        ) {
          return false;
        }
      }

      return false;
    };
    const check = (node) => {
      if (inStatic(node)) {
        report(node);
      }
    };

    return { Super: check, ThisExpression: check };
  },
);

// ---------------------------------------------------------------------------
// Complexity

/** Whether an expression is the parameter it is given: a name, or the list of the names of one. */
const isGiven = (parameter, answer) =>
  parameter.type === "Identifier"
    ? isIdentifier(answer, parameter.name)
    : parameter.type === "ArrayPattern" &&
      answer?.type === "ArrayExpression" &&
      parameter.elements.length === answer.elements.length &&
      parameter.elements.every(
        (element, index) =>
          element?.type === "Identifier" && isIdentifier(answer.elements[index], element.name),
      );

const noFlatMapIdentity = rule(
  "A flatMap that returns what it is given is flat(). Call flat().",
  (_context, report) => ({
    CallExpression: (node) => {
      const [callback] = node.arguments;
      if (
        node.callee.type !== "MemberExpression" ||
        memberName(node.callee) !== "flatMap" ||
        callback === undefined ||
        !isFunction(callback) ||
        callback.params.length !== 1
      ) {
        return;
      }
      const { body } = callback;
      const [only] = body.type === "BlockStatement" ? body.body : [];
      const answer =
        body.type !== "BlockStatement"
          ? body
          : body.body.length === 1 && only.type === "ReturnStatement"
            ? only.argument
            : undefined;
      if (isGiven(callback.params[0], answer)) {
        report(node.callee.property);
      }
    },
  }),
);

/** Whether a statement is the last thing its loop does, whichever branch it is the end of. */
const endsLoop = (node, label) => {
  for (let at = node; ; at = at.parent) {
    const { parent } = at;
    if (parent === null || parent === undefined) {
      return false;
    }
    if (isLoop(parent) && parent.body === at) {
      return (
        label === undefined ||
        (parent.parent.type === "LabeledStatement" && parent.parent.label.name === label)
      );
    }
    if (parent.type === "BlockStatement") {
      if (parent.body.at(-1) !== at) {
        return false;
      }
    } else if (!/^(?:CatchClause|IfStatement|LabeledStatement|TryStatement)$/.test(parent.type)) {
      return false;
    }
  }
};

const noUselessContinue = rule(
  "The loop goes on from here without this continue. Remove it.",
  (_context, report) => ({
    ContinueStatement: (node) => {
      if (endsLoop(node, node.label?.name)) {
        report(node);
      }
    },
  }),
);

const noUselessStringRaw = rule(
  "String.raw changes nothing in a text with no escape in it. Write the template alone.",
  (_context, report) => ({
    TaggedTemplateExpression: (node) => {
      if (
        node.tag.type === "MemberExpression" &&
        isIdentifier(node.tag.object, "String") &&
        isIdentifier(node.tag.property, "raw") &&
        node.quasi.quasis.every(({ value }) => !value.raw.includes("\\"))
      ) {
        report(node.tag);
      }
    },
  }),
);

const noUselessUndefinedInitialization = rule(
  "A variable with no value is undefined already. Remove the initializer.",
  (_context, report) => ({
    VariableDeclaration: (node) => {
      if (node.kind === "const" || node.parent.type === "ExportNamedDeclaration") {
        return;
      }
      for (const declaration of node.declarations) {
        if (isIdentifier(declaration.init, "undefined") && declaration.id.type === "Identifier") {
          report(declaration.init, {
            fix: (fixer) => fixer.removeRange([declaration.id.range[1], declaration.init.range[1]]),
          });
        }
      }
    },
  }),
  { fixable: true },
);

const useSimpleNumberKeys = rule(
  "Write this key as a plain base-10 number.",
  (context, report) => ({
    Property: (node) => {
      const { key } = node;
      if (node.computed || key.type !== "Literal" || typeof key.value === "string") {
        return;
      }
      const raw = context.sourceCode.getText(key);
      if (/^0[box]/i.test(raw) || raw.includes("_") || /n$/.test(raw)) {
        report(key);
      }
    },
  }),
);

const useArrowFunction = rule(
  "A function expression that reads no `this` is an arrow function. Write one.",
  (_context, report) => {
    const open = [];
    const enter = () => open.push({ own: false });
    const own = () => {
      if (open.length > 0) {
        open.at(-1).own = true;
      }
    };

    return {
      FunctionDeclaration: enter,
      "FunctionDeclaration:exit": () => open.pop(),
      FunctionExpression: enter,
      "FunctionExpression:exit": (node) => {
        const { own: readsOwn } = open.pop();
        const method =
          node.parent.type === "MethodDefinition" ||
          (node.parent.type === "Property" && (node.parent.method || node.parent.kind !== "init"));
        if (
          !readsOwn &&
          !method &&
          node.id === null &&
          !node.generator &&
          !isIdentifier(node.params[0], "this") &&
          node.parent.type !== "NewExpression"
        ) {
          report(node);
        }
      },
      Identifier: (node) => {
        if (node.name === "arguments") {
          own();
        }
      },
      MetaProperty: own,
      Super: own,
      ThisExpression: own,
    };
  },
);

const IDENTIFIER_NAME = /^[A-Za-z_$][\w$]*$/;

const useLiteralKeys = rule(
  "This key is written out. Write it with a dot, or without its brackets.",
  (_context, report) => {
    const check = (node, key) => {
      const text = node.computed ? staticText(key) : undefined;
      if (text === undefined) {
        return;
      }
      const plain = IDENTIFIER_NAME.test(text);
      if (node.type === "MemberExpression") {
        if (plain) {
          report(key, {
            fix: (fixer) =>
              fixer.replaceTextRange(
                [node.object.range[1], node.range[1]],
                `${node.optional ? "?." : "."}${text}`,
              ),
          });
        }
      } else if (
        text !== "__proto__" &&
        (plain || key.type !== "Literal" || /^TS/.test(node.type))
      ) {
        // `no-useless-computed-key` reads a text in quotes that is no plain name.
        const [start, end] = key.range;
        const written = plain ? text : JSON.stringify(text);
        report(key, { fix: (fixer) => fixer.replaceTextRange([start - 1, end + 1], written) });
      }
    };
    const checkKey = (node) => check(node, node.key);

    return {
      MemberExpression: (node) => check(node, node.property),
      MethodDefinition: checkKey,
      Property: checkKey,
      PropertyDefinition: checkKey,
      TSEnumMember: (node) => check(node, node.id),
      TSMethodSignature: checkKey,
      TSPropertySignature: checkKey,
    };
  },
  { fixable: true },
);

/** The steps of a chain, from what it starts at, each as it reads with no optional chaining. */
const stepsOf = (node, text) => {
  const at = unchained(node);
  if (at.type === "Identifier") {
    return [at.name];
  }
  if (at.type === "ThisExpression" || at.type === "MetaProperty") {
    return [text(at)];
  }
  if (at.type !== "MemberExpression" && at.type !== "CallExpression") {
    return undefined;
  }
  const before = stepsOf(at.type === "MemberExpression" ? at.object : at.callee, text);
  if (at.type === "CallExpression") {
    return before && [...before, `(${at.arguments.map(text).join()})`];
  }
  const { property } = at;
  // What is worked out between brackets may be worked out otherwise the next time.
  const plain =
    /^(?:CallExpression|Identifier|Literal|MemberExpression|PrivateIdentifier|TemplateLiteral|ThisExpression)$/;
  const step = plain.test(property.type) ? text(property) : `at ${property.range[0]}`;

  return before && [...before, memberName(at) ?? `[${step}]`];
};

/** The name or the expression a chain starts at. */
const rootOf = (node) => {
  const at = unchained(node);

  return at.type === "MemberExpression"
    ? rootOf(at.object)
    : at.type === "CallExpression"
      ? rootOf(at.callee)
      : at;
};

const startsWith = (steps, others) => others.every((step, index) => step === steps[index]);

const isNullish = (node) =>
  (node.type === "Literal" && node.value === null) || isIdentifier(node, "undefined");

const useOptionalChain = rule(
  "Write this chain of checks as an optional chain.",
  ({ sourceCode }, report) => {
    const steps = (node) => stepsOf(node, (at) => sourceCode.getText(at));
    /** The expression a check says is there: the `a` of `a !== null` and of its spellings. */
    const present = (node) => {
      if (node.type !== "BinaryExpression" || !/^!==?$/.test(node.operator)) {
        return undefined;
      }
      for (const [one, other] of [
        [node.left, node.right],
        [node.right, node.left],
      ]) {
        if (isNullish(other)) {
          return one;
        }
        if (
          one.type === "UnaryExpression" &&
          one.operator === "typeof" &&
          staticText(other) === "undefined" &&
          !isUndeclared(sourceCode, rootOf(one.argument))
        ) {
          return one.argument;
        }
      }

      return undefined;
    };
    /** The steps `&&` goes on from, where an operand is a check that they are there. */
    const checked = (node) =>
      node.type === "ThisExpression" ? undefined : steps(present(node) ?? node);
    /** The steps `||` goes on from, where an operand is a check that they are not. */
    const refused = (node) =>
      node.type === "UnaryExpression" && node.operator === "!" ? steps(node.argument) : undefined;
    /** The same of the last operand, which may also compare them to a value written out. */
    const compared = (node) => {
      if (node.type !== "BinaryExpression" || !/^!==?$/.test(node.operator)) {
        return refused(node);
      }
      const isValue = (side) => side.type === "Literal" && side.value !== null;

      return isValue(node.right)
        ? steps(node.left)
        : isValue(node.left)
          ? steps(node.right)
          : undefined;
    };
    /** Whether an operand reaches into what the ones before it check. */
    const goesOn = (node, last, before) => {
      const chain = last(node.right);
      const isSame = ({ operator, type }) =>
        type === "LogicalExpression" && operator === node.operator;
      if (chain === undefined) {
        return false;
      }
      if (isSame(node.parent) && node.parent.left === node) {
        // The whole chain is reported where it ends.
        const next = last(node.parent.right);
        if (next !== undefined && startsWith(next, chain)) {
          return false;
        }
      }
      let current = chain;
      for (let left = node.left; left !== undefined; left = isSame(left) ? left.left : undefined) {
        const reached = before(isSame(left) ? left.right : left);
        // Among checks of other kinds, a chain is read with them and stays as it is.
        if (reached === undefined) {
          return false;
        }
        if (!startsWith(current, reached)) {
          break;
        }
        current = reached;
      }

      return current.length < chain.length;
    };
    const isNegated = (node) =>
      node.type === "LogicalExpression" && node.operator === "||"
        ? isNegated(node.left) && isNegated(node.right)
        : refused(node) !== undefined;

    return {
      LogicalExpression: (node) => {
        if (
          node.operator === "&&"
            ? goesOn(
                node,
                (last) => (present(last) === undefined ? steps(last) : undefined),
                checked,
              )
            : node.operator === "||" && isNegated(node.left) && goesOn(node, compared, refused)
        ) {
          report(node);
        }
      },
      MemberExpression: ({ object, optional }) => {
        if (
          !optional &&
          object.type === "LogicalExpression" &&
          (object.operator === "||" || object.operator === "??") &&
          object.right.type === "ObjectExpression" &&
          object.right.properties.length === 0
        ) {
          report(object);
        }
      },
    };
  },
);

const useFlatMap = rule(
  "A map that is flattened is flatMap(). Call flatMap().",
  (_context, report) => ({
    CallExpression: ({ arguments: depth, callee }) => {
      const mapped = callee.type === "MemberExpression" ? unchained(callee.object) : undefined;
      if (
        mapped?.type === "CallExpression" &&
        mapped.callee.type === "MemberExpression" &&
        memberName(callee) === "flat" &&
        memberName(mapped.callee) === "map" &&
        (depth.length === 0 || (depth.length === 1 && depth[0].value === 1))
      ) {
        report(callee.property);
      }
    },
  }),
);

const useTemplate = rule(
  "Write one template literal in place of this concatenation.",
  (_context, report) => {
    const isText = (node) => staticText(node) !== undefined || node.type === "TemplateLiteral";
    const isConcatenation = (node) => node.type === "BinaryExpression" && node.operator === "+";
    const operands = (node) =>
      isConcatenation(node) ? [...operands(node.left), ...operands(node.right)] : [node];

    return {
      BinaryExpression: (node) => {
        // Broken over lines, a concatenation stays: a template would put the breaks in the value.
        if (
          !isConcatenation(node) ||
          isConcatenation(node.parent) ||
          node.loc.start.line !== node.loc.end.line
        ) {
          return;
        }
        const all = operands(node);
        if (all.some(isText) && all.some((part) => staticText(part) === undefined)) {
          report(node);
        }
      },
    };
  },
);

const noDynamicNamespaceImportAccess = rule(
  "A computed member of a namespace import keeps the whole module in the bundle. Import the member by name.",
  (_context, report) => {
    const namespaces = new Set();

    return {
      ImportNamespaceSpecifier: (node) => {
        namespaces.add(node.local.name);
      },
      MemberExpression: (node) => {
        if (
          node.computed &&
          node.object.type === "Identifier" &&
          namespaces.has(node.object.name)
        ) {
          report(node);
        }
      },
    };
  },
);

const isStrict = ({ directive }) => directive === "use strict";

const noRedundantUseStrict = rule(
  "This is strict already, as a module and a class are. Remove the directive.",
  (context, report) => ({
    ExpressionStatement: (node) => {
      if (!isStrict(node)) {
        return;
      }
      let redundant = !/\.cjs$/.test(context.filename);
      for (let at = node.parent; at && !redundant; at = at.parent) {
        redundant =
          at.type === "ClassBody" ||
          (Array.isArray(at.body) &&
            at.body.find(isStrict) !== undefined &&
            at.body.find(isStrict) !== node);
      }
      if (redundant) {
        report(node);
      }
    },
  }),
);

// ---------------------------------------------------------------------------
// Names

/** The names the language gives everything it runs. */
const BUILTINS = new Set(
  words(
    "AggregateError Array ArrayBuffer Atomics BigInt BigInt64Array BigUint64Array Boolean DataView Date Error EvalError FinalizationRegistry Float32Array Float64Array Function Int16Array Int32Array Int8Array Intl JSON Map Math Number Object Promise Proxy RangeError ReferenceError Reflect RegExp Set SharedArrayBuffer String Symbol SyntaxError TypeError URIError Uint16Array Uint32Array Uint8Array Uint8ClampedArray WeakMap WeakRef WeakSet constructor decodeURI decodeURIComponent encodeURI encodeURIComponent escape globalThis hasOwnProperty isFinite isNaN isPrototypeOf parseFloat parseInt propertyIsEnumerable toLocaleString toString unescape valueOf",
  ),
);

/** Whether a name is declared where it is written: a variable's, a parameter's or an import's. */
const isDeclared = (node) => {
  let at = node;
  while (
    /^(?:ArrayPattern|ObjectPattern|RestElement|TSParameterProperty)$/.test(at.parent.type) ||
    (at.parent.type === "AssignmentPattern" && at.parent.left === at) ||
    (at.parent.type === "Property" && at.parent.value === at)
  ) {
    at = at.parent;
  }
  const { id, local, param, params, type } = at.parent;

  return (
    (id === at && !/^TS(?:Interface|Module|TypeAlias)Declaration$/.test(type)) ||
    (local === at && /^Import/.test(type)) ||
    param === at ||
    params?.includes(at) === true
  );
};

const noShadowRestrictedNames = rule(
  "This name is the language's own everywhere else. Choose another.",
  (_context, report) => ({
    Identifier: (node) => {
      if (BUILTINS.has(node.name) && isDeclared(node)) {
        report(node);
      }
    },
  }),
);

/** The objects a name of the language is a member of, which is the long way to write it. */
const GLOBALS = new Set(words("globalThis self window"));

const noGlobalMember = rule(
  "The language knows this by its name alone. Write the name.",
  ({ sourceCode }, report) => {
    const isGlobal = (node) =>
      (node.type === "Identifier" && GLOBALS.has(node.name) && isUndeclared(sourceCode, node)) ||
      (node.type === "MemberExpression" && GLOBALS.has(memberName(node)) && isGlobal(node.object));

    return {
      MemberExpression: (node) => {
        const { parent } = node;
        const used =
          (parent.type === "MemberExpression" && parent.object === node) ||
          (/^(?:Call|New)Expression$/.test(parent.type) && parent.callee === node) ||
          (parent.type === "BinaryExpression" && parent.operator === "instanceof") ||
          /^is/.test(memberName(node) ?? "");
        if (used && BUILTINS.has(memberName(node)) && isGlobal(node.object)) {
          report(node);
        }
      },
    };
  },
);

const noGlobalNumberChecks = rule(
  "This converts what it is given before it checks it. Write Number.isNaN or Number.isFinite.",
  ({ sourceCode }, report) => ({
    Identifier: (node) => {
      // `unicorn/prefer-number-properties` reports a call.
      if (
        (node.name === "isNaN" || node.name === "isFinite") &&
        isUndeclared(sourceCode, node) &&
        !(node.parent.type === "CallExpression" && node.parent.callee === node)
      ) {
        report(node);
      }
    },
  }),
);

/** Whether a reference is one the program writes: JSX's own is the import itself. */
const isWritten = ({ identifier }) => !/^Import/.test(identifier.parent.type);

const noUnusedImports = rule(
  "Nothing reads this import. Remove it, or say `import type` where only a type is read.",
  ({ sourceCode }, report) => ({
    ImportDeclaration: ({ importKind, specifiers }) => {
      for (const specifier of specifiers) {
        // `no-unused-vars` reports every other name, and takes React for what JSX is compiled to.
        const { name } = specifier.local;
        if (name !== "React" && !name.startsWith("_")) {
          continue;
        }
        const read = sourceCode
          .getDeclaredVariables(specifier)
          .flatMap(({ references }) => references)
          .filter(isWritten);
        const typed = importKind === "type" || specifier.importKind === "type";
        const misread =
          name === "React" && !typed && read.every(({ isTypeReference }) => isTypeReference);
        if (read.length === 0 || misread) {
          report(specifier);
        }
      }
    },
  }),
);

/** The definitions that are of a type and of nothing a program runs. */
const isTypeOnly = ({ node, parent, type }) =>
  type === "Type" ||
  (type === "ImportBinding" && (parent.importKind === "type" || node.importKind === "type"));

const useExportType = rule(
  "Only a type is exported here. Say so: `export type`, or `type` before the name.",
  ({ sourceCode }, report) => ({
    ExportNamedDeclaration: (node) => {
      const { exportKind, source, specifiers } = node;
      if (exportKind === "type" || specifiers.length === 0) {
        return;
      }
      const marked = specifiers.filter((specifier) => specifier.exportKind === "type");
      const types = specifiers.filter((specifier) => {
        if (specifier.exportKind === "type" || source !== null) {
          return specifier.exportKind === "type";
        }
        const definitions = sourceCode.getScope(node).set.get(specifier.local.name)?.defs ?? [];

        return definitions.length > 0 && definitions.every(isTypeOnly);
      });
      if (types.length === specifiers.length || types.length > marked.length) {
        report(node);
      }
    },
  }),
);

const noReExportAll = rule(
  "This publishes a whole module, whatever it comes to hold. Export what is meant, by name.",
  (_context, report) => ({
    ExportAllDeclaration: (node) => {
      if (node.exportKind !== "type") {
        report(node);
      }
    },
  }),
);

// ---------------------------------------------------------------------------
// Types

/** Whether a type is of nothing, as a promise of nothing is. */
const isOfVoid = ({ type, typeArguments }) =>
  type === "TSTypeReference" &&
  typeArguments?.params.some((parameter) => parameter.type === "TSVoidKeyword");

const noConfusingVoidType = rule(
  "void says what a function returns, and as a value it is nothing to read. Write undefined.",
  (_context, report) => ({
    TSVoidKeyword: (node) => {
      const { parent } = node;
      const holder = parent.parent;
      const annotates = parent.type === "TSTypeAnnotation";
      if (
        !(annotates && holder.returnType === parent && holder.type !== "TSConstructorType") &&
        !(annotates && isIdentifier(holder, "this")) &&
        // Beside a promise of nothing, a function answers at once or later.
        !(parent.type === "TSUnionType" && parent.types.some(isOfVoid)) &&
        parent.type !== "TSTypeParameterInstantiation" &&
        !(parent.type === "TSTypeParameter" && parent.default === node) &&
        !(parent.type === "TSConditionalType" && parent.extendsType === node)
      ) {
        report(node);
      }
    },
  }),
);

const noVoidTypeReturn = rule(
  "A function that returns void returns nothing. Write the value before a plain return.",
  (_context, report) => {
    const open = [];
    const enter = ({ returnType }) =>
      open.push(returnType?.typeAnnotation.type === "TSVoidKeyword");
    const leave = () => open.pop();

    return {
      ArrowFunctionExpression: enter,
      "ArrowFunctionExpression:exit": leave,
      FunctionDeclaration: enter,
      "FunctionDeclaration:exit": leave,
      FunctionExpression: enter,
      "FunctionExpression:exit": leave,
      ReturnStatement: (node) => {
        if (node.argument !== null && open.at(-1) === true) {
          report(node);
        }
      },
    };
  },
);

const preferFunctionType = rule(
  "A type that is one call is a function type. Write it as one.",
  (_context, report) => ({
    // `typescript/prefer-function-type` reads every other place.
    "TSArrayType > TSTypeLiteral, TSTypeParameterInstantiation > TSTypeLiteral": (node) => {
      if (
        node.members.length === 1 &&
        node.members[0].type === "TSCallSignatureDeclaration" &&
        node.members[0].returnType
      ) {
        report(node);
      }
    },
  }),
);

/** The value an enum's member is given, as far as it is written out. */
const enumValue = (node, before) => {
  if (node === null || node === undefined) {
    return typeof before === "number" ? before + 1 : undefined;
  }
  if (node.type === "UnaryExpression" && typeof node.argument.value === "number") {
    return node.operator === "-" ? -node.argument.value : node.argument.value;
  }

  return staticText(node) ?? (typeof node.value === "number" ? node.value : undefined);
};

const noDuplicateEnumValues = rule(
  "Another member of this enum has this value. Give each its own.",
  (_context, report) => ({
    TSEnumDeclaration: ({ body }) => {
      const taken = new Map();
      let value = -1;
      for (const member of body.members) {
        value = enumValue(member.initializer, value);
        const literal = member.initializer?.type === "Literal";
        // `typescript/no-duplicate-enum-values` compares the values that are written out.
        if (taken.has(value) && value !== undefined && !(literal && taken.get(value))) {
          report(member);
        }
        taken.set(value, literal && (taken.get(value) ?? true));
      }
    },
  }),
);

const noCaseTypes = rule(
  "A type declared in a case is one of every case. Put the case's statements in a block.",
  (_context, report) => ({
    SwitchCase: ({ consequent }) => {
      for (const statement of consequent) {
        if (/^TS(?:Enum|Interface|TypeAlias)Declaration$/.test(statement.type)) {
          report(statement);
        }
      }
    },
  }),
);

/** The name of a member of a class, where it is written out. */
const classMemberName = ({ computed, key }) =>
  staticText(key) ??
  (key.type === "Literal"
    ? String(key.value)
    : !computed && key.type === "Identifier"
      ? key.name
      : undefined);

/** Whether a member is given a value and read by nothing: the statement `this.a = 1`. */
const isOnlyWritten = (node) => {
  const { parent } = node;

  return (
    parent.parent.type === "ExpressionStatement" &&
    ((parent.type === "AssignmentExpression" && parent.left === node && parent.operator === "=") ||
      parent.type === "UpdateExpression")
  );
};

const noUnusedPrivateMembers = rule(
  "Nothing reads this private member, and nothing outside the class can. Remove it.",
  ({ sourceCode }, report) => {
    const check = (node) => {
      const members = node.body
        .filter(
          (member) =>
            member.accessibility === "private" &&
            !(member.type === "MethodDefinition" && member.kind === "constructor"),
        )
        .map((member) => [classMemberName(member), member.key]);
      for (const { params = [] } of node.body.map(({ kind, value }) =>
        kind === "constructor" ? value : {},
      )) {
        for (const parameter of params) {
          if (parameter.type === "TSParameterProperty" && parameter.accessibility === "private") {
            const { left, name } = parameter.parameter;
            members.push([name ?? left?.name, parameter]);
          }
        }
      }
      if (members.length === 0 || node.parent.declare === true) {
        return;
      }

      const read = new Set();
      let anyRead = false;
      walk(node, sourceCode, (at) => {
        if (at.type === "MemberExpression") {
          const name = memberName(at);
          if (name === undefined && at.computed && at.property.type !== "Literal") {
            anyRead ||= at.object.type === "ThisExpression";
          } else if (!isOnlyWritten(at)) {
            read.add(name ?? String(at.property.value));
          }
        } else if (at.type === "ObjectPattern") {
          for (const property of at.properties) {
            if (property.type === "Property" && !property.computed) {
              read.add(keyName(property));
            }
          }
        }

        return true;
      });
      const reported = new Set();
      for (const [name, at] of members) {
        if (name !== undefined && !anyRead && !read.has(name) && !reported.has(at)) {
          reported.add(at);
          report(at);
        }
      }
    };

    return { ClassBody: check };
  },
);

// ---------------------------------------------------------------------------
// Values

const noAssignInExpressions = rule(
  "An assignment read as a value is easily taken for a comparison. Make it a statement of its own.",
  (_context, report) => ({
    AssignmentExpression: (node) => {
      let at = node;
      let listed = false;
      while (
        (at.parent.type === "AssignmentExpression" && at.parent.right === at && !listed) ||
        at.parent.type === "SequenceExpression"
      ) {
        listed ||= at.parent.type === "SequenceExpression";
        at = at.parent;
      }
      const { parent } = at;
      const stated =
        parent.type === "ExpressionStatement" ||
        (parent.type === "ForStatement" && (parent.init === at || parent.update === at)) ||
        (parent.type === "ArrowFunctionExpression" && parent.body === at && !listed);
      if (!stated) {
        report(node);
      }
    },
  }),
);

const noArguments = rule(
  "`arguments` is no array and has no type. Write a rest parameter.",
  ({ sourceCode }, report) => ({
    Identifier: (node) => {
      if (
        node.name === "arguments" &&
        sourceCode.getScope(node).references.some(({ identifier }) => identifier === node)
      ) {
        report(node);
      }
    },
  }),
);

/** A member, down to where it starts, each step by its name or its number. */
const numberedPath = (node) => {
  if (node.type !== "MemberExpression") {
    return node.type === "Identifier"
      ? { numbered: false, path: node.name }
      : node.type === "ThisExpression"
        ? { numbered: false, path: "this" }
        : undefined;
  }
  const base = numberedPath(node.object);
  const number = node.computed && typeof node.property.value === "number";
  const step = number ? String(node.property.value) : memberName(node);

  return base === undefined || step === undefined
    ? undefined
    : { numbered: base.numbered || number, path: `${base.path}[${step}]` };
};

const noSelfAssign = rule(
  "This gives a member the value it has. Remove the assignment.",
  (_context, report) => ({
    AssignmentExpression: (node) => {
      const left = node.operator === "=" ? numberedPath(node.left) : undefined;
      // `no-self-assign` reads a member that is named at every step.
      if (left?.numbered && left.path === numberedPath(unchained(node.right))?.path) {
        report(node);
      }
    },
  }),
);

const noUnsafeSpread = rule(
  "A chain that stops is undefined, which nothing can be spread from. Give it a fallback.",
  (_context, report) => ({
    "CallExpression > SpreadElement, NewExpression > SpreadElement": (node) => {
      if (node.argument.type === "ChainExpression") {
        report(node);
      }
    },
  }),
);

const CONSTRUCTED = new Set(
  words(
    "ArrayBuffer BigInt64Array BigUint64Array DataView FinalizationRegistry Float32Array Float64Array Int16Array Int32Array Int8Array Map Promise Proxy Set SharedArrayBuffer Uint16Array Uint32Array Uint8Array Uint8ClampedArray WeakMap WeakRef WeakSet",
  ),
);

const newForBuiltins = rule(
  "This built-in is called with `new`, or never is: a collection, a promise and a buffer are, a symbol and a bigint are not.",
  ({ sourceCode }, report) => {
    const check = (node, isWrong) => {
      if (
        node.callee.type === "Identifier" &&
        isWrong(node.callee.name) &&
        isUndeclared(sourceCode, node.callee)
      ) {
        report(node);
      }
    };

    return {
      CallExpression: (node) => check(node, (name) => CONSTRUCTED.has(name)),
      NewExpression: (node) => check(node, (name) => name === "BigInt" || name === "Symbol"),
    };
  },
);

const noArrayConstructor = rule(
  "Write an array literal, with its type on what holds it.",
  ({ sourceCode }, report) => {
    const check = (node) => {
      // `no-array-constructor` reads the one that is given no type.
      if (
        isIdentifier(node.callee, "Array") &&
        isUndeclared(sourceCode, node.callee) &&
        node.typeArguments &&
        (node.arguments.length !== 1 || node.arguments[0].type === "SpreadElement")
      ) {
        report(node);
      }
    };

    return { CallExpression: check, NewExpression: check };
  },
);

/** The methods whose callback answers for each item. */
const ANSWERED = new Set(
  words(
    "every filter find findIndex findLast findLastIndex flatMap from fromAsync map reduce reduceRight some sort toSorted",
  ),
);

const isVoid = (node) => node.type === "UnaryExpression" && node.operator === "void";

/** Whether a function answers a value, in its own statements. */
const answers = (node, sourceCode) => {
  if (node.body.type !== "BlockStatement") {
    return !isVoid(node.body);
  }
  let found = false;
  walk(node.body, sourceCode, (at) => {
    found ||= at.type === "ReturnStatement" && at.argument !== null;

    return !found && !isFunction(at);
  });

  return found;
};

const iterableCallbackReturn = rule(
  "The method reads what this callback answers, or forEach does not. Return a value to the one, and none to the other.",
  ({ sourceCode }, report) => ({
    CallExpression: ({ arguments: given, callee }) => {
      const name = callee.type === "MemberExpression" ? (memberName(callee) ?? "") : "";
      const callback = given[/^from/.test(name) ? 1 : 0];
      if (callback === undefined || !isFunction(callback) || callback.async || callback.generator) {
        return;
      }
      // `array-callback-return` takes `void` for a value.
      if (
        name === "forEach"
          ? answers(callback, sourceCode)
          : ANSWERED.has(name) && isVoid(callback.body)
      ) {
        report(callback);
      }
    },
  }),
);

/** The reducer a node is in whose first parameter has a name, and whether a function is between. */
const reducerOf = (node, name) => {
  let nested = false;
  for (let at = node.parent; at; at = at.parent) {
    if (!isFunction(at)) {
      continue;
    }
    const [first] = at.params;
    const call = at.parent;
    if (first !== undefined && isIdentifier(first, name)) {
      return call.type === "CallExpression" &&
        call.arguments[0] === at &&
        call.callee.type === "MemberExpression" &&
        /^reduce(?:Right)?$/.test(memberName(call.callee) ?? "")
        ? { nested }
        : undefined;
    }
    nested = true;
  }

  return undefined;
};

const noAccumulatingSpread = rule(
  "Copying the accumulator for each item takes the square of the items. Add to it.",
  (_context, report) => ({
    CallExpression: (node) => {
      const [fresh, ...copied] = node.arguments;
      if (
        node.callee.type === "MemberExpression" &&
        isIdentifier(node.callee.object, "Object") &&
        memberName(node.callee) === "assign" &&
        /^(?:Array|New|Object)Expression$/.test(fresh?.type ?? "") &&
        copied.some((each) => each.type === "Identifier" && reducerOf(node, each.name))
      ) {
        report(node);
      }
    },
    // `oxc/no-accumulating-spread` reads the reducer's own statements.
    SpreadElement: (node) => {
      if (
        node.argument.type === "Identifier" &&
        /^(?:Array|Object)Expression$/.test(node.parent.type) &&
        reducerOf(node, node.argument.name)?.nested
      ) {
        report(node);
      }
    },
  }),
);

const noStaticOnlyClass = rule(
  "A class of static members is a module. Export its members.",
  (_context, report) => {
    const check = (node) => {
      const { body } = node.body;
      if (
        node.superClass === null &&
        // A decorator is handed the class itself.
        node.decorators.length === 0 &&
        body.length > 0 &&
        body.every(
          (member) =>
            member.type === "StaticBlock" ||
            (member.static === true && member.type !== "TSIndexSignature"),
        )
      ) {
        report(node);
      }
    };

    return { ClassDeclaration: check, ClassExpression: check };
  },
);

/** The runs of spaces of a pattern, each with whether it is in a class and what follows it. */
const spacesOf = (pattern) => {
  const runs = [];
  let inClass = 0;
  for (let at = 0; at < pattern.length; at += 1) {
    const character = pattern[at];
    if (character === "\\") {
      at += 1;
    } else if (character === "[") {
      inClass += 1;
    } else if (character === "]" && inClass > 0) {
      inClass -= 1;
    } else if (character === " " && pattern[at + 1] === " ") {
      const [run] = /^ +/.exec(pattern.slice(at));
      at += run.length - 1;
      runs.push({ inClass: inClass > 0, next: pattern[at + 1] ?? "" });
    }
  }

  return runs;
};

const noRegexSpaces = rule(
  "Spaces in a row are hard to count. Write one, with how many there are of it.",
  (_context, report) => ({
    Literal: (node) => {
      // `no-regex-spaces` reads a run outside a class that nothing repeats.
      if (
        node.regex &&
        spacesOf(node.regex.pattern).some(({ inClass, next }) => inClass || /[*+?{]/.test(next))
      ) {
        report(node);
      }
    },
  }),
);

const noEmptyNegatedClass = rule(
  "A class of everything but nothing matches any character. Write [\\s\\S], or a dot with the s flag.",
  (_context, report) => ({
    Literal: (node) => {
      if (node.regex && /^(?:\\.|\[(?:\\.|[^\]\\])+\]|[^[\\])*\[\^\]/.test(node.regex.pattern)) {
        report(node);
      }
    },
  }),
);

// ---------------------------------------------------------------------------
// React

/** The name a call is made by, its own or the member it is. */
const calledName = ({ callee }) =>
  callee.type === "Identifier"
    ? callee.name
    : callee.type === "MemberExpression"
      ? (memberName(callee) ?? "")
      : "";

const noHookInDefault = rule(
  "A default is worked out only where there is no value, and a hook has to run every time. Call it before.",
  (_context, report) => ({
    "AssignmentPattern > CallExpression.right": (node) => {
      if (/^use[A-Z]/.test(calledName(node))) {
        report(node);
      }
    },
  }),
);

const noExtraEffectDeps = rule(
  "This effect reads nothing of this dependency, and runs again whenever it changes. Remove it, or read it.",
  ({ sourceCode }, report) => ({
    CallExpression: (node) => {
      const [effect, list] = node.arguments;
      if (
        !/^use(?:Insertion|Layout)?Effect$/.test(calledName(node)) ||
        effect === undefined ||
        !isFunction(effect) ||
        list?.type !== "ArrayExpression"
      ) {
        return;
      }
      const { references } = sourceCode.getScope(node);
      for (const dependency of list.elements) {
        const root = dependency && rootOf(dependency);
        const variable = references.find(({ identifier }) => identifier === root)?.resolved;
        // `react/exhaustive-deps` reports a name of outside the component.
        const within = ({ identifier }) =>
          identifier.range[0] >= effect.range[0] && identifier.range[1] <= effect.range[1];
        if (
          variable &&
          variable.scope.type !== "module" &&
          variable.scope.type !== "global" &&
          !variable.references.some(within)
        ) {
          report(dependency);
        }
      }
    },
  }),
);

const noArrayIndexKey = rule(
  "An index is the place of an item, not the item, and a list that changes takes one for another. Give the key something of the item.",
  (_context, report) => ({
    "JSXAttribute[name.name='key']": (node) => {
      const value = node.value && attributeValue(node);
      if (value?.type !== "Identifier") {
        return;
      }
      // `react/no-array-index-key` reads the methods of an array.
      for (let at = node.parent; at; at = at.parent) {
        if (isFunction(at) && isIdentifier(at.params[1], value.name)) {
          const call = at.parent;
          if (
            call.type === "CallExpression" &&
            call.arguments[1] === at &&
            call.callee.type === "MemberExpression" &&
            isIdentifier(call.callee.object, "Array") &&
            memberName(call.callee) === "from"
          ) {
            report(node);
          }

          return;
        }
      }
    },
  }),
);

export default definePlugin({
  meta: { name: "mountaya" },
  rules: {
    "anchor-has-content": anchorHasContent,
    "anchor-is-valid": anchorIsValid,
    "aria-attributes": ariaAttributes,
    "google-font-display": googleFontDisplay,
    "heading-has-content": headingHasContent,
    "interactive-supports-focus": interactiveSupportsFocus,
    "iterable-callback-return": iterableCallbackReturn,
    "label-has-control": labelHasControl,
    "new-for-builtins": newForBuiltins,
    "no-accumulating-spread": noAccumulatingSpread,
    "no-arguments": noArguments,
    "no-aria-hidden-on-focusable": noAriaHiddenOnFocusable,
    "no-array-constructor": noArrayConstructor,
    "no-array-index-key": noArrayIndexKey,
    "no-assign-in-expressions": noAssignInExpressions,
    "no-autofocus": noAutofocus,
    "no-blank-target": noBlankTarget,
    "no-braced-text": noBracedText,
    "no-case-types": noCaseTypes,
    "no-comment-text": noCommentText,
    "no-confusing-void-type": noConfusingVoidType,
    "no-const-enum": noConstEnum,
    "no-duplicate-enum-values": noDuplicateEnumValues,
    "no-dynamic-namespace-import-access": noDynamicNamespaceImportAccess,
    "no-empty-negated-class": noEmptyNegatedClass,
    "no-extra-effect-deps": noExtraEffectDeps,
    "no-flat-map-identity": noFlatMapIdentity,
    "no-global-member": noGlobalMember,
    "no-global-number-checks": noGlobalNumberChecks,
    "no-hook-in-default": noHookInDefault,
    "no-implicit-any-let": noImplicitAnyLet,
    "no-positive-tabindex": noPositiveTabindex,
    "no-re-export-all": noReExportAll,
    "no-redundant-roles": noRedundantRoles,
    "no-redundant-use-strict": noRedundantUseStrict,
    "no-regex-spaces": noRegexSpaces,
    "no-script-url": noScriptUrl,
    "no-self-assign": noSelfAssign,
    "no-shadow-restricted-names": noShadowRestrictedNames,
    "no-static-element-interactions": noStaticElementInteractions,
    "no-static-only-class": noStaticOnlyClass,
    "no-string-case-mismatch": noStringCaseMismatch,
    "no-suspicious-semicolon-in-jsx": noSuspiciousSemicolonInJsx,
    "no-svg-without-title": noSvgWithoutTitle,
    "no-this-in-static": noThisInStatic,
    "no-undeclared-dependencies": noUndeclaredDependencies,
    "no-unsafe-spread": noUnsafeSpread,
    "no-unused-imports": noUnusedImports,
    "no-unused-private-members": noUnusedPrivateMembers,
    "no-useless-continue": noUselessContinue,
    "no-useless-fragment": noUselessFragment,
    "no-useless-string-raw": noUselessStringRaw,
    "no-useless-undefined-initialization": noUselessUndefinedInitialization,
    "no-void-type-return": noVoidTypeReturn,
    "prefer-function-type": preferFunctionType,
    "role-fits-element": roleFitsElement,
    "role-supports-aria-props": roleSupportsAriaProps,
    "sort-exports": sortExports,
    "sort-jsx-attributes": sortJsxAttributes,
    "sort-object-keys": sortObjectKeys,
    "sort-specifiers": sortSpecifiers,
    "use-arrow-function": useArrowFunction,
    "use-export-type": useExportType,
    "use-flat-map": useFlatMap,
    "use-literal-keys": useLiteralKeys,
    "use-optional-chain": useOptionalChain,
    "use-semantic-elements": useSemanticElements,
    "use-simple-number-keys": useSimpleNumberKeys,
    "use-template": useTemplate,
  },
});
