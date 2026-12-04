import { describe, expect, it } from "bun:test";
import { SECURITY_HEADERS, securityHeaders } from "./index.js";

const CSP = "Content-Security-Policy-Report-Only";

const POLICY_WITHOUT_HASHES =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "media-src 'self'; worker-src 'self' blob:; connect-src 'self'; " +
  "frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

describe("securityHeaders", () => {
  it("exposes the baseline security headers floor with no inline script hashes", () => {
    expect(SECURITY_HEADERS).toEqual({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      [CSP]: POLICY_WITHOUT_HASHES,
    });
    expect(securityHeaders()).toEqual(SECURITY_HEADERS);
    expect(securityHeaders({ scriptHashes: [] })).toEqual(SECURITY_HEADERS);
  });

  it("appends sha256 script hashes to script-src without altering other headers", () => {
    const headers = securityHeaders({ scriptHashes: ["abc+/=", "xyz="] });
    expect(headers[CSP]).toBe(
      POLICY_WITHOUT_HASHES.replace(
        "script-src 'self' 'wasm-unsafe-eval'",
        "script-src 'self' 'wasm-unsafe-eval' 'sha256-abc+/=' 'sha256-xyz='"
      )
    );
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Content-Security-Policy"]).toBe("frame-ancestors 'none'");
    expect(Object.keys(headers)).toEqual(Object.keys(SECURITY_HEADERS));
  });
});
