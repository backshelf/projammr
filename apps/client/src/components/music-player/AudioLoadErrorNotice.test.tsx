import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { AudioLoadErrorNotice } from "@/components/music-player/AudioLoadErrorNotice";

afterEach(cleanup);

describe("AudioLoadErrorNotice", () => {
  it("renders the inline alert with plain-language copy and triggers Retry", () => {
    const onRetry = mock();
    render(
      <AudioLoadErrorNotice
        variant={"inline"}
        onRetry={onRetry}
        className={"h-12"}
      />
    );

    const alert = screen.getByRole("alert");
    expect(alert.className).toContain("h-12");
    expect(alert.className).toContain("text-danger");
    expect(
      screen.getByText("This audio can't be played right now.")
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders the compact alert with short copy and triggers Retry", () => {
    const onRetry = mock();
    render(<AudioLoadErrorNotice variant={"compact"} onRetry={onRetry} />);

    const alert = screen.getByRole("alert");
    expect(alert.className).toContain("text-danger");
    expect(screen.getByText("Can't play audio")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
