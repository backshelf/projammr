import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { SettingsTabNav } from "./SettingsTabNav";

afterEach(cleanup);

describe("SettingsTabNav", () => {
  it("spans full-bleed with negative gutter margins without pinning w-full", () => {
    render(
      <SettingsTabNav
        activeTab="personal"
        tabs={[
          { id: "personal", label: "Personal", href: "/settings/personal" },
          { id: "project", label: "Project", href: "/settings/project" },
          { id: "instance", label: "Instance", href: "/settings/instance" },
          { id: "devices", label: "Devices", href: "/settings/devices" },
        ]}
      />
    );

    const nav = screen.getByRole("navigation");
    const classes = nav.className.split(/\s+/);
    expect(classes).toContain("-mx-(--gutter)");
    expect(classes).toContain("scroll-fade-x");
    expect(classes).not.toContain("w-full");
  });
});
