import { afterEach, describe, expect, it } from "bun:test";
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
});
