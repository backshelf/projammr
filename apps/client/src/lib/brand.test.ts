import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const cachedInstance = mock<() => Promise<unknown>>();
mock.module("@/lib/server-data", () => ({ cachedInstance }));

const { cachedBrand } = await import("./brand");
const { DEFAULT_BRAND } = await import("./brand-defaults");

const brand = {
  name: "Riverside Sessions",
  logoImageId: 12,
  iconImageId: null,
  // eslint-disable-next-line no-restricted-syntax -- the brand's own colours, stored as hex, not a class name
  themeColour: "#123456",
  // eslint-disable-next-line no-restricted-syntax -- the brand's own colours, stored as hex, not a class name
  backgroundColour: "#654321",
  logoImagePath: "logos/riverside.webp",
  iconImagePath: null,
};

beforeEach(() => {
  cachedInstance.mockReset();
});

describe("cachedBrand", () => {
  it("reads the instance's own brand", async () => {
    cachedInstance.mockResolvedValue({ brand });

    expect(await cachedBrand()).toEqual(brand);
  });

  it("falls back to the registry defaults when the instance read fails or rejects", async () => {
    cachedInstance.mockResolvedValue({ error: "Failed to read the instance" });
    expect(await cachedBrand()).toEqual(DEFAULT_BRAND);

    cachedInstance.mockRejectedValue(new TypeError("fetch failed"));
    expect(await cachedBrand()).toEqual(DEFAULT_BRAND);
  });
});
