import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("@/components/audio-import/AudioImport", () => ({
  ImportAudioButton: () => <button type="button">Upload audio</button>,
}));
mock.module("@/components/music-player/PlayAffordance", () => ({
  PlayAffordance: ({ title, noAudio }: { title: string; noAudio: boolean }) => (
    <button type="button">
      Play {title}
      {noAudio && " (no audio)"}
    </button>
  ),
}));

const { CollectionPlay } = await import("./CollectionPlay");

afterEach(cleanup);

const names = (hasAudio: boolean, canEdit = true) => {
  render(
    <CollectionPlay
      collectionId={3}
      title="Side A"
      hasAudio={hasAudio}
      canEdit={canEdit}
    />
  );
  return screen.getAllByRole("button").map((button) => button.textContent);
};

describe("CollectionPlay", () => {
  it("offers an upload instead of Play while nothing in it can play", () => {
    expect(names(false)).toEqual(["Upload audio"]);
  });

  it("tells someone who cannot upload that there is no audio", () => {
    expect(names(false, false)).toEqual(["Play Side A (no audio)"]);
  });

  it("offers Play once something can", () => {
    expect(names(true)).toEqual(["Play Side A"]);
  });
});
