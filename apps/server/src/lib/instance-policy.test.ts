import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";
import { MAX_UPLOAD_CEILING_MB } from "@workspace/settings/bounds";
import { stubEnv, unstubAllEnvs } from "@workspace/test/env";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";
import {
  DEFAULT_INSTANCE_POLICY,
  instancePolicy,
  MAX_REQUEST_BODY_BYTES,
  onInstancePolicyChange,
  policySource,
  refreshInstancePolicy,
  settingsRefusedBy,
  uploadLimitBytes,
} from "./instance-policy.js";

// Each seed case reloads the module against a stubbed environment; letting the
// real `.env` load would put the developer's own values back on every reload.
mock.module("dotenv/config", () => ({}));

const MIB = 1024 * 1024;

const SEEDS = [
  "MAX_UPLOAD_MB",
  "MAX_PROJECT_GB",
  "MAX_USER_GB",
  "MEDIA_CONCURRENCY",
  "SAVE_CONTENT_RETENTION_DAYS",
  "LOG_LEVEL",
];

async function loadPolicy(vars: Record<string, string | undefined>) {
  unstubAllEnvs();
  for (const name of SEEDS) stubEnv(name, undefined);
  delete require.cache[require.resolve("./instance-policy.js")];
  for (const [key, value] of Object.entries(vars)) stubEnv(key, value);
  return import("./instance-policy.js");
}

describe("env seeding", () => {
  beforeEach(() => {
    for (const name of SEEDS) stubEnv(name, undefined);
  });

  afterEach(() => {
    unstubAllEnvs();
  });

  it("seeds env-backed settings (treating zero as a real cap and blanks as unset)", async () => {
    const { DEFAULT_INSTANCE_POLICY: seeded, SEEDED_SETTINGS } =
      await loadPolicy({
        MAX_UPLOAD_MB: "40",
        MAX_PROJECT_GB: "1.5",
        MAX_USER_GB: "0",
        MEDIA_CONCURRENCY: "4",
        SAVE_CONTENT_RETENTION_DAYS: "30",
        LOG_LEVEL: "WARN",
      });

    expect(seeded.limits.maxUploadMb).toBe(40);
    expect(seeded.limits.projectCapGb).toBe(1.5);
    expect(seeded.limits.userCapGb).toBe(0);
    expect(seeded.jobs.analysisWorkers).toBe(4);
    expect(seeded.jobs.saveContentRetentionDays).toBe(30);
    expect(seeded.integrations.logLevel).toBe("warn");
    expect(SEEDED_SETTINGS["instance-limits.maxUploadMb"]).toBe(40);

    const blank = await loadPolicy({ MAX_UPLOAD_MB: "", MAX_PROJECT_GB: " " });
    expect(blank.DEFAULT_INSTANCE_POLICY.limits.maxUploadMb).toBe(128);
    expect(blank.DEFAULT_INSTANCE_POLICY.limits.projectCapGb).toBeNull();
  });

  it("refuses invalid seed values on import, naming the variable", async () => {
    for (const [name, value] of [
      ["MAX_UPLOAD_MB", "forty"],
      ["MAX_UPLOAD_MB", "0"],
      ["MAX_UPLOAD_MB", String(MAX_UPLOAD_CEILING_MB + 1)],
      ["MAX_PROJECT_GB", "-1"],
      ["MAX_USER_GB", "lots"],
      ["MEDIA_CONCURRENCY", "0"],
      ["MEDIA_CONCURRENCY", "1.5"],
      ["SAVE_CONTENT_RETENTION_DAYS", "0"],
      ["LOG_LEVEL", "verbose"],
    ] as const) {
      await expect(loadPolicy({ [name]: value })).rejects.toThrow(
        new RegExp(name)
      );
    }
  });
});

