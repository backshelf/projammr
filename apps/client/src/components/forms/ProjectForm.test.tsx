import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const createProject = mock(async () => ({ id: 1, name: "Project" }));
mock.module("@/actions/projects", () => ({ createProject }));

const push = mock();
const refresh = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));

const toastSuccess = mock();
const toastError = mock();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

// The block editor only mounts once hydrated; keeping it unhydrated in tests
// avoids pulling BlockNote's browser-only editor into happy-dom.
mock.module("@workspace/ui/hooks/use-hydrated", () => ({
  useHydrated: () => false,
}));

const { ProjectForm, validateLinks } = await import("./ProjectForm");
const { disclosureHasError } = await import("./components/EntityForm");
const { dropFormDraft } = await import("./components/form-drafts");

afterEach(() => {
  cleanup();
  dropFormDraft("project");
  createProject.mockClear();
  push.mockClear();
  refresh.mockClear();
  toastSuccess.mockClear();
  toastError.mockClear();
});

async function renderProjectForm() {
  await act(async () => {
    render(<ProjectForm />);
  });
}

const submit = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
  });

describe("ProjectForm", () => {
  it("shows 'Required' for a blank name and blocks submit", async () => {
    await renderProjectForm();
    await submit();

    expect(screen.getByText("Required")).toBeTruthy();
    expect(createProject).not.toHaveBeenCalled();
  });

  it("says nothing about a link nobody has typed in yet, and creates without it", async () => {
    await renderProjectForm();
    fireEvent.change(screen.getByLabelText("Name (required)"), {
      target: { value: "My Project" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    });
    expect(screen.queryByText("Name this link")).toBeNull();
    expect(
      screen.queryByText("Enter a web address, such as example.com")
    ).toBeNull();

    await submit();
    expect(createProject).toHaveBeenCalledWith(
      expect.objectContaining({ name: "My Project", links: [] })
    );
  });

  it("takes an address without its https://", async () => {
    await renderProjectForm();
    fireEvent.change(screen.getByLabelText("Name (required)"), {
      target: { value: "My Project" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Bandcamp" },
    });
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "nightbus.bandcamp.com" },
    });
    await submit();

    expect(createProject).toHaveBeenCalledWith(
      expect.objectContaining({
        links: [{ name: "Bandcamp", url: "https://nightbus.bandcamp.com" }],
      })
    );
  });

  it("blocks submit for a blank link name or invalid link URL", async () => {
    await renderProjectForm();

    fireEvent.change(screen.getByLabelText("Name (required)"), {
      target: { value: "My Project" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "not a url" },
    });
    await submit();

    expect(screen.getByText("Name this link")).toBeTruthy();
    expect(
      screen.getByText("Enter a web address, such as example.com")
    ).toBeTruthy();
    expect(createProject).not.toHaveBeenCalled();
  });

  it("submits the links it validated", async () => {
    await renderProjectForm();

    fireEvent.change(screen.getByLabelText("Name (required)"), {
      target: { value: "My Project" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Website" },
    });
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://example.com" },
    });
    await submit();

    expect(createProject).toHaveBeenCalledTimes(1);
    expect(createProject).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "My Project",
        links: [{ name: "Website", url: "https://example.com" }],
      })
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("rejects javascript: and data: URLs in validateLinks and detects custom errors in disclosureHasError", () => {
    const errors = validateLinks([
      { name: "Bad JS", url: "javascript:alert(1)" },
      { name: "Bad Data", url: "data:text/html,<script>" },
      { name: "Good HTTPS", url: "https://bandcamp.com/album" },
    ]);
    expect(errors["links.0.url"]).toBe(
      "Enter a web address, such as example.com"
    );
    expect(errors["links.1.url"]).toBe(
      "Enter a web address, such as example.com"
    );
    expect(errors["links.2.url"]).toBeUndefined();

    const fields = [
      { kind: "custom" as const, key: "links", render: () => null },
    ];
    expect(
      disclosureHasError(fields, { "links.0.url": { message: "bad" } })
    ).toBe(true);
    expect(disclosureHasError(fields, { other: { message: "bad" } })).toBe(
      false
    );
  });

  it("keeps docs/agents/client.md, browser-api.ts, manifest.ts, and sidebar-reads aligned", () => {
    const clientRoot = path.resolve(import.meta.dirname, "../../..");
    const repoRoot = path.resolve(clientRoot, "../..");
    const doc = readFileSync(
      path.join(repoRoot, "docs/agents/client.md"),
      "utf8"
    );
    expect(doc).toContain("Shortcuts: Projects (`/projects`) and Notes");
    expect(doc).toContain("in parallel");

    const browserApiSrc = readFileSync(
      path.join(clientRoot, "src/lib/browser-api.ts"),
      "utf8"
    );
    expect(browserApiSrc).toContain("proxy.ts");
    expect(browserApiSrc).not.toContain("next.config.ts");

    const manifestSrc = readFileSync(
      path.join(clientRoot, "src/app/manifest.ts"),
      "utf8"
    );
    expect(manifestSrc).toContain("NOTES_HREF");

    expect(
      existsSync(
        path.join(clientRoot, "src/components/sidebar/sidebar-reads.ts")
      )
    ).toBe(false);
  });
});
