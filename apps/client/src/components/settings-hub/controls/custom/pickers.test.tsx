import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { SETTINGS } from "@workspace/settings";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";
import { LocaleControl } from "./locale";
import { TimeZoneControl } from "./time-zone";

afterEach(cleanup);

type Props = ComponentProps<typeof LocaleControl>;

function show(Control: typeof LocaleControl, key: string, value: string) {
  const onChange = mock();
  render(
    <Control
      id="field"
      definition={SETTINGS[key as keyof typeof SETTINGS] as Props["definition"]}
      value={value}
      onChange={onChange}
      disabled={false}
    />,
    { wrapper: MotionProvider }
  );
  return onChange;
}

const open = () =>
  act(async () => {
    fireEvent.click(document.getElementById("field")!);
  });
const search = (placeholder: string, value: string) =>
  act(async () => {
    fireEvent.change(screen.getByPlaceholderText(placeholder), {
      target: { value },
    });
  });

describe("TimeZoneControl", () => {
  it("finds a city by name and saves its zone", async () => {
    const onChange = show(TimeZoneControl, "formats.timeZone", "auto");
    expect(screen.getByText("Match the browser")).toBeTruthy();

    await open();
    await search("Search cities", "new york");
    await act(async () => {
      fireEvent.click(screen.getByText("New York"));
    });
    expect(onChange).toHaveBeenCalledWith("America/New_York");
  });

  it("shows how far each city is from UTC", async () => {
    show(TimeZoneControl, "formats.timeZone", "Asia/Kathmandu");
    expect(document.getElementById("field")!.textContent).toBe("Kathmandu");
    await open();
    await search("Search cities", "asia/kathmandu");
    expect(
      within(screen.getByRole("dialog")).getByText("Asia · UTC+5:45")
    ).toBeTruthy();
  });
});

describe("LocaleControl", () => {
  it("finds a language by its English name or its own, and saves its tag", async () => {
    const onChange = show(LocaleControl, "formats.locale", "auto");
    await open();
    await search("Search languages and countries", "german (switz");
    await act(async () => {
      fireEvent.click(screen.getByText("Deutsch (Schweiz)"));
    });
    expect(onChange).toHaveBeenCalledWith("de-CH");
  });

  it("keeps a stored tag the list does not hold", async () => {
    show(LocaleControl, "formats.locale", "en-JM");
    expect(document.getElementById("field")!.textContent).toBe("en-JM");
    await open();
    await search("Search languages and countries", "en-jm");
    expect(within(screen.getByRole("dialog")).getByText("en-JM")).toBeTruthy();
  });
});
