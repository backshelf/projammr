import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const closeNowPlayingMock = mock();

mock.module("@/components/music-player/now-playing-context", () => ({
  useCloseNowPlaying: () => closeNowPlayingMock,
}));

mock.module("@/components/music-player/player-hooks", () => ({
  useBounce: () => ({
    phase: "done",
    assetId: 99,
    name: "mix-bounce.flac",
  }),
  usePlayerActions: () => ({
    bounce: mock(),
    uploadBounce: mock(),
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

afterEach(() => {
  cleanup();
  closeNowPlayingMock.mockClear();
});

describe("Bounce uploaded link", () => {
  it("closes NowPlaying when clicking the uploaded bounce link even on the same track pathname", () => {
    render(
      <Bounce
        current={{
          ownerType: "track",
          ownerId: 10,
          projectId: 5,
          title: "Midnight",
          asset: { id: 1, name: "mix.wav", assetPath: "./mix.wav" },
          trackAudio: { id: 2, version: 1, isPrimary: true },
        }}
      />
    );

    fireEvent.click(screen.getByRole("link", { name: "mix-bounce.flac" }));
    expect(closeNowPlayingMock).toHaveBeenCalledTimes(1);
  });
});
