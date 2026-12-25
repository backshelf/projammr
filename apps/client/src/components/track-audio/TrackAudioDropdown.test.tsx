import { ProjectProvider } from "@/hooks/use-project-role";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

const onUpload = mock();
const setPrimaryTrackAudio = mock(async () => ({ ok: true as const }));
const unpinPrimaryTrackAudio = mock(async () => ({ ok: true as const }));
mock.module("@/actions/track-audios", () => ({
  getCandidateAudios: mock(async () => []),
  linkTrackAudios: mock(async () => ({ analysisJobIds: [] })),
  unlinkTrackAudio: mock(async () => ({ ok: true as const })),
  setPrimaryTrackAudio,
  unpinPrimaryTrackAudio,
}));
mock.module("sonner", () => ({ toast: { success: mock(), error: mock() } }));
mock.module("@workspace/ui/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));

const { TrackAudioDropdown } = await import("./TrackAudioDropdown");

const makeAudio = (
  over: Partial<TrackAudioWithAsset> = {}
): TrackAudioWithAsset =>
  ({
    id: 1,
    trackId: 10,
    assetId: 100,
    version: 1,
    isPrimary: true,
    primaryPinned: false,
    lufs: -14.2,
    truePeakDb: -1.0,
    durationMs: 120_000,
    duplicateOfId: null,
    bouncedFrom: null,
    asset: {
      id: 100,
      name: "mix-v1.wav",
      createdAt: "2026-09-01T10:00:00.000Z",
      localFileCreatedAt: null,
    },
    ...over,
  }) as unknown as TrackAudioWithAsset;

const AUDIOS: TrackAudioWithAsset[] = [
  makeAudio({
    id: 2,
    version: 2,
    isPrimary: false,
    primaryPinned: false,
    asset: {
      id: 101,
      name: "mix-v2.wav",
      createdAt: "2026-09-02T10:00:00.000Z",
      localFileCreatedAt: null,
    } as TrackAudioWithAsset["asset"],
  }),
  makeAudio({
    id: 1,
    version: 1,
    isPrimary: true,
    primaryPinned: true,
  }),
];

function wrapRole(role: "viewer" | "editor") {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <ProjectProvider project={{ id: 1, name: "Demo", role }}>
        {children}
      </ProjectProvider>
    );
  };
}

afterEach(() => {
  cleanup();
  setPrimaryTrackAudio.mockClear();
  unpinPrimaryTrackAudio.mockClear();
});

describe("TrackAudioDropdown", () => {
  it("hides primary star promotion controls from viewers while showing Pinned state", async () => {
    render(
      <TrackAudioDropdown
        audios={AUDIOS}
        selectedAudioId={1}
        onSelect={() => {}}
      >
        <button type="button">Choose version</button>
      </TrackAudioDropdown>,
      { wrapper: wrapRole("viewer") }
    );

    fireEvent.click(screen.getByRole("button", { name: "Choose version" }));

    expect(await screen.findByText("mix-v1.wav")).toBeTruthy();
    expect(screen.getByText("Pinned")).toBeTruthy();
    expect(
      screen.queryByRole("menuitem", { name: /Make v2 the primary version/ })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Make v2 the primary version/ })
    ).toBeNull();
    expect(
      screen.queryByRole("menuitem", { name: "Unpin primary version" })
    ).toBeNull();
  });

  it("renders editor primary star controls as sibling menuitems without nested buttons and lets editors unpin", async () => {
    render(
      <TrackAudioDropdown
        audios={AUDIOS}
        selectedAudioId={1}
        onSelect={() => {}}
        onUpload={onUpload}
        onManage={() => {}}
      >
        <button type="button">Choose version</button>
      </TrackAudioDropdown>,
      { wrapper: wrapRole("editor") }
    );

    fireEvent.click(screen.getByRole("button", { name: "Choose version" }));

    const promoteItem = await screen.findByRole("menuitem", {
      name: "Make v2 the primary version",
    });
    expect(promoteItem).toBeTruthy();
    // No nested <button> inside any role="menuitem".
    for (const item of screen.getAllByRole("menuitem")) {
      expect(item.querySelector("button")).toBeNull();
    }
    expect(
      screen.getByRole("menuitem", { name: "Manage versions…" })
    ).toBeTruthy();
    const unpinItem = screen.getByRole("menuitem", {
      name: "Unpin primary version",
    });
    fireEvent.click(unpinItem);
    expect(unpinPrimaryTrackAudio).toHaveBeenCalledWith(1);
  });

  it("says which versions still have open comments", async () => {
    render(
      <TrackAudioDropdown
        audios={[
          makeAudio({ id: 2, version: 2, openComments: 3 }),
          makeAudio(),
        ]}
        selectedAudioId={1}
        onSelect={() => {}}
      >
        <button type="button">Choose version</button>
      </TrackAudioDropdown>,
      { wrapper: wrapRole("viewer") }
    );
    fireEvent.click(screen.getByRole("button", { name: "Choose version" }));
    expect((await screen.findByText("3 open")).title).toBe("3 open comments");
    expect(screen.getAllByText(/\d open$/)).toHaveLength(1);
  });

  it("offers an upload first, and shows a version's label and note", async () => {
    render(
      <TrackAudioDropdown
        audios={[makeAudio({ label: "Vocal up", note: "Less reverb" })]}
        selectedAudioId={1}
        onSelect={() => {}}
        onUpload={onUpload}
        onManage={() => {}}
      >
        <button type="button">Choose version</button>
      </TrackAudioDropdown>,
      { wrapper: wrapRole("editor") }
    );
    fireEvent.click(screen.getByRole("button", { name: "Choose version" }));

    expect(await screen.findByText("Vocal up: Less reverb")).toBeTruthy();
    const [first] = screen.getAllByRole("menuitem");
    expect(first?.textContent).toBe("Upload new version…");
    fireEvent.click(first!);
    expect(onUpload).toHaveBeenCalledTimes(1);
  });
});
