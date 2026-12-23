import eslintReact from "@eslint-react/eslint-plugin";
import jsxA11y from "eslint-plugin-jsx-a11y";

const MENUITEM_ROLES = new Set([
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
]);
const MENU_PARENT_ROLES = new Set(["menu", "menubar", "group"]);

function getStaticRole(openingElement) {
  for (const attr of openingElement.attributes ?? []) {
    if (attr.type !== "JSXAttribute" || attr.name?.name !== "role") continue;
    if (
      attr.value?.type === "Literal" &&
      typeof attr.value.value === "string"
    ) {
      return attr.value.value;
    }
    if (
      attr.value?.type === "JSXExpressionContainer" &&
      attr.value.expression?.type === "Literal" &&
      typeof attr.value.expression.value === "string"
    ) {
      return attr.value.expression.value;
    }
  }
  return null;
}

const ariaRequiredParentRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require menuitem roles to be nested inside a menu or menubar container",
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const role = getStaticRole(node);
        if (!role || !MENUITEM_ROLES.has(role)) return;

        let current = node.parent?.parent;
        let sawJsxAncestor = false;
        while (current) {
          if (current.type === "JSXElement") {
            sawJsxAncestor = true;
            const ancestorRole = getStaticRole(current.openingElement);
            if (ancestorRole && MENU_PARENT_ROLES.has(ancestorRole)) {
              return;
            }
          }
          current = current.parent;
        }

        if (sawJsxAncestor) {
          context.report({
            node,
            message: `Elements with role="${role}" must be contained within an element with role="menu" or role="menubar".`,
          });
        }
      },
    };
  },
};

/**
 * The React rules shared by every React surface in the monorepo — the Next.js
 * client, the shared UI library, and the dit app renderer. The TypeScript
 * preset leaves prop checking to the compiler.
 *
 * @type {import("eslint").Linter.Config}
 */
export const reactConfig = eslintReact.configs["recommended-typescript"];

/**
 * Targeted JSX accessibility rules covering ARIA roles, required ARIA
 * attributes and menu parent containers, and form/control labeling without
 * noisy false positives on custom `@base-ui/react` primitives.
 *
 * @type {import("eslint").Linter.Config}
 */
export const jsxA11yConfig = {
  plugins: {
    "jsx-a11y": jsxA11y,
    "jsx-a11y-extra": {
      rules: {
        "aria-required-parent": ariaRequiredParentRule,
      },
    },
  },
  rules: {
    "jsx-a11y/aria-props": "error",
    "jsx-a11y/aria-role": "error",
    "jsx-a11y/aria-unsupported-elements": "error",
    "jsx-a11y/control-has-associated-label": [
      "error",
      {
        depth: 3,
        ignoreElements: [
          "audio",
          "canvas",
          "embed",
          "input",
          "option",
          "td",
          "textarea",
          "tr",
          "video",
        ],
      },
    ],
    "jsx-a11y/label-has-associated-control": [
      "error",
      {
        controlComponents: [
          "Checkbox",
          "ComboboxInput",
          "ComposeInput",
          "Input",
          "Select",
          "Switch",
          "Textarea",
        ],
        depth: 3,
      },
    ],
    "jsx-a11y/role-supports-aria-props": "error",
    "jsx-a11y-extra/aria-required-parent": "error",
  },
};
