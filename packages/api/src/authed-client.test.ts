import { afterEach, describe, expect, it } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { uploadMultipart } from "./authed-client";

class FakeXMLHttpRequest {
  static last: FakeXMLHttpRequest | null = null;
  method = "";
  url = "";
  withCredentials = false;
  timeout = 0;
  status = 0;
  responseText = "";
  sentBody: FormData | null = null;
  aborted = false;
  upload: {
    onprogress:
      | ((event: {
          lengthComputable: boolean;
          loaded: number;
          total: number;
        }) => void)
      | null;
  } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;

  constructor() {
    FakeXMLHttpRequest.last = this;
  }

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  send(body: FormData) {
    this.sentBody = body;
  }

  abort() {
    this.aborted = true;
    this.onabort?.();
  }
}

afterEach(() => {
  FakeXMLHttpRequest.last = null;
  unstubAllGlobals();
});

const file = () => new File(["audio"], "demo.wav", { type: "audio/wav" });

describe("uploadMultipart", () => {
  it("reports progress and parses JSON on 2xx responses", async () => {
    stubGlobal("XMLHttpRequest", FakeXMLHttpRequest);
    const seen: number[] = [];

    const pending = uploadMultipart<{ id: number }>(
      "/api/assets",
      file(),
      { trackId: 42, ignored: undefined },
      (fraction) => seen.push(fraction)
    );

    const xhr = FakeXMLHttpRequest.last!;
    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe("/api/assets");
    expect(xhr.withCredentials).toBe(true);
    expect(xhr.sentBody?.get("trackId")).toBe("42");

    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
    xhr.status = 201;
    xhr.responseText = JSON.stringify({ id: 7 });
    xhr.onload?.();

    expect(await pending).toEqual({ id: 7 });
    expect(seen).toEqual([0.5]);
  });

  it("resolves on xhr.onabort, xhr.ontimeout, and AbortSignal cancellation", async () => {
    stubGlobal("XMLHttpRequest", FakeXMLHttpRequest);

    // Pre-aborted signal resolves immediately without sending.
    const preAborted = new AbortController();
    preAborted.abort();
    expect(
      await uploadMultipart("/api/assets", file(), {}, undefined, {
        signal: preAborted.signal,
      })
    ).toEqual({ error: "Upload cancelled" });
    expect(FakeXMLHttpRequest.last).toBeNull();

    // In-flight AbortSignal aborts the XHR and settles.
    const controller = new AbortController();
    const abortedUpload = uploadMultipart(
      "/api/assets",
      file(),
      {},
      undefined,
      { signal: controller.signal }
    );
    const abortXhr = FakeXMLHttpRequest.last!;
    controller.abort();
    expect(abortXhr.aborted).toBe(true);
    expect(await abortedUpload).toEqual({ error: "Upload cancelled" });

    // Timeout settles with timeout message.
    const timedOut = uploadMultipart("/api/assets", file(), {}, undefined, {
      timeoutMs: 5000,
    });
    const timeoutXhr = FakeXMLHttpRequest.last!;
    expect(timeoutXhr.timeout).toBe(5000);
    timeoutXhr.ontimeout?.();
    expect(await timedOut).toEqual({ error: "Upload timed out" });
  });

  it("requires non-empty trimmed error strings in JSON error envelopes", async () => {
    stubGlobal("XMLHttpRequest", FakeXMLHttpRequest);

    const blankEnvelope = uploadMultipart("/api/assets", file(), {});
    let xhr = FakeXMLHttpRequest.last!;
    xhr.status = 400;
    xhr.responseText = JSON.stringify({ error: "   " });
    xhr.onload?.();
    expect(await blankEnvelope).toEqual({
      error: JSON.stringify({ error: "   " }),
      status: 400,
    });

    const emptyBody = uploadMultipart("/api/assets", file(), {});
    xhr = FakeXMLHttpRequest.last!;
    xhr.status = 502;
    xhr.responseText = "   ";
    xhr.onload?.();
    expect(await emptyBody).toEqual({ error: "HTTP 502", status: 502 });

    const detailed = uploadMultipart("/api/assets", file(), {});
    xhr = FakeXMLHttpRequest.last!;
    xhr.status = 413;
    xhr.responseText = JSON.stringify({
      error: "File too large",
      code: "too_big",
      details: { maxBytes: 1024 },
    });
    xhr.onload?.();
    expect(await detailed).toEqual({
      error: "File too large",
      status: 413,
      code: "too_big",
      details: { maxBytes: 1024 },
    });
  });
});
