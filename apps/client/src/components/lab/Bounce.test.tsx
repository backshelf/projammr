import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { BounceState } from "@/components/music-player/player-store";

const closeNowPlayingMock = mock();
const bounceMock = mock();
const uploadBounceMock = mock();
const setLabBypassMock = mock();

let mockBounceState: BounceState | null = {
  phase: "done",
  assetId: 99,
  name: "mix-bounce.flac",
  version: null,
};
let mockBypass = false;

mock.module("@/components/music-player/now-playing-context", () => ({
  useCloseNowPlaying: () => closeNowPlayingMock,
}));

mock.module("@/components/music-player/player-hooks", () => ({
  useBounce: () => mockBounceState,
  useLabBypass: () => mockBypass,
  usePlayerActions: () => ({
    bounce: bounceMock,
    uploadBounce: uploadBounceMock,
    setLabBypass: setLabBypassMock,
  }),
}));

mock.module("@/components/track-audio/measures", () => ({
  useTrackAudioMeasure: () => null,
}));

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({
    children,
    href,
    onClick,
  }: {
    children: React.ReactNode;
    href: string;
    onClick?: () => void;
  }) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        onClick?.();
      }}
    >
      {children}
    </a>
  ),
}));

const { Bounce } = await import("./Bounce");

const track = {
  ownerType: "track" as const,
  ownerId: 10,
  projectId: 5,
  title: "Midnight",
  asset: { id: 1, name: "mix.wav", assetPath: "./mix.wav" },
  trackAudio: { id: 2, version: 1, isPrimary: true },
};

afterEach(() => {
  cleanup();
  closeNowPlayingMock.mockClear();
  bounceMock.mockClear();
  uploadBounceMock.mockClear();
  setLabBypassMock.mockClear();
  mockBounceState = {
    phase: "done",
    assetId: 99,
    name: "mix-bounce.flac",
    version: null,
  };
  mockBypass = false;
});

describe("Bounce uploaded link", () => {
  it("closes NowPlaying when clicking the uploaded bounce link even on the same track pathname", () => {
    render(<Bounce current={track} />);

    fireEvent.click(screen.getByRole("link", { name: "mix-bounce.flac" }));
    expect(closeNowPlayingMock).toHaveBeenCalledTimes(1);
  });
});

const DOWNLOAD = "Download with Lab effects (FLAC)";

describe("adding a downloaded bounce to its track", () => {
  it("asks whether it is a version or an attachment", async () => {
    mockBounceState = {
      phase: "downloaded",
      name: "mix-bounce.flac",
      canUpload: true,
    };
    render(<Bounce current={track} />);
    for (const [choice, as] of [
      ["As new version", "version"],
      ["As attachment", "attachment"],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: "Add to track" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: choice }));
      expect(uploadBounceMock).toHaveBeenLastCalledWith(as);
    }
  });
});

describe("Bounce bypass guard", () => {
  it("shows amber warning, disables the download, and offers to turn the Lab on when it is off", () => {
    mockBounceState = null;
    mockBypass = true;

    render(<Bounce current={track} />);

    const status = screen.getByRole("status");
    expect(status.textContent).toBe(
      "The Lab is off. Turn it on to download with its effects."
    );
    expect(status.className).toContain("text-warn");

    const bounceButton = screen.getByRole("button", { name: DOWNLOAD });
    expect(bounceButton.hasAttribute("disabled")).toBe(true);

    const turnOnButton = screen.getByRole("button", {
      name: "Turn on the Lab",
    });
    expect(turnOnButton.hasAttribute("disabled")).toBe(false);
    expect(turnOnButton.className).toContain("coarse:min-h-11");

    fireEvent.click(turnOnButton);
    expect(setLabBypassMock).toHaveBeenCalledWith(false);
  });

  it("says what the download is, and enables it, while the Lab is on", () => {
    mockBounceState = null;
    mockBypass = false;

    render(<Bounce current={track} />);

    const status = screen.getByRole("status");
    expect(status.textContent).toBe("What you hear now, as a file");
    expect(status.className).not.toContain("text-warn");
    expect(
      screen.queryByRole("button", { name: "Turn on the Lab" })
    ).toBeNull();

    const bounceButton = screen.getByRole("button", { name: DOWNLOAD });
    expect(bounceButton.hasAttribute("disabled")).toBe(false);

    fireEvent.click(bounceButton);
    expect(bounceMock).toHaveBeenCalledTimes(1);
  });
});
