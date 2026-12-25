const SKIPPED_TAGS = new Set(["SVG", "STYLE", "SCRIPT", "NOSCRIPT"]);
const BLOCK_TAGS = new Set([
  "DIV",
  "P",
  "LI",
  "UL",
  "OL",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "SECTION",
  "ARTICLE",
  "HEADER",
  "FOOTER",
  "MAIN",
  "NAV",
  "ASIDE",
  "TR",
  "TD",
  "TH",
]);

/** Collapses whitespace, trims, and lowercases text for SC 2.5.3 comparison. */
export function normalizeLabelText(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function isSrOnly(element: Element): boolean {
  return element.classList.contains("sr-only");
}

function isHiddenFromView(element: Element): boolean {
  if (element.hasAttribute("hidden")) return true;
  if (element instanceof HTMLElement) {
    if (element.style.display === "none") return true;
    if (element.style.visibility === "hidden") return true;
  }
  return false;
}

function isBlockBoundary(element: Element): boolean {
  if (BLOCK_TAGS.has(element.tagName.toUpperCase())) return true;
  return (
    element.classList.contains("block") || element.classList.contains("flex")
  );
}

function appendChunk(parts: string[], chunk: string, separate: boolean): void {
  if (!chunk) return;
  if (
    separate &&
    parts.length > 0 &&
    !/\s$/.test(parts[parts.length - 1]!) &&
    !/^\s/.test(chunk)
  ) {
    parts.push(" ");
  }
  parts.push(chunk);
}

function collectText(
  node: Node,
  options: { includeSrOnly: boolean; includeAriaHidden: boolean },
  parts: string[]
): void {
  if (node.nodeType === 3 /* Node.TEXT_NODE */) {
    appendChunk(parts, node.textContent ?? "", false);
    return;
  }

  if (node.nodeType !== 1 /* Node.ELEMENT_NODE */) return;

  const element = node as Element;
  if (SKIPPED_TAGS.has(element.tagName.toUpperCase())) return;
  if (isHiddenFromView(element)) return;
  if (!options.includeSrOnly && isSrOnly(element)) return;
  if (
    !options.includeAriaHidden &&
    element.getAttribute("aria-hidden") === "true"
  ) {
    return;
  }

  const separate = isBlockBoundary(element);
  if (element.tagName.toUpperCase() === "IMG") {
    const alt = element.getAttribute("alt");
    if (alt) appendChunk(parts, alt, separate);
    return;
  }

  const childParts: string[] = [];
  for (const child of Array.from(element.childNodes)) {
    collectText(child, options, childParts);
  }
  appendChunk(parts, childParts.join(""), separate);
}

/**
 * Extracts the visible text presented inside an interactive control, excluding
 * visually hidden (`sr-only`), hidden, and decorative (`aria-hidden`) nodes.
 */
export function getVisibleText(element: Element): string {
  const parts: string[] = [];
  for (const child of Array.from(element.childNodes)) {
    collectText(
      child,
      { includeSrOnly: false, includeAriaHidden: false },
      parts
    );
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}

/**
 * Computes the accessible name of an interactive control following AccName
 * precedence: `aria-labelledby`, then `aria-label`, then name from content
 * (including `sr-only` text).
 */
export function getAccessibleName(element: Element): string {
  const labelledBy = element.getAttribute("aria-labelledby")?.trim();
  if (labelledBy) {
    const doc = element.ownerDocument;
    const chunks = labelledBy
      .split(/\s+/)
      .map((id) => {
        const target = doc.getElementById(id);
        if (!target) return "";
        const parts: string[] = [];
        collectText(
          target,
          { includeSrOnly: true, includeAriaHidden: true },
          parts
        );
        return parts.join("").replace(/\s+/g, " ").trim();
      })
      .filter(Boolean);
    if (chunks.length > 0) return chunks.join(" ");
  }

  const ariaLabel = element.getAttribute("aria-label")?.trim();
  if (ariaLabel) return ariaLabel.replace(/\s+/g, " ");

  const parts: string[] = [];
  for (const child of Array.from(element.childNodes)) {
    collectText(
      child,
      { includeSrOnly: true, includeAriaHidden: false },
      parts
    );
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}

/**
 * Asserts WCAG 2.2 SC 2.5.3 Label in Name: the element's computed accessible
 * name must contain its normalized visible text as a contiguous substring.
 */
export function expectLabelInName(element: Element): void {
  const visible = getVisibleText(element);
  const normalizedVisible = normalizeLabelText(visible);
  if (!normalizedVisible) {
    throw new Error(
      `Expected element <${element.localName}> to have visible text for Label in Name check, but found none.`
    );
  }

  const accessible = getAccessibleName(element);
  const normalizedAccessible = normalizeLabelText(accessible);

  if (!normalizedAccessible.includes(normalizedVisible)) {
    throw new Error(
      `WCAG 2.5.3 Label in Name violation on <${element.localName}>: accessible name "${accessible}" does not contain visible text "${visible}".`
    );
  }
}
