import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import * as React from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

const refused = mock();
mock.module("sonner", () => ({ toast: { error: refused } }));

const { useFileDrop } = await import("./use-file-drop");

afterEach(cleanup);

function DropTarget({
  onFiles,
  accept,
}: {
  onFiles: (files: File[]) => void;
  accept?: string;
}) {
  const { dragging, rootProps, inputProps } = useFileDrop({ onFiles, accept });
  return (
    <div data-testid="drop-root" {...rootProps}>
      <span data-testid="drop-child">{dragging ? "Drop here" : "Idle"}</span>
      <input {...inputProps} />
    </div>
  );
}

function dispatchDragLeave(target: HTMLElement, relatedTarget: Node | null) {
  const event = createEvent.dragLeave(target);
  Object.defineProperty(event, "relatedTarget", { value: relatedTarget });
  fireEvent(target, event);
}

describe("useFileDrop", () => {
  it("refuses a dropped file its accept list does not name, and takes the rest", () => {
    const onFiles = mock<(files: File[]) => void>();
    render(<DropTarget onFiles={onFiles} accept=".wav,audio/*" />);
    const mix = new File(["x"], "mix.wav", { type: "audio/wav" });
    const text = new File(["x"], "notes.txt", { type: "text/plain" });

    const root = screen.getByTestId("drop-root");
    fireEvent.drop(root, { dataTransfer: { files: [text] } });
    expect(onFiles).not.toHaveBeenCalled();
    expect(refused).toHaveBeenLastCalledWith(
      "Couldn't add notes.txt. This takes WAV."
    );

    fireEvent.drop(root, { dataTransfer: { files: [mix, text] } });
    expect(onFiles).toHaveBeenCalledWith([mix]);
  });

  it("ignores dragleave events targeting descendants so dragging does not flicker", () => {
    const onFiles = mock<(files: File[]) => void>();
    render(<DropTarget onFiles={onFiles} />);

    const root = screen.getByTestId("drop-root");
    const child = screen.getByTestId("drop-child");

    fireEvent.dragOver(root);
    expect(root.hasAttribute("data-drag")).toBe(true);

    // Moving pointer into a child element dispatches dragleave with relatedTarget = child.
    dispatchDragLeave(root, child);
    expect(root.hasAttribute("data-drag")).toBe(true);

    // Leaving the drop zone entirely clears dragging state.
    dispatchDragLeave(root, document.body);
    expect(root.hasAttribute("data-drag")).toBe(false);
  });

  it("takes a file chosen before the page hydrated, once", async () => {
    const onFiles = mock<(files: File[]) => void>();
    const element = <DropTarget onFiles={onFiles} />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.appendChild(container);

    const input = container.querySelector("input")!;
    const mix = new File(["x"], "mix.wav", { type: "audio/wav" });
    const chosen = new DataTransfer();
    chosen.items.add(mix);
    input.files = chosen.files;

    const root = await act(async () => hydrateRoot(container, element));
    try {
      expect(onFiles.mock.calls).toEqual([[[mix]]]);
      expect(input.value).toBe("");

      await act(async () => root.render(<DropTarget onFiles={onFiles} />));
      expect(onFiles).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("takes a file chosen while a view transition is starting", async () => {
    // React hears no events from the moment it starts a transition until the
    // browser calls `update`, which it does a frame or more later.
    let update: (() => unknown) | undefined;
    const original = document.startViewTransition;
    document.startViewTransition = ((options: { update: () => unknown }) => {
      update = options.update;
      return {
        ready: new Promise(() => {}),
        finished: new Promise(() => {}),
        updateCallbackDone: Promise.resolve(),
        types: new Set(),
        skipTransition() {},
      };
    }) as unknown as typeof document.startViewTransition;
    // React reads the fonts' status in `update`; the test DOM has none.
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { status: "unloaded" },
    });

    const onFiles = mock<(files: File[]) => void>();
    function Page() {
      const [shown, setShown] = React.useState(false);
      return (
        <>
          <DropTarget onFiles={onFiles} />
          <button onClick={() => React.startTransition(() => setShown(true))}>
            Reveal
          </button>
          {shown && (
            <React.ViewTransition>
              <p>Arrived</p>
            </React.ViewTransition>
          )}
        </>
      );
    }

    try {
      const { container } = render(<Page />);
      await act(async () => void fireEvent.click(screen.getByText("Reveal")));
      expect(update).toBeDefined();

      const input = container.querySelector("input")!;
      const mix = new File(["x"], "mix.wav", { type: "audio/wav" });
      const chosen = new DataTransfer();
      chosen.items.add(mix);
      input.files = chosen.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));

      await act(async () => void update!());
      expect(onFiles.mock.calls).toEqual([[[mix]]]);
      expect(input.value).toBe("");
    } finally {
      document.startViewTransition = original;
      Reflect.deleteProperty(document, "fonts");
    }
  });
});
