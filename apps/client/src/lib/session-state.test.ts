import { describe, expect, it } from "bun:test";
import { isSignedOut, resolveSessionState, sessionUser } from "./session-state";

type SessionData = Parameters<typeof resolveSessionState>[0];

const sessionFor = (isAnonymous: boolean) =>
  ({
    user: { id: "user_1", name: "Reader", isAnonymous },
    session: { id: "session_1", token: "token_1" },
  }) as unknown as NonNullable<SessionData>;

describe("resolveSessionState", () => {
  it("prefers the verified cookie over API errors and distinguishes member vs guest", () => {
    const member = resolveSessionState(sessionFor(false), {
      data: null,
      error: { status: 429 },
    });
    expect(member.kind).toBe("member");
    expect(sessionUser(member)?.id).toBe("user_1");
    expect(isSignedOut(member)).toBe(false);

    const guest = resolveSessionState(sessionFor(true), null);
    expect(guest.kind).toBe("guest");
    expect(isSignedOut(guest)).toBe(true);
  });

  it("falls back to the API when no cookie exists and treats 401 as signed out", () => {
    expect(
      resolveSessionState(null, { data: sessionFor(false), error: null }).kind
    ).toBe("member");

    const signedOut = resolveSessionState(null, {
      data: null,
      error: { status: 401 },
    });
    expect(signedOut.kind).toBe("signed-out");
    expect(isSignedOut(signedOut)).toBe(true);
  });

  // Guards against rate-limit or transport errors presenting as signed-out and
  // causing redirect loops that keep the limiter saturated.
  it("treats 429 and unanswered reads as unavailable rather than signed out", () => {
    const limited = resolveSessionState(null, {
      data: null,
      error: { status: 429 },
    });
    expect(limited).toEqual({ kind: "unavailable", status: 429 });
    expect(isSignedOut(limited)).toBe(false);

    expect(resolveSessionState(null, null)).toEqual({ kind: "unavailable" });
  });
});
