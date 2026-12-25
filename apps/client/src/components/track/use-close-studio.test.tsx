import { act, renderHook } from "@testing-library/react";
import { shallowUrl } from "@workspace/ui/lib/shallow-url";
import { beforeEach, describe, expect, it, mock } from "bun:test";

const back = mock();
const write = mock();
const inApp = mock(() => true);
let search = "";
mock.module("next/navigation", () => ({
  useRouter: () => ({ back }),
  useSearchParams: () => new URLSearchParams(search),
}));
mock.module("@/hooks/use-param-writer", () => ({
  useParamWriter: () => ({ write, pending: false }),
}));
mock.module("@/components/dock/BackLink", () => ({
  canNavigateBackInApp: inApp,
}));

const { useCloseStudio } = await import("./use-close-studio");

function openStudio() {
  return renderHook(({ open }: { open: boolean }) => useCloseStudio(open), {
    initialProps: { open: true },
  });
}

beforeEach(() => {
  back.mockClear();
  write.mockClear();
  inApp.mockImplementation(() => true);
  search = "studio=overview&session=8&return=1";
  shallowUrl.replace("/", { dismiss: undefined });
});

describe("useCloseStudio", () => {
  it("goes back to the page a set was opened from once the drawer is dismissed", () => {
    const { result, rerender } = openStudio();
    act(() => result.current.dismiss());
    expect(write.mock.calls[0]![0]).toMatchObject({
      studio: null,
      return: null,
    });
    expect(back).not.toHaveBeenCalled();
    rerender({ open: false });
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("lets the drawer's own history entry go first where it has one", () => {
    const { result, rerender } = openStudio();
    shallowUrl.replace("/", { dismiss: 4 });
    act(() => result.current.dismiss());
    rerender({ open: false });
    expect(back).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("stays on the track when closed to see it, opened from it, or landed on from outside", () => {
    const seen = openStudio();
    act(() => seen.result.current.close());
    seen.rerender({ open: false });

    search = "studio=overview&session=8";
    const own = openStudio();
    act(() => own.result.current.dismiss());
    own.rerender({ open: false });

    search = "studio=overview&session=8&return=1";
    inApp.mockImplementation(() => false);
    const cold = openStudio();
    act(() => cold.result.current.dismiss());
    cold.rerender({ open: false });

    expect(back).not.toHaveBeenCalled();
  });
});
