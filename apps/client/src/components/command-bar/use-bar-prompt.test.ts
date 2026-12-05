import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { ActionContext } from "@/components/commands/types";

mock.module("server-only", () => ({}));

const { useBarPrompt } =
  await import("@/components/command-bar/use-bar-prompt");

afterEach(cleanup);

function makeCtx(overrides: Partial<ActionContext> = {}): ActionContext {
  return {
    projectId: null,
    route: { kind: "not-found" },
    setTheme: mock(),
    ...overrides,
  } as unknown as ActionContext;
}

function setup(
  value: string,
  {
    ctx = makeCtx(),
    aliases = {},
  }: { ctx?: ActionContext; aliases?: Record<string, string> } = {}
) {
  const setValue = mock();
  const close = mock();
  const hook = renderHook(() =>
    useBarPrompt({ value, setValue, close, ctx, aliases })
  );
  return { ...hook, setValue, close };
}

describe("useBarPrompt", () => {
  it("resolves rows for a complete prefix or alias and executes the chosen row", () => {
    const ctx = makeCtx();
    const direct = setup("theme dark", { ctx });
    expect(direct.result.current.suggestions.map((s) => s.label)).toEqual([
      "Dark",
    ]);

    const viaAlias = setup("t dark", { ctx, aliases: { t: "theme" } });
    expect(viaAlias.result.current.suggestions.map((s) => s.label)).toEqual([
      "Dark",
    ]);

    act(() => direct.result.current.suggestions[0]!.run());
    expect(ctx.setTheme).toHaveBeenCalledWith("dark");
  });

  it("offers available partial prefix matches and omits unavailable commands", () => {
    expect(setup("the").result.current.suggestions.map((s) => s.id)).toEqual([
      "theme",
    ]);
    expect(
      setup("pla").result.current.suggestions.map((s) => s.id)
    ).not.toContain("play");
    expect(setup("play low").result.current.suggestions).toEqual([]);
  });

  it("keeps the prompt open when completing a command name, and closes it after running a row", () => {
    const partial = setup("the");
    act(() => {
      partial.result.current.suggestions[0]!.run();
      partial.result.current.onClose();
    });
    expect(partial.setValue).toHaveBeenCalledWith("theme ");
    expect(partial.close).not.toHaveBeenCalled();

    const complete = setup("theme dark");
    act(() => {
      complete.result.current.suggestions[0]!.run();
      complete.result.current.onClose();
    });
    expect(complete.close).toHaveBeenCalledTimes(1);
  });

  it("keeps onClose and suggestions referentially stable across unchanged re-renders", () => {
    const ctx = makeCtx();
    const aliases = {};
    const setValue = mock();
    const close = mock();
    const { result, rerender } = renderHook(
      ({ value }) => useBarPrompt({ value, setValue, close, ctx, aliases }),
      { initialProps: { value: "the" } }
    );
    const firstSuggestions = result.current.suggestions;
    const firstOnClose = result.current.onClose;

    rerender({ value: "the" });

    expect(result.current.suggestions).toBe(firstSuggestions);
    expect(result.current.onClose).toBe(firstOnClose);
  });
});
