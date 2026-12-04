import { beforeEach, describe, expect, it, mock } from "bun:test";

class NotFoundError extends Error {}

const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  notFound: () => {
    throw new NotFoundError("NOT_FOUND");
  },
}));

const loadTitle = mock(async () => "Night Drive");
const Page = mock(
  ({ route }: { route: { projectId: number } }) =>
    `page:project:${route.projectId}`
);

mock.module("@/modules/project", () => ({
  projectRoutes: {
    project: { loadTitle, Page },
  },
}));

const { default: ActualProjectPage, generateMetadata } = await import("./page");

const request = (projectId: string) => ({
  params: Promise.resolve({ projectId }),
  searchParams: Promise.resolve({}),
});

beforeEach(() => {
  loadTitle.mockClear();
  Page.mockClear();
});

describe("project root page", () => {
  it("skips metadata reads and returns notFound for non-canonical project ids", async () => {
    for (const badId of ["not-a-number", "0", "01", "-3", "1.5"]) {
      expect(await generateMetadata(request(badId))).toEqual({});
      await expect(ActualProjectPage(request(badId))).rejects.toBeInstanceOf(
        NotFoundError
      );
    }
    expect(loadTitle).not.toHaveBeenCalled();
    expect(Page).not.toHaveBeenCalled();
  });

  it("loads metadata and renders the page for a canonical positive id", async () => {
    expect(await generateMetadata(request("42"))).toEqual({
      title: "Night Drive",
    });
    expect(loadTitle).toHaveBeenCalledWith({ kind: "project", projectId: 42 });

    expect(await ActualProjectPage(request("42"))).toBe("page:project:42");
    expect(Page).toHaveBeenCalledTimes(1);
  });
});
