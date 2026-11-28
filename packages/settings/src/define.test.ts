import { describe, expect, it } from "bun:test";
import { z } from "zod";
import {
  buildRegistry,
  defineGroup,
  defineSetting,
  type GroupModule,
} from "./define.js";
import { FIXTURE } from "./test-support.js";
import type { SettingGroup, SettingScope } from "./types.js";

const group = (id: string, order = 10): SettingGroup =>
  defineGroup({ id, section: "personal", label: id, order });

const text = <const K extends `${string}.${string}`>(
  key: K,
  g: K extends `${infer G}.${string}` ? G : never
) =>
  defineSetting({
    ...FIXTURE,
    key,
    group: g,
    scopes: ["user"],
    schema: z.string(),
    default: "",
  });

describe("defineGroup & defineSetting", () => {
  it("validates group ids, key-group prefixes, and default-vs-schema alignment", () => {
    for (const badId of ["", "editor.lyrics"]) {
      expect(() => group(badId)).toThrow(`Setting group "${badId}"`);
    }
    expect(() =>
      defineSetting({
        ...FIXTURE,
        key: "editor.size",
        group: "editor",
        scopes: ["user"],
        schema: z.number().min(1),
        default: 0,
      })
    ).toThrow('Setting "editor.size": the default does not parse its schema');

    expect(() =>
      defineSetting({
        ...FIXTURE,
        key: "lyrics.font",
        // @ts-expect-error the group is the key's first segment
        group: "editor",
        scopes: ["user"],
        schema: z.string(),
        default: "",
      })
    ).toThrow('Setting "lyrics.font": a key is its group\'s id');

    expect(() => text("editor.", "editor")).toThrow('Setting "editor."');
  });

  it("enforces highest-first non-empty scope cascades", () => {
    expect(() =>
      defineSetting({
        ...FIXTURE,
        key: "editor.font",
        group: "editor",
        scopes: [],
        schema: z.string(),
        default: "",
      })
    ).toThrow('Setting "editor.font": scopes is empty');

    for (const bad of [
      ["instance", "user"],
      ["user", "instance", "project"],
      ["user", "user"],
    ] as SettingScope[][]) {
      expect(() =>
        defineSetting({
          ...FIXTURE,
          key: "editor.font",
          group: "editor",
          scopes: bad,
          schema: z.string(),
          default: "",
        })
      ).toThrow('Setting "editor.font": scopes run highest first');
    }

    for (const good of [
      ["user", "project", "instance"],
      ["project", "instance"],
      ["instance"],
    ] as SettingScope[][]) {
      expect(() =>
        defineSetting({
          ...FIXTURE,
          key: "editor.font",
          group: "editor",
          scopes: good,
          schema: z.string(),
          default: "",
        })
      ).not.toThrow();
    }
  });
});

describe("buildRegistry", () => {
  const mod = (
    id: string,
    settings: GroupModule["settings"],
    order = 10
  ): GroupModule => ({ group: group(id, order), settings });

  it("rejects duplicate keys, duplicate groups, and cross-group key placement", () => {
    expect(() =>
      buildRegistry({
        editor: mod("editor", [text("editor.font", "editor")]),
        lyrics: mod("lyrics", [text("editor.font", "editor")], 20),
      })
    ).toThrow(
      'Setting "editor.font" is declared twice, in group "editor" and in group "lyrics"'
    );

    expect(() =>
      buildRegistry({
        editor: mod("editor", [text("notes.font", "notes")]),
      })
    ).toThrow(
      'Setting "notes.font" is declared in group "editor", but its key names group "notes"'
    );

    expect(() =>
      buildRegistry({
        editor: mod("editor", []),
        editorAgain: mod("editor", [], 20),
      })
    ).toThrow('Setting group "editor" is declared twice');
  });

  it("rejects conflicting document attributes or CSS custom properties", () => {
    const writingAttr = <const K extends `${string}.${string}`>(
      key: K,
      g: K extends `${infer G}.${string}` ? G : never
    ) =>
      defineSetting({
        ...FIXTURE,
        key,
        group: g,
        scopes: ["user"],
        schema: z.string(),
        default: "",
        document: { attribute: "data-font", value: (v) => v },
      });
    expect(() =>
      buildRegistry({
        editor: mod("editor", [writingAttr("editor.font", "editor")]),
        notes: mod("notes", [writingAttr("notes.font", "notes")], 20),
      })
    ).toThrow(
      'Setting "notes.font" writes the document attribute "data-font", which "editor.font" already writes'
    );

    const writingProp = <const K extends `${string}.${string}`>(
      key: K,
      g: K extends `${infer G}.${string}` ? G : never
    ) =>
      defineSetting({
        ...FIXTURE,
        key,
        group: g,
        scopes: ["user"],
        schema: z.string(),
        default: "",
        document: { property: "--accent", value: (v) => v },
      });
    expect(() =>
      buildRegistry({
        editor: mod("editor", [writingProp("editor.font", "editor")]),
        notes: mod("notes", [writingProp("notes.font", "notes")], 20),
      })
    ).toThrow(
      'Setting "notes.font" writes the document property "--accent", which "editor.font" already writes'
    );
  });

  it("orders groups by order then id, and settings by group", () => {
    const { groups, settings } = buildRegistry({
      beta: mod("beta", [text("beta.a", "beta")], 20),
      alpha: mod("alpha", [text("alpha.b", "alpha")], 20),
      gamma: mod("gamma", [text("gamma.c", "gamma")], 5),
    });
    expect(groups.map(({ id }) => id)).toEqual(["gamma", "alpha", "beta"]);
    expect(Object.keys(settings)).toEqual(["gamma.c", "alpha.b", "beta.a"]);
  });
});
