import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { m } from "@workspace/ui/lib/motion";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { MotionGlobalConfig } from "motion/react";
import { Activity } from "react";
import { ArrivalRoot, useArrival, useArrivalSettled } from "./arrival";

const previousSkip = MotionGlobalConfig.skipAnimations;

afterEach(() => {
  cleanup();
  MotionGlobalConfig.skipAnimations = previousSkip;
  document.documentElement.removeAttribute("data-motion");
});

function HookedPart({ seen }: { seen: (initial: false | undefined) => void }) {
  const arrival = useArrival("eyebrow");
  seen(arrival.initial);
  return (
    <m.div {...arrival} data-testid={"hooked"}>
      Dreams
    </m.div>
  );
}

describe("ArrivalRoot", () => {
  it("inherits root entrance animation until settled and removes data-arrival afterward", async () => {
    const initials: (false | undefined)[] = [];
    const { container } = render(
      <MotionProvider>
        <ArrivalRoot kind={"load"}>
          <HookedPart seen={(initial) => initials.push(initial)} />
        </ArrivalRoot>
      </MotionProvider>
    );

    expect(initials[0]).toBeUndefined();
    expect(screen.getByTestId("hooked").style.opacity).toBe("0");
    expect(container.firstElementChild?.getAttribute("data-arrival")).toBe(
      "load"
    );

    await waitFor(() => {
      expect(initials.at(-1)).toBe(false);
      expect(container.firstElementChild?.hasAttribute("data-arrival")).toBe(
        false
      );
    });
  });

  it("starts settled when reduced motion is enabled so headings never render hidden", () => {
    document.documentElement.setAttribute("data-motion", "reduce");
    render(
      <MotionProvider>
        <PageHead title="Personal" lede="Your preferences" />
      </MotionProvider>
    );
    expect(screen.getByText("Personal").style.opacity).toBe("1");
  });

  it("settles cleanly when revealed inside React <Activity>", async () => {
    MotionGlobalConfig.skipAnimations = false;
    const { rerender } = render(
      <MotionProvider>
        <Activity mode="hidden">
          <PageHead title="Personal" lede="Your preferences" />
        </Activity>
      </MotionProvider>
    );

    await act(async () => {
      rerender(
        <MotionProvider>
          <Activity mode="visible">
            <PageHead title="Personal" lede="Your preferences" />
          </Activity>
        </MotionProvider>
      );
    });

    await waitFor(
      () => expect(screen.getByText("Personal").style.opacity).toBe("1"),
      { timeout: 2000 }
    );
  });

  it("settles arrival state across Activity visible -> hidden -> visible cycle", async () => {
    function SettledProbe() {
      const settled = useArrivalSettled();
      return <span data-testid="settled">{String(settled)}</span>;
    }

    const { rerender } = render(
      <MotionProvider>
        <Activity mode="visible">
          <ArrivalRoot kind="load">
            <SettledProbe />
          </ArrivalRoot>
        </Activity>
      </MotionProvider>
    );

    await act(async () => {
      rerender(
        <MotionProvider>
          <Activity mode="hidden">
            <ArrivalRoot kind="load">
              <SettledProbe />
            </ArrivalRoot>
          </Activity>
        </MotionProvider>
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      rerender(
        <MotionProvider>
          <Activity mode="visible">
            <ArrivalRoot kind="load">
              <SettledProbe />
            </ArrivalRoot>
          </Activity>
        </MotionProvider>
      );
    });

    await waitFor(() =>
      expect(screen.getByTestId("settled").textContent).toBe("true")
    );
  });
});
