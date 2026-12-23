import { describe, expect, it } from "bun:test";
import type { BlockDocument } from "../db/schema/base.js";
import {
  blocksToMarkdown,
  type ConvertMode,
  markdownToBlocks,
} from "./markdown-blocks.js";

type Styles = Partial<Record<"bold" | "italic" | "strike" | "code", true>>;

const text = (value: string, styles: Styles = {}) => ({
  type: "text",
  text: value,
  styles,
});

const block = (
  type: string,
  content: unknown[] | undefined,
  props: Record<string, unknown> = {},
  children: Record<string, unknown>[] = []
) => ({ id: crypto.randomUUID(), type, props, content, children });

const paragraph = (...content: unknown[]) => block("paragraph", content);

function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "id")
        .map(([key, inner]) => [key, withoutIds(inner)])
    );
  }
  return value;
}

function expectRoundTrip(
  doc: BlockDocument,
  mode: ConvertMode,
  existing?: BlockDocument
) {
  const markdown = blocksToMarkdown(doc, mode);
  expect(withoutIds(markdownToBlocks(markdown, mode, existing))).toEqual(
    withoutIds(doc)
  );
  return markdown;
}

describe("markdown round trip", () => {
  it("preserves inline styles, links inside styled runs, and every three-run style transition", () => {
    const styled = [
      paragraph(
        text("plain "),
        text("bold", { bold: true }),
        text(" "),
        text("italic", { italic: true }),
        text(" "),
        text("gone", { strike: true }),
        text(" "),
        text("x * y", { code: true })
      ),
    ];
    expect(expectRoundTrip(styled, "document")).toBe(
      "plain **bold** *italic* ~~gone~~ `x * y`"
    );

    const linked = [
      paragraph(
        text("see ", { bold: true }),
        {
          type: "link",
          href: "https://example.com/a_(b)",
          content: [
            text("the ", { bold: true }),
            text("docs", { bold: true, italic: true }),
          ],
        },
        text(" now", { bold: true })
      ),
    ];
    expect(expectRoundTrip(linked, "document")).toBe(
      "**see [the *docs*](https://example.com/a_(b\\)) now**"
    );

    const sets: Styles[] = [
      {},
      { bold: true },
      { italic: true },
      { strike: true },
      { code: true },
      { bold: true, italic: true },
      { bold: true, code: true },
      { italic: true, strike: true },
    ];
    for (const a of sets) {
      for (const b of sets) {
        for (const c of sets) {
          if (JSON.stringify(a) === JSON.stringify(b)) continue;
          if (JSON.stringify(b) === JSON.stringify(c)) continue;
          expectRoundTrip(
            [paragraph(text("ab", a), text("cd", b), text("ef", c))],
            "lyrics"
          );
        }
      }
    }
  });

  it("preserves document blocks (headings, nested lists, checks, quote, hard breaks) and keep placeholders for tables", () => {
    const table = {
      id: "table-1",
      type: "table",
      props: { textColor: "default" },
      content: { type: "tableContent", rows: [{ cells: [[text("cell")]] }] },
      children: [],
    };
    const doc = [
      ...[1, 2, 3, 4, 5, 6].map((level) =>
        block("heading", [text(`Level ${level}`)], { level })
      ),
      block("bulletListItem", [text("one")], {}, [
        block("bulletListItem", [text("two")], {}, [
          block("checkListItem", [text("three")], { checked: false }),
        ]),
      ]),
      block("numberedListItem", [text("first")]),
      block("checkListItem", [text("done")], { checked: true }),
      block("quote", [text("said "), text("loudly", { italic: true })]),
      block("codeBlock", [text("const a = 1;\n```\n<!-- keep:x -->")], {
        language: "typescript",
      }),
      table,
      { id: "divider-1", type: "divider", props: {}, children: [] },
      paragraph(text("one\n# two")),
    ];

    const markdown = expectRoundTrip(doc, "document", [table]);
    expect(markdown).toContain("<!-- keep:table-1 -->");
    expect(markdown).toContain("````typescript\n");
  });

  it("preserves lyrics sections, blank lines, and mode-specific block escaping", () => {
    const lyric = [
      block("paragraph", []),
      block("section", [text("Verse 1")]),
      paragraph(text("first line")),
      paragraph(text("second "), text("line", { italic: true })),
      block("paragraph", []),
      block("section", [text("Chorus")]),
      paragraph(text("#1 on the chart")),
      paragraph(text("[Chorus]")),
      block("paragraph", []),
    ];
    const md = expectRoundTrip(lyric, "lyrics");
    expect(md).toContain("\\#1 on the chart\n\\[Chorus\\]");

    // Document mode keeps [Chorus] as plain text and placeholders sections;
    // lyrics mode keeps fences as plain text and placeholders code blocks.
    const section = { ...block("section", [text("Chorus")]), id: "s" };
    const code = { ...block("codeBlock", [text("x")]), id: "c" };
    expect(blocksToMarkdown([section], "document")).toBe("<!-- keep:s -->");
    expect(blocksToMarkdown([code], "lyrics")).toBe("<!-- keep:c -->");
    expect(withoutIds(markdownToBlocks("[Chorus]", "document"))).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [text("[Chorus]")],
        children: [],
      },
    ]);
    expect(withoutIds(markdownToBlocks("```", "lyrics"))).toEqual([
      { type: "paragraph", props: {}, content: [text("```")], children: [] },
    ]);
  });

  it("handles literal delimiters, mid-word underscores, block-starter escapes, and unknown keep placeholders", () => {
    const parse = (markdown: string, mode: ConvertMode = "document") =>
      withoutIds(markdownToBlocks(markdown, mode));

    expect(parse("2 * 3")).toEqual([
      { type: "paragraph", props: {}, content: [text("2 * 3")], children: [] },
    ]);
    expect(parse("\\*\\*not bold\\*\\*")).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [text("**not bold**")],
        children: [],
      },
    ]);
    expect(parse("*a \\*")).toEqual([
      { type: "paragraph", props: {}, content: [text("*a *")], children: [] },
    ]);
    expect(parse("take_01_final.wav and _this_", "lyrics")).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [
          text("take_01_final.wav and "),
          text("this", { italic: true }),
        ],
        children: [],
      },
    ]);
    expect(parse("<!-- keep:missing -->\nkept")).toEqual([
      { type: "paragraph", props: {}, content: [text("kept")], children: [] },
    ]);

    expectRoundTrip(
      [
        paragraph(text("- not a list")),
        paragraph(text("1. not numbered")),
        paragraph(text("> not a quote")),
        paragraph(text("---")),
        paragraph(text("<!-- keep:x -->")),
        paragraph(text("``` not a fence")),
      ],
      "document"
    );

    const [first, second] = markdownToBlocks("a\n\nb", "document");
    expect(first?.id).toEqual(expect.any(String));
    expect(first?.id).not.toBe(second?.id);
  });

  it("joins soft lines in document mode, preserves lyric lines, and degrades unsupported styles/children cleanly", () => {
    expect(withoutIds(markdownToBlocks("one\ntwo", "document"))).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [text("one two")],
        children: [],
      },
    ]);
    expect(withoutIds(markdownToBlocks("one\n\n\n\ntwo", "lyrics"))).toEqual([
      { type: "paragraph", props: {}, content: [text("one")], children: [] },
      { type: "paragraph", props: {}, content: [], children: [] },
      { type: "paragraph", props: {}, content: [text("two")], children: [] },
    ]);

    const coloured = [
      {
        id: "p",
        type: "paragraph",
        props: { textColor: "red" },
        content: [
          {
            type: "text",
            text: "loud",
            styles: { underline: true, textColor: "red" },
          },
        ],
        children: [],
      },
    ];
    expect(blocksToMarkdown(coloured, "document")).toBe("loud");

    const headingWithChild = [
      block("heading", [text("Title")], { level: 2 }, [
        paragraph(text("child")),
      ]),
    ];
    expect(blocksToMarkdown(headingWithChild, "document")).toBe(
      "## Title\n\nchild"
    );
  });

  it("allows http, https, mailto, and relative link schemes while stripping unsafe schemes to plain text", () => {
    const parse = (md: string) => withoutIds(markdownToBlocks(md, "document"));

    // Allowed schemes stay links.
    expect(
      parse(
        "[web](https://example.com) [plain](http://example.com) [mail](mailto:a@b.test) [rel](/tracks/1) [hash](#verse) [dot](./a)"
      )
    ).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [
          {
            type: "link",
            href: "https://example.com",
            content: [text("web")],
          },
          text(" "),
          {
            type: "link",
            href: "http://example.com",
            content: [text("plain")],
          },
          text(" "),
          {
            type: "link",
            href: "mailto:a@b.test",
            content: [text("mail")],
          },
          text(" "),
          { type: "link", href: "/tracks/1", content: [text("rel")] },
          text(" "),
          { type: "link", href: "#verse", content: [text("hash")] },
          text(" "),
          { type: "link", href: "./a", content: [text("dot")] },
        ],
        children: [],
      },
    ]);

    // Unsafe or obfuscated schemes degrade to plain text runs without a link node.
    for (const unsafe of [
      "[click](javascript:void_0)",
      "[click](JAVASCRIPT:void_0)",
      "[click](java\tscript:void_0)",
      "[click](data:text/html,<script>x</script>)",
      "[click](vbscript:msgbox)",
      "[click](//evil.example/phish)",
    ]) {
      const blocks = parse(unsafe);
      expect(blocks).toEqual([
        {
          type: "paragraph",
          props: {},
          content: [text("click")],
          children: [],
        },
      ]);
    }

    // Even nested-paren payloads never emit a link node.
    const nested = markdownToBlocks("[click](javascript:alert(1))", "document");
    expect(
      (nested[0]?.content as { type: string }[]).some(
        (node) => node.type === "link"
      )
    ).toBe(false);
  });

  it("defers multi-line document paragraphs across soft wraps, hard breaks, and block boundaries", () => {
    const parse = (md: string) => withoutIds(markdownToBlocks(md, "document"));

    // Paragraph ending at EOF without a trailing blank line, with formatting spanning lines.
    expect(parse("**bold\n  across lines**\n*and italic*")).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [
          text("bold across lines", { bold: true }),
          text(" "),
          text("and italic", { italic: true }),
        ],
        children: [],
      },
    ]);

    // Hard breaks, escaped trailing backslashes, consecutive hard breaks, and trailing backslash at EOF.
    expect(parse("one\\\ntwo\\\\\nthree\\\n\\\nfour\\")).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [text("one\ntwo\\ three\n\nfour\\")],
        children: [],
      },
    ]);

    // Open paragraphs flush cleanly before non-text blocks.
    expect(parse("line one\nline two\n# Heading\nnext\n- item")).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [text("line one line two")],
        children: [],
      },
      {
        type: "heading",
        props: { level: 1 },
        content: [text("Heading")],
        children: [],
      },
      {
        type: "paragraph",
        props: {},
        content: [text("next")],
        children: [],
      },
      {
        type: "bulletListItem",
        props: {},
        content: [text("item")],
        children: [],
      },
    ]);
  });

  it("parses nested link formatting, intraword underscores, and unmatched inline tokens", () => {
    const parse = (md: string) => withoutIds(markdownToBlocks(md, "document"));

    // Nested inline styles inside link text and multiple links in one paragraph.
    expect(
      parse(
        "[a **b *c*** `d`](https://example.com/p\\)1) and [two](https://example.com/2)"
      )
    ).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [
          {
            type: "link",
            href: "https://example.com/p)1",
            content: [
              text("a "),
              text("b ", { bold: true }),
              text("c", { bold: true, italic: true }),
              text(" "),
              text("d", { code: true }),
            ],
          },
          text(" and "),
          {
            type: "link",
            href: "https://example.com/2",
            content: [text("two")],
          },
        ],
        children: [],
      },
    ]);

    // Unclosed `[` before a valid link and unclosed `(` after `](`.
    expect(parse("[outer [inner](https://example.com)")).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [
          {
            type: "link",
            href: "https://example.com",
            content: [text("outer [inner")],
          },
        ],
        children: [],
      },
    ]);
    expect(parse("[a [b [c](https://example.com")).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [text("[a [b [c](https://example.com")],
        children: [],
      },
    ]);

    // Intraword underscores mixed with emphasis and unmatched tokens.
    expect(parse("foo_bar_baz _em_ qux_1 _unclosed")).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [
          text("foo_bar_baz "),
          text("em", { italic: true }),
          text(" qux_1 _unclosed"),
        ],
        children: [],
      },
    ]);

    // Unmatched formatting marks and empty code spans stay literal.
    expect(parse("[unclosed *star ~~strike _under ``x`")).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [
          text("[unclosed *star ~~strike _under `"),
          text("x", { code: true }),
        ],
        children: [],
      },
    ]);
    expect(parse("[unclosed **bold ~~strike _under ``")).toEqual([
      {
        type: "paragraph",
        props: {},
        content: [text("[unclosed **bold ~~strike _under ``")],
        children: [],
      },
    ]);
  });

  it("handles a 200-line paragraph with repeated unmatched tokens in a single pass", () => {
    const lines = Array.from(
      { length: 200 },
      (_, i) =>
        `Line ${i} with [unclosed bracket and *unmatched star and take_${i}_final.wav`
    );
    const blocks = withoutIds(markdownToBlocks(lines.join("\n"), "document"));
    expect(blocks).toHaveLength(1);
    const first = blocks[0] as {
      type: string;
      content: { type: string; text: string; styles: Styles }[];
    };
    expect(first.type).toBe("paragraph");
    // Every pair of lines toggles italic via `*`; 200 `*` tokens form 100 italic runs.
    const reconstructed = first.content.map((run) => run.text).join("");
    expect(reconstructed).toBe(lines.join(" ").replace(/\*/g, ""));
    expect(first.content.filter((run) => run.styles.italic)).toHaveLength(100);
  });
});
