import { describe, expect, it } from "bun:test";
import { describeDevice, revokeDeviceSession } from "./devices";

describe("describeDevice", () => {
  it("prefers a device name over User-Agent, parses browser/OS, and falls back when neither exists", () => {
    const chromeOnMac =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
      "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

    expect(
      describeDevice({
        id: "s1",
        token: "t1",
        updatedAt: new Date(),
        userAgent: "Mozilla/5.0",
        deviceName: "Mara's Studio Mac",
      })
    ).toBe("Mara's Studio Mac");
    expect(
      describeDevice({
        id: "s2",
        token: "t2",
        updatedAt: new Date(),
        userAgent: chromeOnMac,
        deviceName: null,
      })
    ).toBe("Chrome on macOS");
    expect(
      describeDevice({ id: "s3", token: "t3", updatedAt: new Date() })
    ).toBe("Unknown device");
  });
});

describe("revokeDeviceSession", () => {
  it("revokes the session by its token and reports success", async () => {
    const calls: unknown[] = [];
    const client = {
      revokeSession: async (body: { token: string }) => {
        calls.push(body);
        return { data: { status: true }, error: null };
      },
    };

    const result = await revokeDeviceSession("the-token", client);

    expect(result).toEqual({ ok: true });
    expect(calls).toEqual([{ token: "the-token" }]);
  });

  it("reports the server's message when the revoke fails", async () => {
    const client = {
      revokeSession: async () => ({
        data: null,
        error: { message: "Session not found" },
      }),
    };

    const result = await revokeDeviceSession("gone", client);

    expect(result).toEqual({ ok: false, message: "Session not found" });
  });
});