describe("MAX_REQUEST_BODY_BYTES", () => {
  it("leaves room for the whole upload form around a file at the ceiling", async () => {
    const fileBytes = 1024;
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(fileBytes)], { type: "audio/wav" }),
      `${"r".repeat(250)}.wav`
    );
    form.append("projectId", String(Number.MAX_SAFE_INTEGER));
    form.append("localFileCreatedAt", String(Date.now()));
    form.append("localFileUpdatedAt", String(Date.now()));
    form.append("localFilepath", `/${"folder/".repeat(512)}render.wav`);
    form.append("localFileMachineName", "m".repeat(255));
    form.append("fingerprint", "f".repeat(128));

    const body = await new Request("http://localhost/", {
      method: "POST",
      body: form,
    }).arrayBuffer();
    const envelope = body.byteLength - fileBytes;

    expect(MAX_UPLOAD_CEILING_MB * MIB + envelope).toBeLessThanOrEqual(
      MAX_REQUEST_BODY_BYTES
    );
  });
});

describe("refreshInstancePolicy", () => {
  afterEach(() => {
    restoreInstancePolicy();
  });

  it("replaces the snapshot for readers and notifies listeners until unsubscribed", () => {
    const seen: [number, number][] = [];
    const unsubscribe = onInstancePolicyChange((next, previous) =>
      seen.push([next.jobs.analysisWorkers, previous.jobs.analysisWorkers])
    );

    stubInstancePolicy({
      limits: { maxUploadMb: 3 },
      jobs: { analysisWorkers: 5 },
    });
    expect(uploadLimitBytes()).toBe(3 * MIB);

    unsubscribe();
    stubInstancePolicy({ jobs: { analysisWorkers: 6 } });

    expect(seen).toEqual([[5, DEFAULT_INSTANCE_POLICY.jobs.analysisWorkers]]);
  });

  it("refuses out-of-bounds, inverted-pair, or undecodable-audio policies without mutating the snapshot", () => {
    const before = instancePolicy();

    const invalidPatches = [
      { limits: { maxUploadMb: MAX_UPLOAD_CEILING_MB + 1 } },
      { rateLimits: { "auth-signin": { burst: 1, perMinute: 20 } } },
      { access: { passwordMin: 20, passwordMax: 12 } },
      { access: { passwordMin: 4 } },
      { access: { lockoutBaseMinutes: 90 } },
      { jobs: { analysisWorkers: 0 } },
      { integrations: { mcpAccessTokenHours: 0 } },
      { integrations: { mcpAccessTokenHours: 721 } },
      { integrations: { mcpRefreshTokenDays: 0 } },
      { integrations: { mcpRefreshTokenDays: 366 } },
    ] as const;

    for (const patch of invalidPatches) {
      expect(() => stubInstancePolicy(patch)).toThrow();
      expect(instancePolicy()).toBe(before);
    }

    expect(() =>
      refreshInstancePolicy({
        ...DEFAULT_INSTANCE_POLICY,
        limits: {
          ...DEFAULT_INSTANCE_POLICY.limits,
          audioTypes: [".exe" as ".wav"],
        },
      })
    ).toThrow();
  });

  it("names both settings of an out-of-order pair in settingsRefusedBy", () => {
    const source = (access: Partial<typeof DEFAULT_INSTANCE_POLICY.access>) =>
      policySource((definition) => {
        const field = definition.key.replace("instance-access.", "");
        return Object.hasOwn(access, field)
          ? access[field as keyof typeof access]
          : definition.default;
      });

    expect(settingsRefusedBy(source({}))).toEqual([]);
    expect(
      settingsRefusedBy(source({ passwordMin: 20, passwordMax: 12 })).map(
        ({ key }) => key
      )
    ).toEqual(["instance-access.passwordMin", "instance-access.passwordMax"]);
    expect(
      settingsRefusedBy(source({ lockoutBaseMinutes: 90 })).map(
        ({ key }) => key
      )
    ).toEqual([
      "instance-access.lockoutBaseMinutes",
      "instance-access.lockoutMaxMinutes",
    ]);
  });

  it("isolates throwing policy change listeners so downstream listeners still run", () => {
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    const seen: number[] = [];
    const unsubBad = onInstancePolicyChange(() => {
      throw new Error("listener exploded");
    });
    const unsubGood = onInstancePolicyChange((policy) => {
      seen.push(policy.jobs.analysisWorkers);
    });
    try {
      stubInstancePolicy({ jobs: { analysisWorkers: 7 } });
      expect(seen).toEqual([7]);
      expect(errSpy).toHaveBeenCalledTimes(1);
    } finally {
      unsubBad();
      unsubGood();
      restoreInstancePolicy();
      errSpy.mockRestore();
    }
  });
});
