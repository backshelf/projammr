import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { useReducedMotion } from "@workspace/ui/lib/motion";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import {
  MotionConfigContext,
  useReducedMotion as useSystemReducedMotion,
} from "motion/react";
import { use } from "react";

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-motion");
});

function Probe() {
  const { reducedMotion } = use(MotionConfigContext);
  const reduced = useReducedMotion();
  const system = useSystemReducedMotion();
  return (
    <output
      data-testid={"probe"}
      data-config={reducedMotion}
      data-reduced={String(reduced)}
      data-system={String(system)}
    />
  );
}

const renderProbe = () => {
  render(
    <MotionProvider>
      <Probe />
    </MotionProvider>
  );
  return screen.getByTestId("probe");
};

describe("MotionProvider", () => {
  it("resolves system/absent/unknown data-motion to OS preference and live-updates on reduce/full changes", async () => {
    document.documentElement.dataset.motion = "invalid";
    const probe = renderProbe();
    expect(probe.dataset.config).toBe("user");
    expect(probe.dataset.reduced).toBe(probe.dataset.system);

    act(() => {
      document.documentElement.dataset.motion = "reduce";
    });
    await waitFor(() => expect(probe.dataset.config).toBe("always"));
    expect(probe.dataset.reduced).toBe("true");

    act(() => {
      document.documentElement.dataset.motion = "full";
    });
    await waitFor(() => expect(probe.dataset.config).toBe("never"));
    expect(probe.dataset.reduced).toBe("false");

    act(() => {
      document.documentElement.removeAttribute("data-motion");
    });
    await waitFor(() => expect(probe.dataset.config).toBe("user"));
  });
});
