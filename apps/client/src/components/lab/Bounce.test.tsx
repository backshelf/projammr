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

describe("Bounce bypass guard", () => {
  it("shows amber warning, disables Bounce, and offers Turn off Bypass when bypassed and idle", () => {
    mockBounceState = null;
    mockBypass = true;

    render(<Bounce current={track} />);

    const status = screen.getByRole("status");
    expect(status.textContent).toBe(
      "Bypass is on. Turn off Bypass to print Lab settings."
    );
    expect(status.className).toContain("text-warn");

    const bounceButton = screen.getByRole("button", { name: "Bounce" });
    expect(bounceButton.hasAttribute("disabled")).toBe(true);

    const turnOffButton = screen.getByRole("button", {
      name: "Turn off Bypass",
    });
    expect(turnOffButton.hasAttribute("disabled")).toBe(false);
    expect(turnOffButton.className).toContain("coarse:min-h-11");

    fireEvent.click(turnOffButton);
    expect(setLabBypassMock).toHaveBeenCalledWith(false);
  });

  it("shows idle caption and enables Bounce when bypass is off", () => {
    mockBounceState = null;
    mockBypass = false;

    render(<Bounce current={track} />);

    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Print what you hear");
    expect(status.className).not.toContain("text-warn");
    expect(
      screen.queryByRole("button", { name: "Turn off Bypass" })
    ).toBeNull();

    const bounceButton = screen.getByRole("button", { name: "Bounce" });
    expect(bounceButton.hasAttribute("disabled")).toBe(false);

    fireEvent.click(bounceButton);
    expect(bounceMock).toHaveBeenCalledTimes(1);
  });
});
