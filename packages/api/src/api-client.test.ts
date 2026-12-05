import { describe, expect, it } from "bun:test";
import { createFetchWithRetry, isTransientNetworkError } from "./api-client";

const ok = () => new Response("ok", { status: 200 });
const gatewayTimeout = () => new Response("gateway timeout", { status: 504 });

describe("createFetchWithRetry", () => {
  it("retries idempotent methods on 502/503/504/408 and transient network errors", async () => {
    for (const method of ["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]) {
      let calls = 0;
      const fetcher = createFetchWithRetry({
        maxRetries: 2,
        initialDelayMs: 1,
        fetch: async () => {
          calls += 1;
          return calls === 1 ? gatewayTimeout() : ok();
        },
      });

      const res = await fetcher("http://example.test/resource", { method });
      expect(res.status).toBe(200);
      expect(calls).toBe(2);
    }
  });

  it("never auto-retries POST or PATCH on 504 or transient network errors", async () => {
    for (const method of ["POST", "PATCH"]) {
      let statusCalls = 0;
      const statusFetcher = createFetchWithRetry({
        maxRetries: 3,
        initialDelayMs: 1,
        fetch: async () => {
          statusCalls += 1;
          return gatewayTimeout();
        },
      });

      const res = await statusFetcher("http://example.test/items", {
        method,
        body: JSON.stringify({ name: "Test" }),
      });
      expect(res.status).toBe(504);
      expect(statusCalls).toBe(1);

      let netCalls = 0;
      const netFetcher = createFetchWithRetry({
        maxRetries: 3,
        initialDelayMs: 1,
        fetch: async () => {
          netCalls += 1;
          throw new TypeError("fetch failed");
        },
      });

      await expect(
        netFetcher(
          new Request("http://example.test/items", {
            method,
            body: JSON.stringify({ name: "Test" }),
          })
        )
      ).rejects.toThrow("fetch failed");
      expect(netCalls).toBe(1);
    }
  });

  it("aborts immediately during retry backoff sleep when signal aborts", async () => {
    const controller = new AbortController();
    let calls = 0;
    let sleeping!: () => void;
    const retryStarted = new Promise<void>((resolve) => {
      sleeping = resolve;
    });

    const fetcher = createFetchWithRetry({
      maxRetries: 3,
      initialDelayMs: 60_000,
      maxDelayMs: 60_000,
      onRetry: () => sleeping(),
      fetch: async () => {
        calls += 1;
        return gatewayTimeout();
      },
    });

    const pending = fetcher("http://example.test/slow", {
      method: "GET",
      signal: controller.signal,
    });

    await retryStarted;
    controller.abort(new DOMException("cancelled", "AbortError"));

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toBe(1);
  });

  it("cancels failed response bodies before retrying on 503", async () => {
    let calls = 0;
    let cancelled = 0;
    const fetcher = createFetchWithRetry({
      maxRetries: 2,
      initialDelayMs: 1,
      fetch: async () => {
        calls += 1;
        if (calls === 1) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("unavailable"));
            },
            cancel() {
              cancelled += 1;
            },
          });
          return new Response(stream, { status: 503 });
        }
        return ok();
      },
    });

    const res = await fetcher("http://example.test/health");
    expect(res.status).toBe(200);
    expect(calls).toBe(2);
    expect(cancelled).toBe(1);
  });

  it("skips retries without TypeError when a Request body cannot be cloned", async () => {
    let calls = 0;
    const req = new Request("http://example.test/upload", {
      method: "PUT",
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("payload"));
          controller.close();
        },
      }),
    });
    // Lock the body reader so Request#clone() throws TypeError.
    const reader = req.body!.getReader();

    const fetcher = createFetchWithRetry({
      maxRetries: 2,
      initialDelayMs: 1,
      fetch: async () => {
        calls += 1;
        return new Response("service unavailable", { status: 503 });
      },
    });

    try {
      const res = await fetcher(req);
      expect(res.status).toBe(503);
      expect(calls).toBe(1);
    } finally {
      reader.releaseLock();
    }
  });

  it("replays buffered PUT Request bodies across retries and preserves init.method", async () => {
    const seenBodies: string[] = [];
    const seenMethods: string[] = [];
    let calls = 0;
    const fetcher = createFetchWithRetry({
      maxRetries: 2,
      initialDelayMs: 1,
      fetch: async (input, init) => {
        calls += 1;
        const req = input instanceof Request ? input : new Request(input, init);
        seenMethods.push(init?.method ?? req.method);
        seenBodies.push(await req.text());
        return calls === 1 ? new Response("retry", { status: 503 }) : ok();
      },
    });

    const req = new Request("http://example.test/resource", {
      method: "PUT",
      body: "hello-world",
    });
    const res = await fetcher(req);
    expect(res.status).toBe(200);
    expect(calls).toBe(2);
    expect(seenMethods).toEqual(["PUT", "PUT"]);
    expect(seenBodies).toEqual(["hello-world", "hello-world"]);
  });

  it("classifies transient socket failures by string code without hardcoded macOS errnos", () => {
    for (const code of ["EPIPE", "ECONNRESET", "ETIMEDOUT", "ECONNREFUSED"]) {
      const err = Object.assign(new Error("socket failed"), { code });
      expect(isTransientNetworkError(err)).toBe(true);
    }

    // Bare numeric errnos without a transient code/message must not be matched
    // (macOS -54/-60/-61 map to unrelated errnos on Linux).
    for (const errno of [-54, -60, -61]) {
      const err = Object.assign(new Error("unrelated syscall failure"), {
        errno,
      });
      expect(isTransientNetworkError(err)).toBe(false);
    }
  });
});
