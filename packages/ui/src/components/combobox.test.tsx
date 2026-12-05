import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "./combobox";
import { MotionProvider } from "./motion-provider";

afterEach(cleanup);

describe("Combobox", () => {
  it("completes controlled open/close exit via AnimatePresence and fires onOpenChangeComplete once", async () => {
    const onOpenChangeComplete = mock<(open: boolean) => void>();
    const ui = (open: boolean) => (
      <Combobox open={open} onOpenChangeComplete={onOpenChangeComplete}>
        <ComboboxInput placeholder="Pick project" />
        <ComboboxContent>
          <ComboboxList>
            <ComboboxItem value="p1">Project One</ComboboxItem>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    );

    const { rerender } = render(ui(true), { wrapper: MotionProvider });
    expect(
      document.querySelector('[data-slot="combobox-content"]')
    ).not.toBeNull();

    rerender(ui(false));
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="combobox-content"]')
      ).toBeNull()
    );
    expect(
      onOpenChangeComplete.mock.calls.filter(([open]) => !open)
    ).toHaveLength(1);
  });
});
