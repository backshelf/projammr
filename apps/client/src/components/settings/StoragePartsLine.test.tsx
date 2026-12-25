import { cleanup, render, screen } from "@testing-library/react";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));

const { StoragePartsLine } = await import("./StoragePartsLine");
const format = defaultFormatters("UTC");
const parts = {
  audioBytes: 2048,
  attachmentBytes: 0,
  imageBytes: 1024,
  repositoryBytes: 4096,
};

afterEach(cleanup);

describe("StoragePartsLine", () => {
  it("names each part that takes space, biggest first", () => {
    render(<StoragePartsLine parts={parts} format={format} />);
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent)
    ).toEqual([
      `Repositories ${format.bytes(4096, 1)}`,
      `·Audio ${format.bytes(2048, 1)}`,
      `·Images ${format.bytes(1024, 1)}`,
    ]);
  });

  it("counts the repositories and leads to their page, even when they take nothing", () => {
    render(
      <StoragePartsLine
        parts={{ ...parts, repositoryBytes: 0 }}
        repositories={{ count: 2, href: "/project/1/repo" }}
        format={format}
      />
    );
    expect(
      screen.getByRole("link", { name: /^2 repositories/ }).getAttribute("href")
    ).toBe("/project/1/repo");
  });

  it("is absent when nothing is stored", () => {
    const { container } = render(
      <StoragePartsLine
        parts={{
          audioBytes: 0,
          attachmentBytes: 0,
          imageBytes: 0,
          repositoryBytes: 0,
        }}
        repositories={{ count: 0, href: "/project/1/repo" }}
        format={format}
      />
    );
    expect(container.textContent).toBe("");
  });
});
