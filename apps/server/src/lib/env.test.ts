import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { stubEnv, unstubAllEnvs } from "@workspace/test/env";

// Each case reloads `env.ts` against a stubbed environment; letting the real
// `.env` load would put the developer's own values back on every reload.
mock.module("dotenv/config", () => ({}));

function resetBaseEnv() {
  unstubAllEnvs();
  stubEnv("TRUSTED_ORIGINS", undefined);
  stubEnv("CLIENT_URL", undefined);
  stubEnv("BETTER_AUTH_SECRET", "test-secret");
  stubEnv("BETTER_AUTH_URL", undefined);
  stubEnv("MCP_DISABLED", undefined);
  stubEnv("TRUSTED_PROXY_HOPS", undefined);
  stubEnv("TLS_MODE", undefined);
  stubEnv("NOTES_MASTER_KEY", Buffer.alloc(32, "t").toString("base64"));
  stubEnv("NOTES_MASTER_KEY_PREVIOUS", undefined);
  stubEnv("NOTES_KEY_VERSION", undefined);
  stubEnv("SMTP_URL", undefined);
  stubEnv("MAIL_FROM", undefined);
  stubEnv("STORAGE_BACKEND", undefined);
  stubEnv("S3_BUCKET", undefined);
  stubEnv("S3_ACCESS_KEY_ID", undefined);
  stubEnv("S3_SECRET_ACCESS_KEY", undefined);
  stubEnv("S3_ENDPOINT", undefined);
  stubEnv("S3_REGION", undefined);
  stubEnv("S3_PREFIX", undefined);
}

async function loadEnv(vars: Record<string, string | undefined>) {
  resetBaseEnv();
  delete require.cache[require.resolve("./env.js")];
  for (const [key, value] of Object.entries(vars)) {
    stubEnv(key, value);
  }
  return import("./env.js");
}

