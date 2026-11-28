import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { defineSetting } from "./define.js";
import { documentAttributes, documentProperties } from "./document.js";
import { FIXTURE } from "./test-support.js";

const density = defineSetting({
  ...FIXTURE,
  key: "fixture.density",
  group: "fixture",
  scopes: ["user"],
  schema: z.enum(["comfortable", "compact"]),
  default: "comfortable",
  document: { attribute: "data-density", value: (v) => v },
});

const grain = defineSetting({
  ...FIXTURE,
  key: "fixture.grain",
  group: "fixture",
  scopes: ["user"],
  schema: z.boolean(),
  default: false,
  document: { attribute: "data-grain", value: (v) => (v ? "" : null) },
});

const plain = defineSetting({
  ...FIXTURE,
  key: "fixture.plain",
  group: "fixture",
  scopes: ["user"],
  schema: z.string(),
  default: "",
});

const accent = defineSetting({
  ...FIXTURE,
  key: "fixture.accent",
  group: "fixture",
  scopes: ["user"],
  schema: z.string(),
  default: "",
  document: {
    property: "--fixture-accent",
    value: (v) => (v === "" ? null : v),
  },
});

const definitions = [density, grain, plain, accent];

describe("document projection", () => {
  it("projects valid document attributes, omits null/property entries, and falls back to defaults on missing or invalid values", () => {
    expect(
      documentAttributes(
        {
          "fixture.density": "compact",
          "fixture.grain": true,
          "fixture.plain": "x",
          "fixture.accent": "#ff8800",
        },
        definitions
      )
    ).toEqual({ "data-density": "compact", "data-grain": "" });

    expect(
      documentAttributes(
        { "fixture.density": "compact", "fixture.grain": false },
        definitions
      )
    ).toEqual({ "data-density": "compact" });

    expect(documentAttributes({}, definitions)).toEqual({
      "data-density": "comfortable",
    });
    expect(
      documentAttributes(
        { "fixture.density": "roomy", "fixture.grain": "yes" },
        definitions
      )
    ).toEqual({ "data-density": "comfortable" });
  });

  it("projects valid CSS custom properties, omits null/attribute entries, and falls back on missing values", () => {
    expect(
      documentProperties(
        { "fixture.accent": "#ff8800", "fixture.density": "compact" },
        definitions
      )
    ).toEqual({ "--fixture-accent": "#ff8800" });

    expect(documentProperties({ "fixture.accent": "" }, definitions)).toEqual(
      {}
    );
    expect(documentProperties({}, definitions)).toEqual({});
  });
});
