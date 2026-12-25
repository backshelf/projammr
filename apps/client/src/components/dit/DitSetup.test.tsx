import { cleanup, render, screen, within } from "@testing-library/react";
import type { DitPlatform } from "@workspace/ui/lib/site";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { CopyTextProvider } from "@/components/copy-text/CopyTextProvider";

let platform: DitPlatform | null = null;
mock.module("@/hooks/use-dit-platform", () => ({
  useDitPlatform: () => platform,
}));
mock.module("@/components/auth/DeviceApproval", () => ({
  DeviceApproval: () => <p>code box</p>,
}));

const { DitSetup } = await import("./DitSetup");

afterEach(cleanup);

const show = () =>
  render(
    <CopyTextProvider>
      <DitSetup />
    </CopyTextProvider>
  );

const downloads = () => {
  const [install] = screen.getAllByRole("listitem");
  return within(install!)
    .getAllByRole("link")
    .map((link) => link.getAttribute("href")!.split("/").at(-1));
};

describe("DitSetup", () => {
  it("leads with this computer's installer and offers the others", () => {
    platform = "windows";
    show();

    expect(
      screen.getByRole("link", { name: "Download for Windows" })
    ).toBeTruthy();
    expect(downloads()).toEqual([
      "dit-windows-x64-setup.exe",
      "dit-macos-arm64.dmg",
      "dit-linux-x64.AppImage",
    ]);
  });

  it("offers a Linux computer both of its packages", () => {
    platform = "linux";
    show();

    expect(downloads().slice(0, 2)).toEqual([
      "dit-linux-x64.AppImage",
      "dit-linux-x64.deb",
    ]);
  });

  it("offers every platform where it cannot tell, as on a phone", () => {
    platform = null;
    show();

    expect(downloads()).toHaveLength(3);
    expect(
      screen.getByText(/runs on the computer you make music on/)
    ).toBeTruthy();
  });

  it("gives the address to sign dit in to, and the code box", () => {
    show();

    expect(screen.getByText(window.location.origin)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Copy address/ })).toBeTruthy();
    expect(screen.getByText("code box")).toBeTruthy();
  });
});
