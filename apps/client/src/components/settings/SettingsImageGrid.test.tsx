import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Image } from "@workspace/api/api";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";

mock.module("next/image", () => ({
  default: ({ alt, src, className }: ComponentProps<"img">) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} src={src} className={className} />
  ),
}));

const { default: SettingsImageGrid } = await import("./SettingsImageGrid");

afterEach(cleanup);

describe("SettingsImageGrid", () => {
  it("renders hairline rows without Cards and gives the preview button an accessible label, title, and 44px coarse target", () => {
    const images: Image[] = [
      {
        id: 1,
        name: "very-long-cover-artwork-filename-master-final.png",
        assetPath: "images/cover.png",
        projectId: 7,
        size: 12000,
        mimeType: "image/png",
        createdAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-01T00:00:00.000Z",
      } as unknown as Image,
    ];

    const { container } = render(<SettingsImageGrid images={images} />);

    expect(container.querySelector('[data-slot="card"]')).toBeNull();
    const titleEl = screen.getByText(
      "very-long-cover-artwork-filename-master-final.png"
    );
    expect(titleEl.getAttribute("title")).toBe(
      "very-long-cover-artwork-filename-master-final.png"
    );

    const preview = screen.getByRole("button", {
      name: "Preview very-long-cover-artwork-filename-master-final.png",
    });
    expect(preview.getAttribute("title")).toBe(
      "Preview very-long-cover-artwork-filename-master-final.png"
    );
    expect(preview.className).toContain("coarse:size-11");

    fireEvent.click(preview);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
