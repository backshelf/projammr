import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ActionError, NoteSummary } from "@workspace/api/api";

class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`NEXT_REDIRECT ${url}`);
  }
}

const refresh = mock(() => {});
const replace = mock(() => {});
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
  usePathname: () => "/notes",
  useRouter: () => ({ refresh, replace, push: mock(() => {}) }),
}));

mock.module("server-only", () => ({}));
const headers = await import("next/headers");
mock.module("next/headers", () => ({
  ...headers,
  cookies: async () => ({ get: () => undefined }),
}));
mock.module("@/components/dock/TopStrip", () => ({
  TopStrip: () => <div data-testid="top-strip" />,
  TopStripFallback: () => <div data-testid="top-strip-fallback" />,
}));
mock.module("@/components/editing/LyricsProvider", () => ({
  LyricsProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
mock.module("@/components/commands/provider", () => ({
  useCommandScope: () => {},
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({
    href,
    children,
  }: {
    href: string;
    children: React.ReactNode;
  }) => <a href={href}>{children}</a>,
}));
mock.module("@workspace/ui/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));

const sessionState = await import("@/lib/session-state");
mock.module("@/lib/session", () => ({
  ...sessionState,
  getCachedSession: async () => ({
    kind: "member",
    user: { id: "u1", name: "Ada", isAnonymous: false },
    session: { id: "s1" },
  }),
}));

let notesResult: NoteSummary[] | ActionError = [];
const serverData = await import("@/lib/server-data");
mock.module("@/lib/server-data", () => ({
  ...serverData,
  cachedMyNotes: async () => notesResult,
}));

const NotesLayout = (await import("@/app/(app)/notes/layout")).default;
const NotesPage = (await import("@/app/(app)/notes/page")).default;

beforeEach(() => {
  notesResult = [];
  refresh.mockClear();
  replace.mockClear();
});

afterEach(cleanup);

describe("Notebook read error handling", () => {
  it("renders ReadErrorState in NoteList and DesktopNoteIndex on ActionError instead of empty states", async () => {
    notesResult = { error: "Database unavailable", status: 503 };

    const indexElement = await NotesPage();
    render(await NotesLayout({ children: indexElement }));

    const alerts = screen.getAllByRole("alert");
    expect(alerts.length).toBe(2);
    expect(screen.queryByText("No notes yet")).toBeNull();
    expect(screen.queryByText("Start a note")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBe(2);
    expect(replace).not.toHaveBeenCalled();
  });

  it("redirects to /auth/recover when cachedMyNotes returns 401", async () => {
    notesResult = { error: "You are not signed in", status: 401 };

    let layoutRedirect: string | null = null;
    try {
      await NotesLayout({ children: null });
    } catch (error) {
      if (error instanceof RedirectError) layoutRedirect = error.url;
      else throw error;
    }

    let pageRedirect: string | null = null;
    try {
      await NotesPage();
    } catch (error) {
      if (error instanceof RedirectError) pageRedirect = error.url;
      else throw error;
    }

    expect(layoutRedirect).toBe("/auth/recover");
    expect(pageRedirect).toBe("/auth/recover");
  });

  it("preserves 'No notes yet' and 'Start a note' when cachedMyNotes returns []", async () => {
    notesResult = [];

    const indexElement = await NotesPage();
    render(await NotesLayout({ children: indexElement }));

    expect(screen.getByText("No notes yet")).toBeTruthy();
    expect(screen.getByText("Start a note")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
