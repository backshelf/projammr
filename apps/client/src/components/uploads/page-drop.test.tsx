import { act, cleanup, render, screen } from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { PageDropGuard, usePageDrop } from "./page-drop";

const onFiles = mock();

function Page({ takes }: { takes: boolean }) {
  usePageDrop({ label: "Drop audio here", onFiles }, takes);
  return (
    <>
      <p>Page</p>
      <div onDragOver={(e) => e.preventDefault()}>Drop zone</div>
      <div contentEditable suppressContentEditableWarning>
        Editor
      </div>
    </>
  );
}

const view = (takes: boolean) =>
  render(
    <MotionProvider>
      <Page takes={takes} />
      <PageDropGuard />
    </MotionProvider>
  );

const file = new File(["x"], "mix.wav");

async function drag(type: "dragover" | "drop", over: string) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = { types: ["Files"], files: [file], dropEffect: "" };
  Object.assign(event, { dataTransfer });
  await act(async () => {
    screen.getByText(over).dispatchEvent(event);
  });
  return { stopped: event.defaultPrevented, effect: dataTransfer.dropEffect };
}

afterEach(() => {
  cleanup();
  onFiles.mockClear();
});

describe("PageDropGuard", () => {
  it("offers a file dragged over the page to it, and hands it over on the drop", async () => {
    view(true);
    expect((await drag("dragover", "Page")).effect).toBe("copy");
    expect(screen.getByText("Drop audio here")).toBeTruthy();
    await drag("drop", "Page");
    expect(onFiles).toHaveBeenCalledWith([file]);
  });

  it("keeps the browser off a file dropped on a page that takes none", async () => {
    view(false);
    expect(await drag("dragover", "Page")).toEqual({
      stopped: true,
      effect: "none",
    });
    expect((await drag("drop", "Page")).stopped).toBe(true);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("takes no drag that began on the page, then a file again once it has ended", async () => {
    view(true);
    const say = (type: string) =>
      screen
        .getByText("Page")
        .dispatchEvent(new Event(type, { bubbles: true }));
    for (const end of ["dragend", "pointerup"]) {
      say("dragstart");
      expect(await drag("dragover", "Page")).toEqual({
        stopped: false,
        effect: "",
      });
      await drag("drop", "Page");
      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.queryByText("Drop audio here")).toBeNull();

      say(end);
      await drag("drop", "Page");
      expect(onFiles).toHaveBeenCalledTimes(1);
      onFiles.mockClear();
    }
  });

  it("leaves a drop zone's own drag alone", async () => {
    view(true);
    expect((await drag("dragover", "Drop zone")).effect).toBe("");
    expect(screen.queryByText("Drop audio here")).toBeNull();
  });

  it("lets a drag reach an editor, and still keeps the browser off what it leaves", async () => {
    view(true);
    expect(await drag("dragover", "Editor")).toEqual({
      stopped: false,
      effect: "",
    });
    expect((await drag("drop", "Editor")).stopped).toBe(true);
    expect(onFiles).not.toHaveBeenCalled();
  });
});
