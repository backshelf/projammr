import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));
const posts: { path: string; body: unknown }[] = [];
let relationFails = false;
mock.module("@/lib/browser-api", () => ({
  browserApi: {
    POST: async (path: string, init: { body: unknown }) => {
      posts.push({ path, body: init.body });
      if (path.endsWith("/relations") && relationFails) {
        return {
          error: { error: "Nope" },
          response: new Response(null, { status: 500 }),
        };
      }
      return {
        data: { id: 99, title: "Night Bus (copy)" },
        response: new Response(null, { status: 201 }),
      };
    },
  },
}));
mock.module("@/actions/relation-types", () => ({
  getRelationTypes: async () => [{ id: 5, name: "remix", rank: 0 }],
}));
const push = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ push, refresh: mock() }),
  useParams: () => ({}),
  usePathname: () => "/",
}));
const toastSuccess = mock();
const toastError = mock();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

const { DuplicateEntityAction } = await import("./DuplicateEntityAction");

afterEach(() => {
  cleanup();
  posts.length = 0;
  relationFails = false;
  for (const fn of [push, toastSuccess, toastError]) fn.mockClear();
});

async function open(kind: "track" | "collection") {
  render(
    <DuplicateEntityAction
      kind={kind}
      projectId={7}
      id={42}
      title="Night Bus"
    />
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: `Duplicate ${kind}` }));
  });
}

async function submit() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
  });
}

describe("DuplicateEntityAction", () => {
  it("leaves the copy's name to the server until it is changed, then opens the copy", async () => {
    await open("collection");
    expect(screen.queryByLabelText("The copy is")).toBeNull();
    await submit();

    expect(posts).toEqual([
      { path: "/api/collections/{id}/duplicate", body: {} },
    ]);
    expect(toastSuccess).toHaveBeenCalledWith("Created Night Bus (copy)");
    expect(push).toHaveBeenCalledWith("/project/7/collection/99");
  });

  it("names a track's copy and relates it to the original", async () => {
    await open("track");
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "Night Bus (club mix)" },
    });
    fireEvent.change(screen.getByLabelText("The copy is"), {
      target: { value: "5" },
    });
    await submit();

    expect(posts).toEqual([
      {
        path: "/api/tracks/{id}/duplicate",
        body: { title: "Night Bus (club mix)" },
      },
      {
        path: "/api/tracks/{id}/relations",
        body: { toTrackId: 42, relationTypeId: 5 },
      },
    ]);
    expect(push).toHaveBeenCalledWith("/project/7/track/99");
  });

  it("still opens a copy it could not link, and says so", async () => {
    relationFails = true;
    await open("track");
    fireEvent.change(screen.getByLabelText("The copy is"), {
      target: { value: "5" },
    });
    await submit();

    expect(toastError).toHaveBeenCalledWith(
      "Created Night Bus (copy), but could not link it: Nope"
    );
    expect(push).toHaveBeenCalledWith("/project/7/track/99");
  });
});
