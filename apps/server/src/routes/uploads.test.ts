import { afterEach, describe, expect, it } from "bun:test";
import { DEFAULT_INSTANCE_POLICY } from "../lib/instance-policy.js";
import { setupSuite } from "../test/fixtures.js";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";

const { request } = setupSuite("Uploads");

describe("GET /uploads/limits", () => {
  afterEach(() => {
    restoreInstancePolicy();
  });

  it("rejects anonymous callers and answers with the live upload policy in force", async () => {
    expect((await request("anonymous", "/uploads/limits")).status).toBe(401);

    const baseline = await request("viewer", "/uploads/limits");
    expect(baseline.status).toBe(200);
    expect(await baseline.json()).toEqual({
      maxBytes: DEFAULT_INSTANCE_POLICY.limits.maxUploadMb * 1024 * 1024,
      audioTypes: DEFAULT_INSTANCE_POLICY.limits.audioTypes,
      imageTypes: DEFAULT_INSTANCE_POLICY.limits.imageTypes,
      pushSamplesEverywhere:
        DEFAULT_INSTANCE_POLICY.limits.pushSamplesEverywhere,
    });

    stubInstancePolicy({
      limits: {
        maxUploadMb: 40,
        audioTypes: [".wav", ".flac"],
        imageTypes: ["image/png"],
      },
    });
    expect(await (await request("viewer", "/uploads/limits")).json()).toEqual({
      maxBytes: 40 * 1024 * 1024,
      audioTypes: [".wav", ".flac"],
      imageTypes: ["image/png"],
      pushSamplesEverywhere: false,
    });
  });
});
