import { describe, expect, it, mock } from "bun:test";
import { render, screen } from "@testing-library/react";

import { InstallSheetContext } from "@/components/commands/provider";
import { InstallSheet } from "@/components/pwa/InstallSheet";
import { INSTALL_STEPS, installPlatformOf } from "@/lib/install";

const renderSheet = (open: boolean) =>
  render(
    <InstallSheetContext value={{ open, setOpen: mock() }}>
      <InstallSheet />
    </InstallSheetContext>
  );

describe("InstallSheet", () => {
  it("lists this browser's own steps once opened", async () => {
    renderSheet(true);
    await screen.findByRole("dialog", { name: "Install on this device" });
    expect(
      screen.getAllByRole("listitem").map((step) => step.textContent)
    ).toEqual([...INSTALL_STEPS[installPlatformOf(navigator)]]);
  });

  it("draws nothing while closed", () => {
    renderSheet(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
