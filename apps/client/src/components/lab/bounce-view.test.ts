import { describe, expect, test } from "bun:test";

import { bounceView } from "@/components/lab/bounce-view";

describe("bounceView", () => {
  test("tracks render progress and holds the full print through encoding and download", () => {
    expect(bounceView(null)).toMatchObject({
      printed: 0,
      running: null,
      canUpload: false,
    });
    expect(bounceView({ phase: "rendering", fraction: 0.42 })).toMatchObject({
      caption: "Rendering 42%",
      printed: 0.42,
      running: "bounce",
      canUpload: false,
    });
    expect(bounceView({ phase: "encoding" })).toMatchObject({
      printed: 1,
      running: "bounce",
      canUpload: false,
    });
    expect(
      bounceView({
        phase: "downloaded",
        name: "nightdrive lab.flac",
        canUpload: true,
      })
    ).toMatchObject({
      printed: 1,
      running: null,
      downloadedName: "nightdrive lab.flac",
      uploadedName: null,
      canUpload: true,
    });
    expect(
      bounceView({
        phase: "downloaded",
        name: "nightdrive lab.flac",
        canUpload: false,
      })
    ).toMatchObject({
      printed: 1,
      canUpload: false,
    });
  });

  test("holds the print during opt-in upload and transitions to uploaded attachment", () => {
    expect(bounceView({ phase: "uploading", fraction: 0.5 })).toMatchObject({
      caption: "Uploading 50%",
      printed: 1,
      running: "upload",
      canUpload: true,
    });
    expect(
      bounceView({
        phase: "done",
        assetId: 9,
        name: "nightdrive lab.flac",
        version: 5,
      })
    ).toMatchObject({
      caption: "Added as a version",
      uploadedName: "v5 nightdrive lab.flac",
    });
    expect(
      bounceView({
        phase: "done",
        assetId: 9,
        name: "nightdrive lab.flac",
        version: null,
      })
    ).toMatchObject({
      caption: "Added as an attachment",
      printed: 1,
      running: null,
      downloadedName: null,
      uploadedName: "nightdrive lab.flac",
      canUpload: false,
    });
  });

  test("clears the print on render failure and keeps print + Upload on upload failure", () => {
    expect(
      bounceView({ phase: "failed", reason: "Not enough memory" })
    ).toMatchObject({
      caption: "Not enough memory",
      printed: 0,
      failed: true,
      running: null,
      canUpload: false,
    });
    expect(
      bounceView({
        phase: "failed",
        reason: "Too long to upload",
        canUpload: true,
      })
    ).toMatchObject({
      caption: "Too long to upload",
      printed: 1,
      failed: true,
      running: null,
      canUpload: true,
    });
  });

  test("warns when idle and bypassed, and keeps active phase captions otherwise", () => {
    expect(bounceView(null, false)).toMatchObject({
      caption: "What you hear now, as a file",
      warning: false,
    });
    expect(bounceView(null, true)).toMatchObject({
      caption: "The Lab is off. Turn it on to download with its effects.",
      printed: 0,
      failed: false,
      warning: true,
      running: null,
      canUpload: false,
    });
    expect(
      bounceView({ phase: "rendering", fraction: 0.25 }, true)
    ).toMatchObject({
      caption: "Rendering 25%",
      warning: false,
      running: "bounce",
    });
  });
});
