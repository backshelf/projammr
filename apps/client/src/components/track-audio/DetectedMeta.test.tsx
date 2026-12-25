import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";
import type { MemberRole } from "@workspace/api/api";
import { stubGlobal } from "@workspace/test/globals";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

const refresh = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));
mock.module("sonner", () => ({ toast: { error: mock() } }));

const { defineMutation } = await import("@/lib/mutation");
const patchEntityFields = mock(
  (_kind: string, _id: number, body: Record<string, unknown>) =>
    defineMutation(async () => body, ["route"])
);
mock.module("@/entities/mutations", () => ({ patchEntityFields }));

const { ProjectProvider } = await import("@/hooks/use-project-role");
const { DetectedMeta } = await import("./DetectedMeta");

beforeEach(() => {
  patchEntityFields.mockClear();
  refresh.mockClear();
});

afterEach(cleanup);

function renderMeta({
  role = "editor" as MemberRole,
  typed = { key: false, bpm: false },
  ownKey = { tonic: null as string | null, scale: null as string | null },
  ownBpm = null as string | null,
}: {
  role?: MemberRole;
  typed?: { key: boolean; bpm: boolean };
  ownKey?: { tonic: string | null; scale: string | null };
  ownBpm?: string | null;
} = {}) {
  return render(
    <MotionProvider>
      <ProjectProvider project={{ id: 1, name: "Studio", role }}>
        <DetectedMeta
          trackId={7}
          typed={typed}
          ownKey={ownKey}
          ownBpm={ownBpm}
          detectedKey={null}
          keyConfidence={null}
          detectedBpm={null}
          bpmConfidence={null}
        />
      </ProjectProvider>
    </MotionProvider>
  );
}

describe("DetectedMeta direct Key and BPM editing", () => {
  it("picks and clears a key on the track itself, hiding Clear for a key its set gave it", async () => {
    const { unmount } = renderMeta({
      ownKey: { tonic: "A", scale: "Major" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Edit key/ }));
    });
    expect(screen.queryByRole("button", { name: "Clear key" })).toBeNull();

    await act(async () => {
      fireEvent.click(await screen.findByRole("option", { name: "C# Minor" }));
    });
    expect(patchEntityFields).toHaveBeenCalledWith("track", 7, {
      rootNote: "C#",
      scale: "Minor",
    });

    unmount();
    patchEntityFields.mockClear();
    renderMeta({
      ownKey: { tonic: "C#", scale: "Minor" },
      typed: { key: true, bpm: false },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Edit key/ }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Clear key" }));
    });
    expect(patchEntityFields).toHaveBeenCalledWith("track", 7, {
      rootNote: null,
      scale: null,
    });
  });

  it("edits BPM numerically on the track itself", async () => {
    renderMeta({ ownBpm: "120" });

    const bpmTrigger = screen.getByRole("button", { name: /Edit BPM/ });
    expect(bpmTrigger.getAttribute("aria-label")).toBe("120 — Edit BPM");
    fireEvent.click(bpmTrigger);
    const input = screen.getByLabelText("BPM") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "128" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save BPM" }));
    });

    expect(patchEntityFields).toHaveBeenCalledWith("track", 7, {
      tempo: "128",
    });
  });

  it("renders read-only for a viewer", () => {
    renderMeta({
      role: "viewer",
      ownKey: { tonic: "A", scale: "Minor" },
      ownBpm: "110",
    });

    expect(screen.queryByRole("button", { name: /Edit key/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit BPM/ })).toBeNull();
  });

  it("uses a native button for the low-confidence mark on coarse pointers", () => {
    stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <MotionProvider>
          <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
            <DetectedMeta
              ownKey={{ tonic: null, scale: null }}
              ownBpm={null}
              detectedKey={null}
              keyConfidence={null}
              detectedBpm={118}
              bpmConfidence={0.05}
              trackId={7}
              typed={{ key: false, bpm: false }}
            />
          </ProjectProvider>
        </MotionProvider>
      );

      const mark = screen.getByRole("button", { name: "Low confidence" });
      expect(mark.tagName).toBe("BUTTON");
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("gives Adopt buttons 44px coarse targets spaced apart from Edit", () => {
    render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <DetectedMeta
            ownKey={{ tonic: null, scale: null }}
            ownBpm={null}
            detectedKey="A minor"
            keyConfidence={0.9}
            detectedBpm={124}
            bpmConfidence={0.9}
            trackId={7}
            typed={{ key: false, bpm: false }}
          />
        </ProjectProvider>
      </MotionProvider>
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Adopt" })[0]!);
    expect(patchEntityFields).toHaveBeenCalledWith("track", 7, {
      rootNote: "A",
      scale: "minor",
    });
    const adoptButtons = screen.getAllByRole("button", { name: "Adopt" });
    expect(adoptButtons).toHaveLength(2);
    for (const button of adoptButtons) {
      expect(button.classList.contains("coarse:min-h-11")).toBe(true);
      expect(button.parentElement?.classList.contains("coarse:gap-2.5")).toBe(
        true
      );
    }
  });
});
