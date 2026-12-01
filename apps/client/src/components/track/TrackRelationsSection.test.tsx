import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { TrackRelationEdge } from "@workspace/api/api";
import { SectionFold } from "@workspace/ui/components/layout/empty-section";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

const refresh = mock();
mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("sonner", () => ({
  toast: { error: mock(), success: mock() },
}));

const { defineMutation } = await import("@/lib/mutation");
const removeTrackRelation = mock((trackId: number, relationId: number) =>
  defineMutation(async () => ({ trackId, relationId }), ["route"])
);
mock.module("@/entities/mutations", () => ({
  addTrackRelation: mock(),
  removeTrackRelation,
}));

const { ProjectProvider } = await import("@/hooks/use-project-role");
const { TrackRelationsSection } = await import("./TrackRelationsSection");

const RELATIONS: TrackRelationEdge[] = [
  {
    id: 77,
    direction: "from",
    relationType: { id: 1, name: "remix" },
    otherTrack: { id: 20, title: "Nightfall (Club Mix)" },
  } as unknown as TrackRelationEdge,
];

beforeEach(() => {
  removeTrackRelation.mockClear();
  refresh.mockClear();
});

afterEach(cleanup);

describe("TrackRelationsSection", () => {
  it("sizes the remove button to 44px on coarse pointers and confirms before removing", async () => {
    render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <SectionFold>
            <TrackRelationsSection trackId={10} relations={RELATIONS} />
          </SectionFold>
        </ProjectProvider>
      </MotionProvider>
    );

    const removeBtn = screen.getByRole("button", { name: "Remove relation" });
    expect(removeBtn.classList.contains("coarse:min-h-11")).toBe(true);
    expect(removeBtn.classList.contains("coarse:min-w-11")).toBe(true);

    fireEvent.click(removeBtn);
    expect(removeTrackRelation).not.toHaveBeenCalled();

    const cancelDialog = await screen.findByRole("alertdialog");
    expect(within(cancelDialog).getByText("Remove relation?")).toBeTruthy();
    fireEvent.click(
      within(cancelDialog).getByRole("button", { name: "Cancel" })
    );
    expect(removeTrackRelation).not.toHaveBeenCalled();

    fireEvent.click(removeBtn);
    const confirmDialog = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(
        within(confirmDialog).getByRole("button", { name: "Remove" })
      );
    });
    expect(removeTrackRelation).toHaveBeenCalledWith(10, 77);
  });
});
