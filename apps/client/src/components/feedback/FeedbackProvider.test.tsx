import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { FeedbackSummary } from "@workspace/api/api";

let projectId: number | null = 1;
mock.module("@/components/layout/CurrentProjectProvider", () => ({
  useCurrentProjectId: () => projectId,
}));

let summaries: Record<number, FeedbackSummary>;
const GET = mock(
  async (_path: string, init: { params: { path: { id: string } } }) => ({
    data: summaries[Number(init.params.path.id)],
  })
);
const POST = mock(async () => ({ response: { ok: true } }));
mock.module("@/lib/browser-api", () => ({ browserApi: { GET, POST } }));
mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: mock(),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));

const { FeedbackProvider, useFeedback } = await import("./FeedbackProvider");
const { UnreadMark } = await import("./UnreadCount");
const { markCommentsRead } = await import("@/components/comments/reads");

const summary = (over: Partial<FeedbackSummary> = {}): FeedbackSummary => ({
  open: 2,
  unread: 3,
  mentions: 0,
  newestUnreadId: 40,
  unreadOn: [{ type: "track", id: 7, unread: 3 }],
  ...over,
});

function Probe() {
  const feedback = useFeedback();
  return (
    <>
      <span data-testid="unread">{feedback.summary?.unread ?? "none"}</span>
      <UnreadMark kind="track" id={7} />
      <UnreadMark kind="track" id={8} />
      <button type="button" onClick={() => void feedback.markAllRead()}>
        Read all
      </button>
    </>
  );
}

const shell = (renderId: string) => (
  <FeedbackProvider renderId={renderId}>
    <Probe />
  </FeedbackProvider>
);
const unread = () => screen.getByTestId("unread").textContent;

beforeEach(() => {
  projectId = 1;
  summaries = {
    1: summary(),
    2: summary({ unread: 0, newestUnreadId: null, unreadOn: [] }),
  };
  GET.mockClear();
  POST.mockClear();
});
afterEach(cleanup);

describe("FeedbackProvider", () => {
  it("counts the unread per thing, and shows nothing for another project's", async () => {
    const { rerender } = render(shell("a"));
    await waitFor(() => expect(unread()).toBe("3"));
    expect(screen.getAllByText("3 unread comments")).toHaveLength(1);

    projectId = 2;
    rerender(shell("a"));
    expect(unread()).toBe("none");
    await waitFor(() => expect(unread()).toBe("0"));
    expect(screen.queryByText(/unread comment/)).toBeNull();
  });

  it("reads the counts again after a refresh of the shell and once comments were seen", async () => {
    const { rerender } = render(shell("a"));
    await waitFor(() => expect(unread()).toBe("3"));

    summaries[1] = summary({ unread: 4 });
    rerender(shell("b"));
    await waitFor(() => expect(unread()).toBe("4"));

    summaries[1] = summary({ unread: 2 });
    markCommentsRead(1, [38]);
    markCommentsRead(1, [39, 38]);
    await waitFor(() => expect(unread()).toBe("2"));
    expect(POST).toHaveBeenCalledTimes(1);
    expect(POST).toHaveBeenCalledWith(
      "/api/projects/{id}/feedback/read",
      expect.objectContaining({ body: { ids: [38, 39] } })
    );
  });

  it("marks all read up to the newest it counted, not what came since", async () => {
    render(shell("a"));
    await waitFor(() => expect(unread()).toBe("3"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Read all" }));
    });
    expect(POST).toHaveBeenCalledWith(
      "/api/projects/{id}/feedback/read",
      expect.objectContaining({ body: { through: 40 } })
    );
  });
});
