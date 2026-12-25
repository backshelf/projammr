import {
  FormatProvider,
  Formatted,
  useFormat,
} from "@workspace/ui/components/format-provider";
import {
  DEFAULT_FORMAT_PREFS,
  type FormatPrefs,
  runtimeZone,
} from "@workspace/ui/lib/formatters";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

afterEach(cleanup);

const ELSEWHERE = runtimeZone() === "Asia/Tokyo" ? "UTC" : "Asia/Tokyo";

function Zone() {
  return <p data-testid="zone">{useFormat().timeZone}</p>;
}

const provided = (prefs: FormatPrefs = DEFAULT_FORMAT_PREFS) => (
  <FormatProvider prefs={prefs} zone={ELSEWHERE} renderedAt={0}>
    <Zone />
  </FormatProvider>
);

describe("FormatProvider", () => {
  it("hydrates cleanly in the server zone before switching to the runtime zone", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(provided());
    expect(container.textContent).toBe(ELSEWHERE);

    document.body.append(container);
    const onRecoverableError = mock();
    const root = await act(async () =>
      hydrateRoot(container, provided(), { onRecoverableError })
    );

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.textContent).toBe(runtimeZone());
    await act(async () => root.unmount());
    container.remove();
  });

  it("hydrates a relative time as the server counted it, then counts from the browser's clock", async () => {
    const renderedAt = Date.now() - 90_000;
    const written = new Date(renderedAt - 5 * 60_000);
    const Ago = () => <p>{useFormat().relative(written)}</p>;
    const page = (
      <FormatProvider
        prefs={DEFAULT_FORMAT_PREFS}
        zone={runtimeZone()}
        renderedAt={renderedAt}
      >
        <Ago />
      </FormatProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(page);
    expect(container.textContent).toBe("5 minutes ago");

    const onRecoverableError = mock();
    const root = await act(async () =>
      hydrateRoot(container, page, { onRecoverableError })
    );

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.textContent).toBe("7 minutes ago");
    await act(async () => root.unmount());
  });

  it("prefers explicit prefs.timeZone and exposes formatters through Formatted", () => {
    render(
      <FormatProvider
        prefs={{
          ...DEFAULT_FORMAT_PREFS,
          timeZone: "America/Denver",
          keyNotation: "camelot",
        }}
        zone={ELSEWHERE}
        renderedAt={0}
      >
        <Zone />
        <Formatted>{(format) => <p>{format.key("A", "minor")}</p>}</Formatted>
      </FormatProvider>
    );

    expect(screen.getByTestId("zone").textContent).toBe("America/Denver");
    expect(screen.getByText("8A")).toBeDefined();
  });

  it("falls back to default runtime zone without a provider", () => {
    render(<Zone />);
    expect(screen.getByTestId("zone").textContent).toBe(runtimeZone());
  });
});
