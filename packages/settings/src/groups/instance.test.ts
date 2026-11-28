import { describe, expect, it } from "bun:test";
import { MAX_UPLOAD_CEILING_MB } from "../bounds.js";
import { SETTINGS } from "../registry.js";
import type { SettingDefinition } from "../types.js";
import { MCP_AUTH_SCOPES, MCP_SCOPES } from "./instance-integrations.js";
import { AUDIO_EXTENSIONS, IMAGE_TYPES } from "./instance-limits.js";
import { RATE_BUCKET_NAMES, RATE_BUCKETS } from "./instance-rate-limits.js";

const instanceSettings: [string, SettingDefinition][] = Object.entries(
  SETTINGS
).filter(([key]) => key.startsWith("instance-"));

const keysWhere = (test: (definition: SettingDefinition) => boolean) =>
  instanceSettings
    .filter(([, definition]) => test(definition))
    .map(([key]) => key)
    .sort();

describe("instance settings invariants", () => {
  it("scopes all instance settings to instance-only and exposes only the intended public keys", () => {
    for (const [key, definition] of instanceSettings) {
      expect(definition.scopes, key).toEqual(["instance"]);
      expect(definition.lockable, key).toBe(false);
    }

    expect(keysWhere(({ audience }) => audience === "public")).toEqual(
      [
        "instance-access.registration",
        "instance-access.guestAccess",
        "instance-access.passwordMax",
        "instance-access.passwordMin",
        "instance-access.selfDeletion",
        "instance-branding.backgroundColour",
        "instance-branding.iconImageId",
        "instance-branding.logoImageId",
        "instance-branding.name",
        "instance-branding.themeColour",
        "instance-branding.updateCheck",
      ].sort()
    );
    expect(keysWhere(({ audience }) => audience === "all")).toEqual([]);
  });

  it("flags boot-read session and MCP settings as restartRequired", () => {
    expect(
      keysWhere(({ restartRequired }) => restartRequired === true)
    ).toEqual([
      "instance-access.sessionLifetimeDays",
      "instance-integrations.mcpAccessTokenHours",
      "instance-integrations.mcpEnabled",
      "instance-integrations.mcpRefreshTokenDays",
    ]);
  });

  it("enforces bounds on upload ceiling, retention, MCP token lifetimes, and hex theme colours", () => {
    const upload = SETTINGS["instance-limits.maxUploadMb"].schema;
    expect(upload.safeParse(MAX_UPLOAD_CEILING_MB).success).toBe(true);
    expect(upload.safeParse(MAX_UPLOAD_CEILING_MB + 1).success).toBe(false);
    expect(upload.safeParse(0).success).toBe(false);

    const saveRetention =
      SETTINGS["instance-jobs.saveContentRetentionDays"].schema;
    expect(saveRetention.safeParse(null).success).toBe(false);
    expect(saveRetention.safeParse(0).success).toBe(false);
    expect(saveRetention.safeParse(36500).success).toBe(true);
    expect(saveRetention.safeParse(36501).success).toBe(false);

    const mcpAccess =
      SETTINGS["instance-integrations.mcpAccessTokenHours"].schema;
    expect(mcpAccess.safeParse(0).success).toBe(false);
    expect(mcpAccess.safeParse(720).success).toBe(true);
    expect(mcpAccess.safeParse(721).success).toBe(false);

    const mcpRefresh =
      SETTINGS["instance-integrations.mcpRefreshTokenDays"].schema;
    expect(mcpRefresh.safeParse(0).success).toBe(false);
    expect(mcpRefresh.safeParse(365).success).toBe(true);
    expect(mcpRefresh.safeParse(366).success).toBe(false);

    expect(MCP_SCOPES).toEqual(["read", "write"]);
    expect(MCP_AUTH_SCOPES).toEqual(["read", "write", "offline_access"]);

    const colour = SETTINGS["instance-branding.themeColour"].schema;
    expect(colour.safeParse("#1A2b3c").success).toBe(true);
    expect(colour.safeParse("#fff").success).toBe(false);
    expect(colour.safeParse("red").success).toBe(false);

    for (const key of [
      "instance-limits.projectCapGb",
      "instance-limits.userCapGb",
      "instance-jobs.activityRetentionDays",
      "instance-branding.logoImageId",
      "instance-branding.iconImageId",
    ] as const) {
      expect(SETTINGS[key].schema.safeParse(null).success, key).toBe(true);
    }
    expect(SETTINGS["instance-limits.projectCapGb"].schema.parse(0)).toBe(0);
  });

  it("matches upload multiselect options to supported audio and image types", () => {
    expect(SETTINGS["instance-limits.audioTypes"].control).toEqual({
      kind: "multiselect",
      options: AUDIO_EXTENSIONS.map((value) => ({ value, label: value })),
    });
    expect(SETTINGS["instance-limits.imageTypes"].control).toEqual({
      kind: "multiselect",
      options: IMAGE_TYPES.map((value) => ({ value, label: value })),
    });
  });

  it("declares every rate-limit bucket and enforces every bucket's minimum floor", () => {
    expect(keysWhere(({ group }) => group === "instance-rate-limits")).toEqual(
      RATE_BUCKET_NAMES.flatMap((name) => [
        `instance-rate-limits.${name}.burst`,
        `instance-rate-limits.${name}.perMinute`,
      ]).sort()
    );

    for (const name of RATE_BUCKET_NAMES) {
      const { floor, burst, perMinute } = RATE_BUCKETS[name];
      for (const [field, least, fallback] of [
        ["burst", floor.burst, burst],
        ["perMinute", floor.perMinute, perMinute],
      ] as const) {
        const setting = SETTINGS[`instance-rate-limits.${name}.${field}`];
        expect(setting.default, `${name}.${field}`).toBe(fallback);
        expect(
          setting.schema.safeParse(least).success,
          `${name}.${field}`
        ).toBe(true);
        const below = setting.schema.safeParse(least - 1);
        expect(below.success, `${name}.${field}`).toBe(false);
        expect(below.error?.issues[0]?.message).toContain(String(least));
      }
    }
  });
});
