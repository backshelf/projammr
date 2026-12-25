/**
 * Flags interactive JSX controls that combine visible JSX text children with
 * an explicit `aria-label` that omits, overrides, or splits the visible text
 * (WCAG 2.2 SC 2.5.3 Label in Name).
 *
 * Opt-in. A config that wants it spreads it under a `files` glob alongside
 * `designTokens`:
 *
 *     import { labelInName } from "@workspace/eslint-config/label-in-name";
 *     …
 *     { files: ["src/**\/*.{ts,tsx}"], ...labelInName },
 */

const INTERACTIVE_ELEMENTS = new Set([
  "button",
  "a",
  "Button",
  "TogglePill",
  "DropdownMenuItem",
  "AppLink",
  "ApiDownloadLink",
]);

function normalize(text) {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function getTagName(openingElement) {
  return openingElement.name?.type === "JSXIdentifier"
    ? openingElement.name.name
    : null;
}

function hasAttribute(openingElement, name) {
  return (openingElement.attributes ?? []).some(
    (attr) => attr.type === "JSXAttribute" && attr.name?.name === name
  );
}

function getStaticAttrString(attr) {
  if (!attr?.value) return null;
  if (attr.value.type === "Literal" && typeof attr.value.value === "string") {
    return attr.value.value;
  }
  if (
    attr.value.type === "JSXExpressionContainer" &&
    attr.value.expression?.type === "Literal" &&
    typeof attr.value.expression.value === "string"
  ) {
    return attr.value.expression.value;
  }
  return null;
}

function isHiddenElement(openingElement) {
  for (const attr of openingElement.attributes ?? []) {
    if (attr.type !== "JSXAttribute") continue;
    if (attr.name?.name === "aria-hidden") {
      if (attr.value === null) return true;
      const val = getStaticAttrString(attr);
      if (val === "true") return true;
      if (
        attr.value?.type === "JSXExpressionContainer" &&
        attr.value.expression?.type === "Literal" &&
        attr.value.expression.value === true
      ) {
        return true;
      }
    }
    if (attr.name?.name === "className") {
      const val = getStaticAttrString(attr);
      if (val && /\bsr-only\b/.test(val)) return true;
    }
  }
  return false;
}

/**
 * Extracts static visible text strings from JSX children. Conditional
 * expressions return both string branches when statically known so toggle
 * controls like `{isAdding ? "Cancel" : "+ Add"}` are checked in every state.
 */
function extractVisibleTextVariants(children) {
  let variants = [""];

  const appendText = (text) => {
    variants = variants.map((v) => v + text);
  };

  const appendBranches = (branchVariants) => {
    const next = [];
    for (const prefix of variants) {
      for (const suffix of branchVariants) {
        next.push(prefix + suffix);
      }
    }
    variants = next;
  };

  for (const child of children ?? []) {
    if (child.type === "JSXText") {
      appendText(child.value);
    } else if (child.type === "JSXExpressionContainer") {
      const expr = child.expression;
      if (expr.type === "Literal" && typeof expr.value === "string") {
        appendText(expr.value);
      } else if (expr.type === "ConditionalExpression") {
        const left = extractExprText(expr.consequent);
        const right = extractExprText(expr.alternate);
        if (left.length > 0 && right.length > 0) {
          appendBranches([...left, ...right]);
        }
      }
    } else if (child.type === "JSXElement") {
      if (isHiddenElement(child.openingElement)) continue;
      const nested = extractVisibleTextVariants(child.children);
      if (nested.length > 0) appendBranches(nested);
    } else if (child.type === "JSXFragment") {
      const nested = extractVisibleTextVariants(child.children);
      if (nested.length > 0) appendBranches(nested);
    }
  }

  return variants.map((v) => v.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function extractExprText(expr) {
  if (!expr) return [];
  if (expr.type === "Literal" && typeof expr.value === "string") {
    return [expr.value];
  }
  if (expr.type === "JSXElement") {
    if (isHiddenElement(expr.openingElement)) return [];
    return extractVisibleTextVariants(expr.children);
  }
  if (expr.type === "JSXFragment") {
    return extractVisibleTextVariants(expr.children);
  }
  return [];
}

/**
 * Extracts static aria-label strings for containment checking. Template
 * expressions are replaced with a non-matching sentinel (`\0`) so splitting a
 * visible phrase across an interpolation is caught. Returns `null` if the
 * expression cannot be statically evaluated.
 */
function extractAriaLabelVariants(attr) {
  if (!attr?.value) return null;
  if (attr.value.type === "Literal" && typeof attr.value.value === "string") {
    return [attr.value.value];
  }
  if (attr.value.type !== "JSXExpressionContainer") return null;
  return extractStringExprVariants(attr.value.expression);
}

function extractStringExprVariants(expr) {
  if (!expr) return null;
  if (expr.type === "Literal" && typeof expr.value === "string") {
    return [expr.value];
  }
  if (expr.type === "TemplateLiteral") {
    const joined = expr.quasis
      .map((quasi) => quasi.value.cooked ?? quasi.value.raw)
      .join("\0");
    return [joined];
  }
  if (expr.type === "ConditionalExpression") {
    const left = extractStringExprVariants(expr.consequent);
    const right = extractStringExprVariants(expr.alternate);
    if (left && right) return [...left, ...right];
    return null;
  }
  return null;
}

const noOverridingAriaLabelRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow aria-label on interactive JSX controls when it omits or splits visible JSX text (WCAG 2.2 SC 2.5.3 Label in Name)",
    },
    schema: [],
  },
  create(context) {
    return {
      JSXElement(node) {
        const tagName = getTagName(node.openingElement);
        if (!tagName || !INTERACTIVE_ELEMENTS.has(tagName)) return;

        const ariaLabelAttr = (node.openingElement.attributes ?? []).find(
          (attr) =>
            attr.type === "JSXAttribute" && attr.name?.name === "aria-label"
        );
        if (!ariaLabelAttr) return;
        if (hasAttribute(node.openingElement, "aria-hidden")) return;

        const visibleVariants = extractVisibleTextVariants(node.children);
        if (visibleVariants.length === 0) return;

        const labelVariants = extractAriaLabelVariants(ariaLabelAttr);
        if (labelVariants === null) {
          context.report({
            node: ariaLabelAttr,
            message: `WCAG 2.5.3 Label in Name: explicit aria-label on <${tagName}> with visible text ("${visibleVariants[0]}") may override the visible label. Prefer sr-only text or aria-describedby.`,
          });
          return;
        }

        for (const visible of visibleVariants) {
          const normalizedVisible = normalize(visible);
          if (!normalizedVisible || !/[\p{L}\p{N}]/u.test(normalizedVisible)) {
            continue;
          }
          const allContain = labelVariants.every((label) =>
            normalize(label).includes(normalizedVisible)
          );
          if (!allContain) {
            context.report({
              node: ariaLabelAttr,
              message: `WCAG 2.5.3 Label in Name: aria-label on <${tagName}> omits or splits visible text "${visible}". Prefer sr-only text or aria-describedby so the accessible name preserves the visible label.`,
            });
            return;
          }
        }
      },
    };
  },
};

/** @type {import("eslint").Linter.Config} */
export const labelInName = {
  plugins: {
    "label-in-name": {
      rules: {
        "no-overriding-aria-label": noOverridingAriaLabelRule,
      },
    },
  },
  rules: {
    "label-in-name/no-overriding-aria-label": "error",
  },
};
