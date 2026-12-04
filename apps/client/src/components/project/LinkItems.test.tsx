import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { Link } from "@workspace/api/api";

const patchField = mock(async () => ({}) as unknown);
mock.module("@/actions/patch-field", () => ({ patchField }));

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));

const toastError = mock();
mock.module("sonner", () => ({ toast: { error: toastError } }));

const { default: LinkItems } = await import("./LinkItems");

afterEach(() => {
  cleanup();
  patchField.mockClear();
  toastError.mockClear();
});

const links: Link[] = [
  { name: "Bandcamp", url: "https://demo.bandcamp.com" },
  { name: "Spotify", url: "https://open.spotify.com/demo" },
  { name: "Mirror", url: "https://open.spotify.com/demo" },
];

describe("LinkItems", () => {
  it("gives a viewer the links and no buttons", () => {
    render(<LinkItems links={links} projectId={4} canEdit={false} />);

    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getAllByRole("link")).toHaveLength(links.length);
  });

  it("confirms before removing and deletes only the row asked for when two links share a URL", async () => {
    const { rerender } = render(
      <MotionProvider>
        <LinkItems links={links} projectId={4} canEdit />
      </MotionProvider>
    );

    const removeBtn = screen.getByRole("button", { name: "Remove Spotify" });
    expect(removeBtn.parentElement?.classList.contains("coarse:gap-4")).toBe(
      true
    );

    fireEvent.click(removeBtn);
    expect(patchField).not.toHaveBeenCalled();

    const cancelDialog = await screen.findByRole("alertdialog");
    expect(within(cancelDialog).getByText("Remove Spotify?")).toBeTruthy();
    fireEvent.click(
      within(cancelDialog).getByRole("button", { name: "Cancel" })
    );
    expect(patchField).not.toHaveBeenCalled();

    fireEvent.click(removeBtn);
    const confirmDialog = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(
        within(confirmDialog).getByRole("button", { name: "Remove" })
      );
    });

    expect(patchField).toHaveBeenCalledWith("project", 4, "links", [
      links[0],
      links[2],
    ]);

    // The survivor takes the removed row's key; its bin must still work.
    rerender(
      <MotionProvider>
        <LinkItems links={[links[0]!, links[2]!]} projectId={4} canEdit />
      </MotionProvider>
    );
    const survivor = screen.getByRole("button", {
      name: "Remove Mirror",
    }) as HTMLButtonElement;
    expect(survivor.disabled).toBe(false);
  });

  it("toasts the error and keeps the row's button usable when the remove fails", async () => {
    patchField.mockResolvedValueOnce({ error: "Nope" });
    render(
      <MotionProvider>
        <LinkItems links={links} projectId={4} canEdit />
      </MotionProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove Mirror" }));
    const dialog = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    });

    expect(toastError).toHaveBeenCalledWith("Nope");
    const button = screen.getByRole("button", {
      name: "Remove Mirror",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it("opens the edit dialog prefilled and saves the change in place", async () => {
    render(<LinkItems links={links} projectId={4} canEdit />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Edit Spotify" }));
    });

    expect(screen.getByText("Edit link")).toBeTruthy();
    const name = screen.getByLabelText("Name") as HTMLInputElement;
    const url = screen.getByLabelText("URL") as HTMLInputElement;
    expect(name.value).toBe("Spotify");
    expect(url.value).toBe("https://open.spotify.com/demo");

    fireEvent.change(name, { target: { value: "Spotify HQ" } });
    fireEvent.change(url, { target: { value: "https://spotify.com/hq" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(patchField).toHaveBeenCalledWith("project", 4, "links", [
      links[0],
      { name: "Spotify HQ", url: "https://spotify.com/hq" },
      links[2],
    ]);
  });

  it("does not render anchors for links with disallowed URL schemes", () => {
    const mixed: Link[] = [
      { name: "Good", url: "https://example.com" },
      { name: "Bad JS", url: "javascript:alert(1)" },
      { name: "Bad Data", url: "data:text/html,<script>1</script>" },
    ];

    const { rerender } = render(
      <LinkItems links={mixed} projectId={4} canEdit={false} />
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "https://example.com"
    );
    expect(screen.getByText("Bad JS")).toBeTruthy();

    rerender(<LinkItems links={mixed} projectId={4} canEdit />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Remove Bad JS" })).toBeTruthy();
  });
});
