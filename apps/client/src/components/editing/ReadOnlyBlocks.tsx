"use client";

import { safeHref } from "@/lib/links";
import { Check } from "@backshelf/icons";
import { splitSoftBreaks } from "@workspace/ui/components/block-editor/lyrics/normalise";
import type { parseInitialValue } from "@workspace/ui/lib/block-document";
import { keyedByContent } from "@workspace/ui/lib/keyed";
import { cn } from "@workspace/ui/lib/utils";
import { Fragment, type ReactNode } from "react";

type StoredBlock = ReturnType<typeof parseInitialValue>[number];

function inlineKeyOf(item: unknown): string {
  if (typeof item === "string") return `s:${item}`;
  if (!item || typeof item !== "object") return "null";
  const node = item as { type?: string; text?: string; href?: string };
  return `${node.type ?? "text"}:${node.href ?? node.text ?? ""}`;
}

function blockKeyOf(block: StoredBlock): string {
  const b = block as { id?: string; type?: string };
  return b.id ? `id:${b.id}` : `${b.type ?? "block"}:${JSON.stringify(block)}`;
}

function renderInline(content: unknown): ReactNode {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;

  return keyedByContent(content, inlineKeyOf).map(({ key, item }) => {
    if (typeof item === "string") return <Fragment key={key}>{item}</Fragment>;
    if (!item || typeof item !== "object") return null;
    const node = item as {
      type?: string;
      text?: string;
      href?: string;
      content?: unknown;
      styles?: {
        bold?: boolean;
        italic?: boolean;
        underline?: boolean;
        strike?: boolean;
        code?: boolean;
      };
    };

    if (node.type === "link") {
      const href = safeHref(node.href);
      const inner = renderInline(node.content);
      return href ? (
        <a key={key} href={href} target="_blank" rel="noopener noreferrer">
          {inner}
        </a>
      ) : (
        <Fragment key={key}>{inner}</Fragment>
      );
    }

    let el: ReactNode = node.text ?? "";
    const styles = node.styles;
    if (styles?.code) el = <code>{el}</code>;
    if (styles?.bold) el = <strong>{el}</strong>;
    if (styles?.italic) el = <em>{el}</em>;
    if (styles?.underline) el = <u>{el}</u>;
    if (styles?.strike) el = <s>{el}</s>;
    return <Fragment key={key}>{el}</Fragment>;
  });
}

function renderBlockContent(
  block: StoredBlock,
  lyricsMode: boolean
): ReactNode {
  const b = block as {
    type?: string;
    props?: { level?: number; checked?: boolean };
    content?: unknown;
    children?: StoredBlock[];
  };
  const inline = renderInline(b.content);
  const nested =
    Array.isArray(b.children) && b.children.length > 0 ? (
      <div className="pl-5">
        <ReadOnlyBlocks blocks={b.children} lyricsMode={lyricsMode} />
      </div>
    ) : null;

  switch (b.type) {
    case "heading": {
      const level = b.props?.level;
      if (level === 1)
        return (
          <>
            <h1>{inline}</h1>
            {nested}
          </>
        );
      if (level === 2)
        return (
          <>
            <h2>{inline}</h2>
            {nested}
          </>
        );
      if (level === 3)
        return (
          <>
            <h3>{inline}</h3>
            {nested}
          </>
        );
      return (
        <>
          <h4>{inline}</h4>
          {nested}
        </>
      );
    }
    case "section":
      return (
        <>
          <div data-content-type="section">{inline}</div>
          {nested}
        </>
      );
    case "quote":
      return (
        <>
          <blockquote>{inline}</blockquote>
          {nested}
        </>
      );
    case "codeBlock":
      return (
        <>
          <pre className="my-2 overflow-x-auto rounded-sm bg-paper-sunk p-3">
            <code>{inline}</code>
          </pre>
          {nested}
        </>
      );
    case "checkListItem": {
      const checked = Boolean(b.props?.checked);
      return (
        <div className="my-1">
          <div className="flex items-baseline gap-2">
            <span
              aria-hidden
              className={cn(
                "inline-grid size-3.5 shrink-0 translate-y-0.5 place-items-center rounded-sm border",
                checked
                  ? "border-art bg-art text-paper"
                  : "border-rule-strong bg-transparent"
              )}
            >
              {checked && <Check className="size-2.5" strokeWidth={2.4} />}
            </span>
            <span className="sr-only">
              {checked ? "Completed" : "Not completed"}
            </span>
            <span className={cn(checked && "line-through opacity-75")}>
              {inline}
            </span>
          </div>
          {nested}
        </div>
      );
    }
    case "bulletListItem":
    case "numberedListItem":
      return (
        <li>
          {inline}
          {nested}
        </li>
      );
    default:
      return (
        <>
          <p className="min-h-[1.25em]">{inline}</p>
          {nested}
        </>
      );
  }
}

type BlockSegment =
  | { kind: "single"; key: string; block: StoredBlock }
  | {
      kind: "list";
      key: string;
      listType: "bulletListItem" | "numberedListItem";
      items: { key: string; block: StoredBlock }[];
    };

/**
 * Lightweight static renderer for stored BlockNote documents. Renders prose,
 * headings, lists, checklists, links, and lyric section labels without loading
 * BlockNote or ProseMirror.
 */
export function ReadOnlyBlocks({
  blocks,
  lyricsMode = false,
}: {
  blocks: readonly StoredBlock[];
  lyricsMode?: boolean;
}) {
  const normalized = lyricsMode ? splitSoftBreaks([...blocks]) : blocks;
  const segments: BlockSegment[] = [];
  const keyed = keyedByContent(normalized, blockKeyOf);
  let i = 0;
  while (i < keyed.length) {
    const current = keyed[i]!;
    const type = (current.item as { type?: string }).type;
    if (type === "bulletListItem" || type === "numberedListItem") {
      const items: { key: string; block: StoredBlock }[] = [];
      while (
        i < keyed.length &&
        (keyed[i]!.item as { type?: string }).type === type
      ) {
        items.push({ key: keyed[i]!.key, block: keyed[i]!.item });
        i++;
      }
      segments.push({
        kind: "list",
        key: `list:${items[0]!.key}`,
        listType: type,
        items,
      });
      continue;
    }
    segments.push({ kind: "single", key: current.key, block: current.item });
    i++;
  }

  return (
    <>
      {segments.map((segment) => {
        if (segment.kind === "list") {
          const ListTag = segment.listType === "numberedListItem" ? "ol" : "ul";
          return (
            <ListTag
              key={segment.key}
              className={cn(
                "my-1 pl-5",
                segment.listType === "numberedListItem"
                  ? "list-decimal"
                  : "list-disc"
              )}
            >
              {segment.items.map(({ key, block }) => (
                <Fragment key={key}>
                  {renderBlockContent(block, lyricsMode)}
                </Fragment>
              ))}
            </ListTag>
          );
        }
        return (
          <Fragment key={segment.key}>
            {renderBlockContent(segment.block, lyricsMode)}
          </Fragment>
        );
      })}
    </>
  );
}
