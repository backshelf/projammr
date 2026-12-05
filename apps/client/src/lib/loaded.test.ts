import { describe, expect, it, mock } from "bun:test";

class NotFoundError extends Error {}
class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`redirect:${url}`);
  }
}

mock.module("next/navigation", () => ({
  notFound: () => {
    throw new NotFoundError("NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
}));

const { loaded, loadedInProject } = await import("./loaded");

describe("loaded", () => {
  it("returns the payload of a successful read", () => {
    expect(loaded({ id: 1 })).toEqual({ id: 1 });
  });

  it("calls notFound for 404 and for 403", () => {
    expect(() => loaded({ error: "Not found", status: 404 })).toThrow(
      NotFoundError
    );
    expect(() => loaded({ error: "Forbidden", status: 403 })).toThrow(
      NotFoundError
    );
  });

  it("redirects 401 responses to /auth/recover to clear stale session cookies", () => {
    expect(() => loaded({ error: "Unauthorized", status: 401 })).toThrow(
      "redirect:/auth/recover"
    );
  });

  it("throws the error's message for a 500 and for an error with no status", () => {
    expect(() => loaded({ error: "Server error", status: 500 })).toThrow(
      "Server error"
    );
    expect(() => loaded({ error: "Dropped connection" })).toThrow(
      "Dropped connection"
    );
  });
});

describe("loadedInProject", () => {
  it("returns an entity belonging to the URL's project", () => {
    const row = { id: 10, projectId: 4 };
    expect(loadedInProject(row, 4)).toEqual(row);
  });

  it("calls notFound when the entity belongs to a different project", () => {
    expect(() => loadedInProject({ id: 10, projectId: 5 }, 4)).toThrow(
      NotFoundError
    );
  });

  it("checks collection containment for tracks", () => {
    const track = { id: 10, projectId: 4, collections: [{ id: 2 }, { id: 8 }] };
    expect(loadedInProject(track, 4, { collectionId: 8 })).toEqual(track);
    expect(() => loadedInProject(track, 4, { collectionId: 9 })).toThrow(
      NotFoundError
    );
    expect(() =>
      loadedInProject({ id: 10, projectId: 4, collections: [] }, 4, {
        collectionId: 2,
      })
    ).toThrow(NotFoundError);
  });

  it("checks track and collection parents for sessions", () => {
    const session = {
      id: 20,
      projectId: 4,
      trackId: 10,
      track: { collections: [{ id: 2 }] },
    };
    expect(
      loadedInProject(session, 4, { trackId: 10, collectionId: 2 })
    ).toEqual(session);
    expect(() => loadedInProject(session, 4, { trackId: 11 })).toThrow(
      NotFoundError
    );
    expect(() =>
      loadedInProject(session, 4, { trackId: 10, collectionId: 9 })
    ).toThrow(NotFoundError);

    const unassigned = { id: 21, projectId: 4, trackId: null, track: null };
    expect(loadedInProject(unassigned, 4)).toEqual(unassigned);
    expect(() => loadedInProject(unassigned, 4, { trackId: 10 })).toThrow(
      NotFoundError
    );
    expect(() => loadedInProject(unassigned, 4, { collectionId: 2 })).toThrow(
      NotFoundError
    );
  });

  it("propagates loaded() error handling for ActionErrors", () => {
    expect(() =>
      loadedInProject({ error: "Not found", status: 404 }, 4)
    ).toThrow(NotFoundError);
    expect(() =>
      loadedInProject({ error: "Server error", status: 500 }, 4)
    ).toThrow("Server error");
  });
});
