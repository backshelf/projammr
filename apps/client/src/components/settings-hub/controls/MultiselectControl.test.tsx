import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { SETTINGS } from "@workspace/settings";
import { MultiselectControl } from "./MultiselectControl";

afterEach(cleanup);

const definition = SETTINGS["instance-limits.audioTypes"];

function mount(value: readonly string[]) {
  const onChange = mock<(value: readonly string[]) => void>();
  render(
    <MultiselectControl
      definition={
        definition as Parameters<typeof MultiselectControl>[0]["definition"]
      }
      value={value}
      onChange={onChange}
      disabled={false}
      id="types"
    />
  );
  return onChange;
}

describe("MultiselectControl", () => {
  it("keeps options in canonical order when adding, and emits an empty list when clearing the last", () => {
    const onChange = mount([".mp3"]);

    expect(
      screen.getByRole("button", { name: ".mp3" }).getAttribute("aria-pressed")
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: ".wav" }));
    fireEvent.click(screen.getByRole("button", { name: ".mp3" }));

    expect(onChange.mock.calls).toEqual([[[".wav", ".mp3"]], [[]]]);
  });
});
