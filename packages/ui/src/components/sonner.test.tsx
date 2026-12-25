import { afterEach, describe, expect, it, mock } from "bun:test";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { ThemeProvider } from "next-themes";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Toaster } from "./sonner";

afterEach(() => {
  act(() => toast.dismiss());
  cleanup();
});

async function toastTheme(ui: ReactNode) {
  render(ui);
  act(() => {
    toast("Saved");
  });
  const list = await waitFor(() => {
    const found = document.querySelector("[data-sonner-theme]");
    if (!found) throw new Error("no toast list yet");
    return found;
  });
  return list.getAttribute("data-sonner-theme");
}

describe("Toaster", () => {
  it("inherits next-themes when theme is omitted or undefined, and lets explicit theme override", async () => {
    expect(
      await toastTheme(
        <ThemeProvider attribute="class" defaultTheme="dark">
          <Toaster theme={undefined} />
        </ThemeProvider>
      )
    ).toBe("dark");

    act(() => toast.dismiss());
    cleanup();

    expect(
      await toastTheme(
        <ThemeProvider attribute="class" defaultTheme="dark">
          <Toaster theme="light" />
        </ThemeProvider>
      )
    ).toBe("light");
  });

  it("rings haptics when a loading toast transitions to an outcome (toast.promise flow)", async () => {
    const triggerHaptic = mock();
    const { stubGlobal, unstubAllGlobals } =
      await import("@workspace/test/globals");
    mock.module("use-haptic", () => ({
      useHaptic: () => ({ triggerHaptic }),
    }));
    const { HapticsProvider } = await import("./haptics");
    const { Toaster: FreshToaster } = await import("./sonner");

    stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }));

    try {
      render(
        <HapticsProvider enabled>
          <FreshToaster />
        </HapticsProvider>
      );

      let id!: string | number;
      act(() => {
        id = toast.loading("Saving…");
      });
      await waitFor(() =>
        expect(document.body.textContent).toContain("Saving…")
      );
      expect(triggerHaptic).not.toHaveBeenCalled();

      act(() => {
        toast.success("Saved!", { id });
      });
      await waitFor(() => expect(triggerHaptic).toHaveBeenCalledTimes(1));
    } finally {
      unstubAllGlobals();
    }
  });
});
