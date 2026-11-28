import { describe, expect, it } from "bun:test";
import { createServerApiClient } from "./authed-client";

async function sentRequest(
  cookie: string | null,
  origin: string | null,
  forwardedFor?: string | null
): Promise<Request> {
  const client = createServerApiClient(
    async () => cookie,
    async () => origin,
    forwardedFor === undefined ? undefined : async () => forwardedFor
  );
  let sent: Request | undefined;
  client.use({
    onRequest({ request }) {
      sent = request;
      return new Response(null, { status: 204 });
    },
  });
  await client.PATCH("/api/track-audios/{id}/primary", {
    params: { path: { id: "1" } },
  });
  return sent!;
}

describe("createServerApiClient", () => {
  it("forwards cookie, origin, and x-forwarded-for unchanged", async () => {
    const request = await sentRequest(
      "session=1",
      "https://app.example",
      "9.9.9.9, 203.0.113.5"
    );
    expect(request.headers.get("cookie")).toBe("session=1");
    expect(request.headers.get("origin")).toBe("https://app.example");
    expect(request.headers.get("x-forwarded-for")).toBe("9.9.9.9, 203.0.113.5");
  });

  it("omits origin and x-forwarded-for when absent or null", async () => {
    const withoutGetter = await sentRequest("session=1", null);
    expect(withoutGetter.headers.get("origin")).toBeNull();
    expect(withoutGetter.headers.get("x-forwarded-for")).toBeNull();

    const nullForwarded = await sentRequest("session=1", null, null);
    expect(nullForwarded.headers.get("x-forwarded-for")).toBeNull();
  });
});
