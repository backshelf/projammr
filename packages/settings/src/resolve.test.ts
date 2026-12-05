import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { defineSetting } from "./define.js";
import { SETTINGS } from "./registry.js";
import {
  resolve,
  resolveSetting,
  type SettingLayers,
  type SettingLocks,
} from "./resolve.js";
import { FIXTURE } from "./test-support.js";

const layered = defineSetting({
  ...FIXTURE,
  key: "fixture.layered",
  group: "fixture",
  scopes: ["user", "project", "instance"],
  schema: z.string().min(1),
  default: "fallback",
});

const projectOnly = defineSetting({
  ...FIXTURE,
  key: "fixture.projectOnly",
  group: "fixture",
  scopes: ["project", "instance"],
  schema: z.string().min(1),
  default: "fallback",
});

const everyScope: SettingLayers = {
  user: { "fixture.layered": "mine" },
  project: { "fixture.layered": "project's" },
  instance: { "fixture.layered": "instance's" },
};

const locked = (
  scope: "project" | "instance",
  ...keys: string[]
): SettingLocks => ({ [scope]: new Set(keys) });

describe("resolveSetting", () => {
  it("resolves user > project > instance > env > default and ignores undeclared scopes", () => {
    expect(resolveSetting(layered, everyScope)).toEqual({
      value: "mine",
      source: "user",
    });
    expect(resolveSetting(layered, { ...everyScope, user: undefined })).toEqual(
      { value: "project's", source: "project" }
    );
    expect(
      resolveSetting(layered, {
        instance: everyScope.instance,
        env: { "fixture.layered": "from env" },
      })
    ).toEqual({ value: "instance's", source: "instance" });
    expect(
      resolveSetting(layered, { env: { "fixture.layered": "from env" } })
    ).toEqual({ value: "from env", source: "env" });
    expect(resolveSetting(layered, {})).toEqual({
      value: "fallback",
      source: "default",
    });

    expect(
      resolveSetting(projectOnly, {
        user: { "fixture.projectOnly": "mine" },
        instance: { "fixture.projectOnly": "instance's" },
      })
    ).toEqual({ value: "instance's", source: "instance" });
  });

  it("clones mutable defaults and returns schema-parsed (stripped) values", () => {
    const list = defineSetting({
      ...FIXTURE,
      key: "fixture.list",
      group: "fixture",
      scopes: ["user"],
      schema: z.array(z.string()),
      default: ["a", "b"],
    });
    resolveSetting(list, {}).value.push("c");
    expect(resolveSetting(list, {}).value).toEqual(["a", "b"]);

    const shaped = defineSetting({
      ...FIXTURE,
      key: "fixture.shaped",
      group: "fixture",
      scopes: ["user"],
      schema: z.object({ size: z.number() }),
      default: { size: 1 },
    });
    expect(
      resolveSetting(shaped, {
        user: { "fixture.shaped": { size: 2, stale: true } },
      })
    ).toEqual({ value: { size: 2 }, source: "user" });
  });

  it("falls past schema-rejected values, recording invalid stored scopes highest-first but not env", () => {
    expect(
      resolveSetting(layered, {
        user: { "fixture.layered": 4 },
        project: { "fixture.layered": null },
        env: { "fixture.layered": "from env" },
      })
    ).toEqual({
      value: "from env",
      source: "env",
      invalid: ["user", "project"],
    });

    expect(resolveSetting(layered, { env: { "fixture.layered": "" } })).toEqual(
      { value: "fallback", source: "default" }
    );
  });

  it("enforces project and instance locks with instance precedence and fallback on invalid locked rows", () => {
    expect(
      resolveSetting(layered, everyScope, locked("project", "fixture.layered"))
    ).toEqual({ value: "project's", source: "project", lockedBy: "project" });

    expect(
      resolveSetting(layered, everyScope, {
        ...locked("project", "fixture.layered"),
        ...locked("instance", "fixture.layered"),
      })
    ).toEqual({
      value: "instance's",
      source: "instance",
      lockedBy: "instance",
    });

    expect(
      resolveSetting(
        layered,
        { ...everyScope, project: { "fixture.layered": "" } },
        locked("project", "fixture.layered")
      )
    ).toEqual({
      value: "instance's",
      source: "instance",
      lockedBy: "project",
      invalid: ["project"],
    });
  });

  it("ignores locks on missing rows, undeclared scopes, non-lockable keys, or other keys", () => {
    expect(
      resolveSetting(
        layered,
        { user: everyScope.user, instance: everyScope.instance },
        locked("project", "fixture.layered")
      )
    ).toEqual({ value: "mine", source: "user" });

    expect(
      resolveSetting(layered, everyScope, locked("instance", "fixture.other"))
    ).toEqual({ value: "mine", source: "user" });

    const personal = defineSetting({
      ...FIXTURE,
      key: "fixture.personal",
      group: "fixture",
      scopes: ["user", "instance"],
      schema: z.string(),
      default: "fallback",
    });
    expect(
      resolveSetting(
        personal,
        {
          user: { "fixture.personal": "mine" },
          project: { "fixture.personal": "project's" },
        },
        locked("project", "fixture.personal")
      )
    ).toEqual({ value: "mine", source: "user" });

    const unlockable = defineSetting({
      ...FIXTURE,
      key: "fixture.unlockable",
      group: "fixture",
      scopes: ["project", "instance"],
      schema: z.string(),
      default: "fallback",
      lockable: false,
    });
    expect(
      resolveSetting(
        unlockable,
        {
          project: { "fixture.unlockable": "project's" },
          instance: { "fixture.unlockable": "instance's" },
        },
        locked("instance", "fixture.unlockable")
      )
    ).toEqual({ value: "project's", source: "project" });
  });
});

describe("resolve", () => {
  it("resolves every registered key with defaults and applies overrides", () => {
    const resolved = resolve({ user: { "editor.rhymePrefix": "//" } });
    expect(Object.keys(resolved)).toEqual(Object.keys(SETTINGS));
    expect(resolved["editor.rhymePrefix"]).toEqual({
      value: "//",
      source: "user",
    });
  });

  it("lets an explicit null override a non-null instance default on multi-scope nullable settings", () => {
    const withNullOverrides = resolve({
      user: { "navigation.defaultProject": null },
      project: {
        "project-audio.storageCapGb": null,
        "project-sharing.shareExpiresDays": null,
      },
      instance: {
        "navigation.defaultProject": 42,
        "project-audio.storageCapGb": 10,
        "project-sharing.shareExpiresDays": 30,
      },
    });

    expect(withNullOverrides["navigation.defaultProject"]).toEqual({
      value: null,
      source: "user",
    });
    expect(withNullOverrides["project-audio.storageCapGb"]).toEqual({
      value: null,
      source: "project",
    });
    expect(withNullOverrides["project-sharing.shareExpiresDays"]).toEqual({
      value: null,
      source: "project",
    });

    const inherited = resolve({
      instance: {
        "navigation.defaultProject": 42,
        "project-audio.storageCapGb": 10,
        "project-sharing.shareExpiresDays": 30,
      },
    });
    expect(inherited["navigation.defaultProject"]).toEqual({
      value: 42,
      source: "instance",
    });
    expect(inherited["project-audio.storageCapGb"]).toEqual({
      value: 10,
      source: "instance",
    });
    expect(inherited["project-sharing.shareExpiresDays"]).toEqual({
      value: 30,
      source: "instance",
    });
  });
});