describe("env", () => {
  beforeEach(() => {
    resetBaseEnv();
  });

  afterEach(() => {
    unstubAllEnvs();
  });

  it("splits TRUSTED_ORIGINS and falls back to CLIENT_URL then localhost:3000", async () => {
    expect(
      (
        await loadEnv({
          TRUSTED_ORIGINS: "https://a.test, https://b.test ,",
        })
      ).trustedOrigins
    ).toEqual(["https://a.test", "https://b.test"]);

    expect(
      (await loadEnv({ CLIENT_URL: "https://client.test" })).trustedOrigins
    ).toEqual(["https://client.test"]);

    expect((await loadEnv({})).trustedOrigins).toEqual([
      "http://localhost:3000",
    ]);
  });

  it("requires BETTER_AUTH_SECRET and validates NOTES_MASTER_KEY / PREVIOUS length and version", async () => {
    await expect(loadEnv({ BETTER_AUTH_SECRET: undefined })).rejects.toThrow(
      /BETTER_AUTH_SECRET/
    );
    await expect(loadEnv({ NOTES_MASTER_KEY: undefined })).rejects.toThrow(
      /NOTES_MASTER_KEY/
    );
    await expect(
      loadEnv({
        NOTES_MASTER_KEY: Buffer.alloc(31, "t").toString("base64"),
      })
    ).rejects.toThrow(/NOTES_MASTER_KEY/);
    await expect(
      loadEnv({
        NOTES_MASTER_KEY_PREVIOUS: Buffer.alloc(10, "p").toString("base64"),
      })
    ).rejects.toThrow(/NOTES_MASTER_KEY_PREVIOUS/);

    for (const badVersion of ["0", "-1", "1.5", "two", "32768"]) {
      await expect(loadEnv({ NOTES_KEY_VERSION: badVersion })).rejects.toThrow(
        /NOTES_KEY_VERSION/
      );
    }

    const previous = Buffer.alloc(32, "p");
    const { notesMasterKeys } = await loadEnv({
      NOTES_MASTER_KEY_PREVIOUS: previous.toString("base64"),
      NOTES_KEY_VERSION: "3",
    });
    expect(notesMasterKeys.previous).toEqual(previous);
    expect(notesMasterKeys.version).toBe(3);
  });

  it("enables MCP only on HTTPS or loopback origins and disables it on LAN URLs or MCP_DISABLED", async () => {
    for (const url of [
      "https://music.test",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "http://[::1]:3000",
    ]) {
      const { mcpEnabled } = await loadEnv({ BETTER_AUTH_URL: url });
      expect(mcpEnabled, url).toBe(true);
    }

    for (const url of ["http://192.168.1.20:8080", "http://music.local:3000"]) {
      const { mcpEnabled } = await loadEnv({ BETTER_AUTH_URL: url });
      expect(mcpEnabled, url).toBe(false);
    }

    const disabled = await loadEnv({
      BETTER_AUTH_URL: "https://music.test",
      MCP_DISABLED: "1",
    });
    expect(disabled.mcpEnabled).toBe(false);
    expect(disabled.mcpResource).toBe("https://music.test/api/mcp");
  });

  it("validates TRUSTED_PROXY_HOPS and enables publicTlsMode only for TLS_MODE=acme", async () => {
    expect((await loadEnv({})).trustedProxyHops).toBe(0);
    expect((await loadEnv({ TRUSTED_PROXY_HOPS: "2" })).trustedProxyHops).toBe(
      2
    );
    await expect(loadEnv({ TRUSTED_PROXY_HOPS: "-1" })).rejects.toThrow(
      /TRUSTED_PROXY_HOPS/
    );
    await expect(loadEnv({ TRUSTED_PROXY_HOPS: "1.5" })).rejects.toThrow(
      /TRUSTED_PROXY_HOPS/
    );

    expect((await loadEnv({ TLS_MODE: undefined })).publicTlsMode).toBe(false);
    expect((await loadEnv({ TLS_MODE: "internal" })).publicTlsMode).toBe(false);
    expect((await loadEnv({ TLS_MODE: "acme" })).publicTlsMode).toBe(true);
  });

  it("requires valid MAIL_FROM when SMTP_URL is set and extracts bare or display-name addresses", async () => {
    expect((await loadEnv({})).emailEnabled).toBe(false);

    await expect(
      loadEnv({
        SMTP_URL: "smtps://user:pass@smtp.test:465",
        MAIL_FROM: undefined,
      })
    ).rejects.toThrow(/MAIL_FROM/);
    await expect(
      loadEnv({
        SMTP_URL: "smtps://user:pass@smtp.test:465",
        MAIL_FROM: "not an address",
      })
    ).rejects.toThrow(/MAIL_FROM/);

    const bare = await loadEnv({
      SMTP_URL: "smtps://user:pass@smtp.test:465",
      MAIL_FROM: "noreply@test",
    });
    expect(bare.emailEnabled).toBe(true);
    expect(bare.mailFromAddress).toBe("noreply@test");

    const named = await loadEnv({
      SMTP_URL: "smtps://user:pass@smtp.test:465",
      MAIL_FROM: "Projammr <noreply@test>",
    });
    expect(named.mailFromAddress).toBe("noreply@test");
    expect(named.parseMailFromAddress("")).toBeNull();
  });

  it("validates STORAGE_BACKEND and S3 credentials/endpoint and normalizes S3_PREFIX", async () => {
    expect((await loadEnv({})).storageConfig).toEqual({ kind: "local" });
    await expect(loadEnv({ STORAGE_BACKEND: "gcs" })).rejects.toThrow(
      /STORAGE_BACKEND/
    );
    await expect(loadEnv({ STORAGE_BACKEND: "s3" })).rejects.toThrow(
      /S3_BUCKET.*S3_ACCESS_KEY_ID.*S3_SECRET_ACCESS_KEY/
    );
    await expect(
      loadEnv({
        STORAGE_BACKEND: "s3",
        S3_BUCKET: "projammr",
        S3_ACCESS_KEY_ID: "ak",
        S3_SECRET_ACCESS_KEY: "sk",
        S3_ENDPOINT: "not-a-url",
      })
    ).rejects.toThrow(/S3_ENDPOINT/);

    const { storageConfig } = await loadEnv({
      STORAGE_BACKEND: "s3",
      S3_BUCKET: "projammr-media",
      S3_ACCESS_KEY_ID: "ak_123",
      S3_SECRET_ACCESS_KEY: "sk_456",
      S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com",
      S3_PREFIX: "/prod/blobs/",
    });
    expect(storageConfig).toEqual({
      kind: "s3",
      s3: {
        bucket: "projammr-media",
        accessKeyId: "ak_123",
        secretAccessKey: "sk_456",
        endpoint: "https://acct.r2.cloudflarestorage.com",
        region: "auto",
        prefix: "prod/blobs/",
      },
    });
  });
});
