import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { defineSetting } from "./define.js";
import { settingsFor } from "./registry.js";
import { FIXTURE } from "./test-support.js";
import { valuesSchema } from "./values.js";

const name = defineSetting({
  ...FIXTURE,
  key: "fixture.name",
  group: "fixture",
  scopes: ["user"],
  schema: z.string().min(1),
  default: "untitled",
});

const mode = defineSetting({
  ...FIXTURE,
  key: "fixture.mode",
  group: "fixture",
  scopes: ["user"],
  schema: z.enum(["fast", "slow"]),
  default: "fast",
});

const cap = defineSetting({
  ...FIXTURE,
  key: "fixture.cap",
  group: "fixture",
  scopes: ["user"],
  schema: z.number().nonnegative().nullable(),
  default: null,
});

const patch = valuesSchema([name, mode, cap]);

describe("valuesSchema", () => {
  it("accepts partial patches and explicit null only for nullable settings", () => {
    expect(patch.parse({})).toEqual({});
    expect(patch.parse({ "fixture.mode": "slow" })).toEqual({
      "fixture.mode": "slow",
    });
    expect(patch.parse({ "fixture.cap": null })).toEqual({
      "fixture.cap": null,
    });
    expect(patch.safeParse({ "fixture.mode": null }).success).toBe(false);
  });

  it("rejects unrecognized keys and invalid values", () => {
    const unknown = patch.safeParse({ "fixture.name": "Demo", "fixture.x": 1 });
    expect(unknown.success).toBe(false);
    expect(unknown.error?.issues).toEqual([
      expect.objectContaining({
        code: "unrecognized_keys",
        keys: ["fixture.x"],
      }),
    ]);
    expect(patch.safeParse({ "fixture.name": "" }).success).toBe(false);
    expect(patch.safeParse({ "fixture.mode": "medium" }).success).toBe(false);
  });

  it("rejects out-of-scope keys when built from settingsFor", () => {
    const userPatch = valuesSchema(settingsFor("user"));
    expect(userPatch.safeParse({ "editor.rhymePrefix": "//" }).success).toBe(
      true
    );
    expect(
      userPatch.safeParse({ "instance-access.registration": "closed" }).success
    ).toBe(false);
  });
});
