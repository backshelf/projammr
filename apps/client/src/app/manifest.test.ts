import { describe, expect, it, mock } from "bun:test";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";
import { ICONS } from "./icon-ids";

const cachedBrand = mock(async () => DEFAULT_BRAND);
mock.module("@/lib/brand", () => ({ cachedBrand }));

const { generateImageMetadata } = await import("./icon");
const { default: manifest } = await import("./manifest");

// eslint-disable-next-line no-restricted-syntax -- a brand's own colours, stored as hex, not a class name
const THEME_COLOUR = "#123456";
// eslint-disable-next-line no-restricted-syntax -- a brand's own colours, stored as hex, not a class name
const BACKGROUND_COLOUR = "#654321";

describe("manifest", () => {
  it("matches every manifest and shortcut icon src/size to a served app/icon.tsx route", async () => {
    const routes = new Map(
      generateImageMetadata().map(({ id, size }) => [
        `/icon/${id}`,
        `${size.width}x${size.height}`,
      ])
    );
    const { icons, shortcuts } = await manifest();

    expect(icons?.length).toBe(ICONS.length);
    for (const icon of icons ?? []) {
      expect(routes.get(icon.src)).toBe(icon.sizes as string);
    }
    for (const shortcut of shortcuts ?? []) {
      for (const icon of shortcut.icons ?? []) {
        expect(routes.get(icon.src)).toBe(icon.sizes as string);
      }
    }
  });

  it("applies custom instance brand name and theme colours", async () => {
    cachedBrand.mockResolvedValueOnce({
      ...DEFAULT_BRAND,
      name: "Riverside Sessions",
      themeColour: THEME_COLOUR,
      backgroundColour: BACKGROUND_COLOUR,
    });

    const result = await manifest();
    expect(result.name).toBe("Riverside Sessions");
    expect(result.short_name).toBe("Riverside Sessions");
    expect(result.theme_color).toBe(THEME_COLOUR);
    expect(result.background_color).toBe(BACKGROUND_COLOUR);
  });

  it("declares a POST multipart share_target accepting audio files and text metadata", async () => {
    const result = await manifest();
    expect(result.share_target).toEqual({
      action: "/share-target",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [
          {
            name: "audio",
            accept: expect.arrayContaining([
              "audio/*",
              ".mp3",
              ".wav",
              ".flac",
            ]),
          },
        ],
      },
    });
  });
});
