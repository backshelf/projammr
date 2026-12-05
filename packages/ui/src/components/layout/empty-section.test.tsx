import {
  AddLine,
  EmptySection,
  SectionAdd,
  SectionFold,
  useSectionRevealed,
} from "@workspace/ui/components/layout/empty-section";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { REVEAL_FOCUS } from "@workspace/ui/lib/reveal-focus";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import type { ReactNode } from "react";

afterEach(cleanup);

function RevealedFlag() {
  return <span>{useSectionRevealed() ? "revealed" : "as loaded"}</span>;
}

function Page({ children }: { children: ReactNode }) {
  return (
    <MotionProvider>
      <SectionFold>
        {children}
        <AddLine label={"Add to this track"} />
      </SectionFold>
    </MotionProvider>
  );
}

const addLine = () => screen.getByRole("group", { name: "Add to this track" });
const lineActions = () =>
  within(addLine())
    .getAllByRole("button")
    .map((button) => button.textContent);

describe("EmptySection", () => {
  it("folds only empty addable sections in page order (including late-mounted) and leaves populated/emptyLabel sections in place", () => {
    function TrackPage({ sessionsLoaded }: { sessionsLoaded: boolean }) {
      return (
        <Page>
          <EmptySection label={"NOTES"} empty add={"Notes"}>
            <p>editor</p>
          </EmptySection>
          <EmptySection label={"ARTWORK"} empty={false} add={"Artwork"}>
            <p>cover.jpg</p>
            <RevealedFlag />
          </EmptySection>
          {sessionsLoaded && (
            <EmptySection label={"SESSIONS"} empty add={"Session"}>
              <p>sessions table</p>
            </EmptySection>
          )}
          <EmptySection label={"HISTORY"} empty emptyLabel={"No saves yet"}>
            <p>timeline</p>
          </EmptySection>
          <EmptySection
            label={"RELATIONS"}
            empty
            addControl={<SectionAdd>Relation</SectionAdd>}
          >
            <p>relations</p>
          </EmptySection>
        </Page>
      );
    }

    const { rerender } = render(<TrackPage sessionsLoaded={false} />);
    expect(lineActions()).toEqual(["+ Add Notes", "+ Add Relation"]);
    expect(screen.getByText("cover.jpg")).toBeDefined();
    expect(screen.getByText("as loaded")).toBeDefined();
    expect(screen.getByText("No saves yet")).toBeDefined();
    expect(screen.queryByText("editor")).toBeNull();

    rerender(<TrackPage sessionsLoaded />);
    expect(lineActions()).toEqual([
      "+ Add Notes",
      "+ Add Session",
      "+ Add Relation",
    ]);
  });

  it("reveals a section in place on add, focuses its first control (or autoFocus), drops the action, and releases overflow clip", async () => {
    render(
      <Page>
        <div data-testid={"sessions-place"}>
          <EmptySection label={"SESSIONS"} empty add={"Session"}>
            <button type={"button"}>Filter</button>
            <RevealedFlag />
          </EmptySection>
        </div>
        <EmptySection label={"ATTACHMENTS"} empty add={"Attachment"}>
          <button type={"button"}>Other</button>
          <input aria-label={"Attachment name"} autoFocus />
        </EmptySection>
      </Page>
    );

    fireEvent.click(screen.getByRole("button", { name: /Session/ }));
    const place = screen.getByTestId("sessions-place");
    expect(within(place).getByText("revealed")).toBeDefined();
    expect(document.activeElement).toBe(
      within(place).getByRole("button", { name: "Filter" })
    );
    const wrapper = within(place).getByText("revealed").parentElement!;
    await waitFor(() => {
      expect(lineActions()).toEqual(["+ Add Attachment"]);
      expect(wrapper.style.overflow).toBe("");
    });

    fireEvent.click(screen.getByRole("button", { name: /Attachment/ }));
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "Attachment name" })
    );
  });

  it("waits for a REVEAL_FOCUS region to mount focusable content", async () => {
    render(
      <Page>
        <EmptySection label={"NOTES"} empty add={"Notes"}>
          <button type={"button"}>Fold</button>
          <div {...REVEAL_FOCUS} data-testid={"editor"}>
            loading
          </div>
        </EmptySection>
      </Page>
    );

    fireEvent.click(screen.getByRole("button", { name: /Notes/ }));
    expect(document.activeElement).not.toBe(
      screen.getByRole("button", { name: "Fold" })
    );

    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    editable.tabIndex = 0;
    act(() => {
      screen.getByTestId("editor").appendChild(editable);
    });
    await waitFor(() => expect(document.activeElement).toBe(editable));
  });

  it("unfolds and removes from add line once data fills an empty section", async () => {
    function Links({ empty }: { empty: boolean }) {
      return (
        <Page>
          <EmptySection label={"LINKS"} empty={empty} add={"Link"}>
            <p>Bandcamp</p>
          </EmptySection>
          <EmptySection label={"ATTACHMENTS"} empty add={"Attachment"}>
            <p>drop zone</p>
          </EmptySection>
        </Page>
      );
    }

    const { rerender } = render(<Links empty />);
    expect(lineActions()).toEqual(["+ Add Link", "+ Add Attachment"]);

    rerender(<Links empty={false} />);
    expect(screen.getByText("Bandcamp")).toBeDefined();
    await waitFor(() => {
      expect(lineActions()).toEqual(["+ Add Attachment"]);
    });

    // AddLine action wrappers must paint opacity on a real box (inline-flex), not display: contents.
    const addLine = document.querySelector('[data-slot="add-line"]');
    expect(addLine?.querySelector(".contents")).toBeNull();
    expect(addLine?.querySelector("span.inline-flex")).not.toBeNull();
  });
});
