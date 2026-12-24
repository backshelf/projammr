import { describe, expect, it } from "bun:test";
import { applyMutation, defineMutation, onInvalidated } from "./mutation";

const fakeRouter = () => {
  let calls = 0;
  return {
    refresh: () => calls++,
    get calls() {
      return calls;
    },
  };
};

describe("applyMutation", () => {
  it("applies route invalidation only on success", async () => {
    const router = fakeRouter();
    const succeeding = defineMutation(
      async () => ({ ok: true }) as const,
      ["route"]
    );

    await applyMutation(succeeding, router);
    expect(router.calls).toBe(1);

    const failing = defineMutation(async () => ({ error: "nope" }), ["route"]);

    await applyMutation(failing, router);
    expect(router.calls).toBe(1);
  });

  it("notifies subscribers of a store key and stops after unsubscribe", async () => {
    const router = fakeRouter();
    let notified = 0;
    const unsubscribe = onInvalidated("collection-tracks", () => notified++);

    const mutation = defineMutation(
      async () => ({ ok: true }) as const,
      ["collection-tracks"]
    );

    await applyMutation(mutation, router);
    expect(notified).toBe(1);
    expect(router.calls).toBe(0);

    unsubscribe();
    await applyMutation(mutation, router);
    expect(notified).toBe(1);
  });

  it("an empty invalidates list refreshes nothing", async () => {
    const router = fakeRouter();
    let notified = 0;
    const unsubscribe = onInvalidated("collection-tracks", () => notified++);

    const mutation = defineMutation(async () => ({ ok: true }) as const, []);

    await applyMutation(mutation, router);
    expect(router.calls).toBe(0);
    expect(notified).toBe(0);
    unsubscribe();
  });

  it("notifies status-rollup listeners immediately and coalesces rapid edits into one debounced refresh", async () => {
    const router = fakeRouter();
    let notified = 0;
    const unsubscribe = onInvalidated("status-rollup", () => notified++);

    const mutation = defineMutation(
      async () => ({ ok: true }) as const,
      ["status-rollup"]
    );

    await applyMutation(mutation, router, { rollupDebounceMs: 25 });
    await applyMutation(mutation, router, { rollupDebounceMs: 25 });
    await applyMutation(mutation, router, { rollupDebounceMs: 25 });

    // Scoped listeners fire immediately, while router.refresh is deferred.
    expect(notified).toBe(3);
    expect(router.calls).toBe(0);

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(router.calls).toBe(1);
    unsubscribe();
  });

  it("cancels a pending status-rollup refresh when an immediate route invalidation runs", async () => {
    const router = fakeRouter();
    const rollup = defineMutation(
      async () => ({ ok: true }) as const,
      ["status-rollup"]
    );
    const route = defineMutation(
      async () => ({ ok: true }) as const,
      ["route"]
    );

    await applyMutation(rollup, router, { rollupDebounceMs: 25 });
    expect(router.calls).toBe(0);

    await applyMutation(route, router);
    expect(router.calls).toBe(1);

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(router.calls).toBe(1);
  });

  it("coalesces rapid route-coalesced mutations into one debounced refresh and skips refresh on ActionError", async () => {
    const router = fakeRouter();
    const okMutation = defineMutation(
      async () => ({ ok: true }) as const,
      ["route-coalesced"]
    );
    const errMutation = defineMutation(
      async () => ({ error: "failed" }),
      ["route-coalesced"]
    );

    await applyMutation(okMutation, router, { routeDebounceMs: 25 });
    await applyMutation(okMutation, router, { routeDebounceMs: 25 });
    await applyMutation(okMutation, router, { routeDebounceMs: 25 });
    expect(router.calls).toBe(0);

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(router.calls).toBe(1);

    await applyMutation(errMutation, router, { routeDebounceMs: 25 });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(router.calls).toBe(1);
  });

  it("cancels a pending route-coalesced refresh when an immediate route invalidation runs", async () => {
    const router = fakeRouter();
    const coalesced = defineMutation(
      async () => ({ ok: true }) as const,
      ["route-coalesced"]
    );
    const route = defineMutation(
      async () => ({ ok: true }) as const,
      ["route"]
    );

    await applyMutation(coalesced, router, { routeDebounceMs: 25 });
    expect(router.calls).toBe(0);

    await applyMutation(route, router);
    expect(router.calls).toBe(1);

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(router.calls).toBe(1);
  });
});
