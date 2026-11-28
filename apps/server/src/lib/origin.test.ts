import { describe, expect, it } from "bun:test";
import { sameOrigin } from "./origin.js";

function req(headers: Record<string, string>) {
  return new Request("http://localhost:8080/api/auth/sign-in/email", {
    headers,
  });
}

describe("sameOrigin", () => {
  it("matches when origin host and port match the request host regardless of scheme", () => {
    expect(
      sameOrigin(
        req({ origin: "http://localhost:8080", host: "localhost:8080" })
      )
    ).toBe("http://localhost:8080");
    expect(
      sameOrigin(req({ origin: "https://api.test", host: "api.test" }))
    ).toBe("https://api.test");
  });

  it("rejects foreign hosts, mismatched ports, and missing or unparseable headers", () => {
    expect(
      sameOrigin(req({ origin: "https://evil.test", host: "localhost:8080" }))
    ).toBeNull();
    expect(
      sameOrigin(req({ origin: "http://localhost:8080", host: "localhost" }))
    ).toBeNull();
    expect(sameOrigin(req({ host: "localhost:8080" }))).toBeNull();
    expect(sameOrigin(req({ origin: "not a url" }))).toBeNull();
    expect(sameOrigin(undefined)).toBeNull();
  });
});
