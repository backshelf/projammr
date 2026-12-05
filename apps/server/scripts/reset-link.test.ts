import { describe, expect, it } from "bun:test";
import { buildOpenApiDocument } from "./generate-api.js";
import { runResetLink, type ResetLinkDeps } from "./reset-link.js";

function makeDeps(overrides: Partial<ResetLinkDeps> = {}) {
  const calls: string[] = [];
  const infoLogs: { message: string; fields?: Record<string, unknown> }[] = [];
  const errorLogs: { message: string; fields?: Record<string, unknown> }[] = [];
  const stdout: string[] = [];

  const deps: ResetLinkDeps = {
    reloadSettings: async () => {
      calls.push("reloadSettings");
    },
    findUser: async () => {
      calls.push("findUser");
      return "user-123";
    },
    mintLink: async () => {
      calls.push("mintLink");
      return "https://example.test/reset-password?token=secret-token-value";
    },
    clearLockout: async () => {
      calls.push("clearLockout");
    },
    closeDb: async () => {
      calls.push("closeDb");
    },
    logInfo: (message, fields) => {
      infoLogs.push({ message, fields });
    },
    logError: (message, fields) => {
      errorLogs.push({ message, fields });
    },
    writeStdout: (line) => {
      stdout.push(line);
    },
    ...overrides,
  };

  return { deps, calls, infoLogs, errorLogs, stdout };
}

describe("reset-link CLI script", () => {
  it("reloads instance settings before minting, omits the secret URL from info logs, and closes the DB", async () => {
    const { deps, calls, infoLogs, errorLogs, stdout } = makeDeps();

    const exitCode = await runResetLink("admin@example.test", deps);

    expect(exitCode).toBe(0);
    expect(calls).toEqual([
      "reloadSettings",
      "findUser",
      "mintLink",
      "clearLockout",
      "closeDb",
    ]);
    expect(errorLogs).toEqual([]);
    expect(stdout).toEqual([
      "https://example.test/reset-password?token=secret-token-value",
    ]);
    expect(infoLogs).toEqual([
      { message: "minted reset link", fields: { email: "admin@example.test" } },
    ]);
    expect(JSON.stringify(infoLogs)).not.toContain("secret-token-value");
  });

  it("closes the DB and returns exit code 1 when no account matches the email", async () => {
    const { deps, calls, errorLogs, stdout } = makeDeps({
      findUser: async () => {
        calls.push("findUser");
        return null;
      },
    });

    const exitCode = await runResetLink("nobody@example.test", deps);

    expect(exitCode).toBe(1);
    expect(calls).toEqual(["reloadSettings", "findUser", "closeDb"]);
    expect(stdout).toEqual([]);
    expect(errorLogs).toEqual([
      {
        message: "no account holds that email",
        fields: { email: "nobody@example.test" },
      },
    ]);
  });

  it("returns exit code 1 without opening DB work when email argument is missing", async () => {
    const { deps, calls, errorLogs } = makeDeps();

    const exitCode = await runResetLink(undefined, deps);

    expect(exitCode).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLogs).toHaveLength(1);
  });
});

describe("generate-api buildOpenApiDocument", () => {
  it("builds the OpenAPI document even when NODE_ENV=production and restores NODE_ENV", async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const doc = await buildOpenApiDocument();
      expect(doc.openapi).toBeDefined();
      expect(doc.paths).toBeDefined();
      expect(process.env.NODE_ENV).toBe("production");
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });
});
