import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { app } from "../app.js";
import { MAX_PAGE_SIZE } from "../db/queries/pagination.js";
import {
  VARIANT_WIDTHS,
  type VariantFormat,
  variantKey,
  type VariantWidth,
} from "../lib/images.js";
import { storedFilePath } from "../lib/storage.js";

const variantPath = (
  key: string,
  width: VariantWidth,
  format: VariantFormat = "webp"
) => storedFilePath(variantKey(key, width, format));
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";
import { settleJobs } from "../test/media.js";
import {
  baseUrl,
  fakeWav,
  onDiskPath,
  servedAt,
  setParentImage,
  setParentImageRequest,
  setupSuite,
  testImage,
  trustedOrigin,
} from "../test/fixtures.js";

const suite = setupSuite("Images");
const {
  owner,
  viewer,
  outsider,
  requireProject,
  request,
  requestAs,
  expectAccess,
  mkTrack,
  throwawayProject,
  uploadTypedAsset,
  uploadImage,
  uploadAvatar,
} = suite;

const asOwner = (path: string, init?: RequestInit) =>
  request("owner", path, init);
const asEditor = (path: string, init?: RequestInit) =>
  request("editor", path, init);

describe("images", () => {
  it("uploads project images (with resize job) vs avatars (none), lets any editor set/clear parent, and 404s unknown images", async () => {
    requireProject();
    const image = await uploadImage("test-image.jpeg");
    expect(image.name).toBe("test-image.jpeg");
    expect(existsSync(onDiskPath(image.assetPath))).toBe(true);
    expect(Number.isInteger(image.variantsJobId)).toBe(true);

    const avatar = await uploadAvatar("returns-no-variants-job.jpeg");
    expect(avatar.variantsJobId).toBeNull();

    const listPage = (await (
      await request("viewer", `/images/project/${suite.projectId}`)
    ).json()) as { rows: { id: number }[] };
    expect(listPage.rows.some((r) => r.id === image.id)).toBe(true);

    const trackId = await mkTrack("Image Track");
    expect(
      (
        await setParentImage(asEditor, {
          imageId: image.id,
          kind: "track",
          parentId: trackId,
          projectId: suite.projectId,
        })
      ).status
    ).toBe(200);
    expect(
      (
        await setParentImage(asOwner, {
          imageId: 99999999,
          kind: "track",
          parentId: trackId,
          projectId: suite.projectId,
        })
      ).status
    ).toBe(404);

    const clearParent = await request(
      "owner",
      `/images/parent/track/${trackId}`,
      { method: "DELETE" }
    );
    expect(clearParent.status).toBe(204);
  });

  describe("under the instance's upload policy", () => {
    afterEach(() => {
      restoreInstancePolicy();
    });

    const upload = async (type: string, name: string) => {
      const form = new FormData();
      form.append("file", new File([await testImage()], name, { type }));
      form.append("projectId", String(suite.projectId));
      return app.request(`${baseUrl}/images/upload`, {
        method: "POST",
        headers: { Cookie: owner.cookie, Origin: trustedOrigin },
        body: form,
      });
    };

    it("enforces allowed image types and max upload size from the live instance policy", async () => {
      requireProject();
      stubInstancePolicy({ limits: { imageTypes: ["image/png"] } });
      const badType = await upload("image/jpeg", "not-taken-here.jpeg");
      expect(badType.status).toBe(400);
      expect(await badType.json()).toMatchObject({
        code: "invalid_request",
        details: { issues: [{ path: ["file"], code: "invalid_value" }] },
      });

      const size = (await testImage()).byteLength;
      stubInstancePolicy({ limits: { maxUploadMb: (size - 1) / 1024 ** 2 } });
      const tooBig = await upload("image/jpeg", "too-big-here.jpeg");
      expect(tooBig.status).toBe(400);
      expect(await tooBig.json()).toMatchObject({
        details: { issues: [{ code: "too_big", maximum: size - 1 }] },
      });
    });
  });

  it("gates image endpoints by role", async () => {
    requireProject();
    const image = await uploadImage("gated-image.jpeg");
    const trackId = await mkTrack("Gated Image Track");

    await expectAccess("GET", `/images/project/${suite.projectId}`, {
      viewer: 200,
    });

    const { method, path, body } = setParentImageRequest({
      imageId: image.id,
      kind: "track",
      parentId: trackId,
      projectId: suite.projectId,
    });
    await expectAccess(method, path, { viewer: 403, editor: 200 }, body);

    await expectAccess("DELETE", `/images/parent/track/${trackId}`, {
      viewer: 403,
      editor: 204,
    });
  });

  it("rejects non-canonical and non-positive projectId values on upload and import without bypassing project auth", async () => {
    requireProject();
    const id = suite.projectId;
    const beforeList = (await (
      await request("viewer", `/images/project/${id}`)
    ).json()) as { rows: { id: number }[] };
    const beforeCount = beforeList.rows.length;

    const malformedUploadValues = [
      `+${id}`,
      `${id}.0`,
      `0x${id.toString(16)}`,
      "1e0",
      "0",
      "-1",
      "",
    ];

    for (const actor of [outsider, viewer]) {
      for (const badProjectId of malformedUploadValues) {
        const form = new FormData();
        form.append(
          "file",
          new File([await testImage()], "bypass.jpeg", { type: "image/jpeg" })
        );
        form.append("projectId", badProjectId);
        const res = await app.request(`${baseUrl}/images/upload`, {
          method: "POST",
          headers: { Cookie: actor.cookie, Origin: trustedOrigin },
          body: form,
        });
        expect(res.status).toBe(400);
      }
    }

    let outboundFetches = 0;
    const httpsSpy = spyOn(https, "request").mockImplementation((() => {
      outboundFetches += 1;
      throw new Error("should not fetch remote URL for invalid projectId");
    }) as unknown as typeof https.request);

    try {
      const malformedImportValues: unknown[] = [
        0,
        -1,
        1.5,
        `+${id}`,
        `${id}.0`,
        `0x${id.toString(16)}`,
        "",
      ];
      for (const actorName of ["outsider", "viewer"] as const) {
        for (const badProjectId of malformedImportValues) {
          const res = await request(actorName, "/images/import", {
            method: "POST",
            body: JSON.stringify({
              url: "https://1.1.1.1/should-never-fetch.jpg",
              projectId: badProjectId,
            }),
          });
          expect(res.status).toBe(400);
        }
      }
      expect(outboundFetches).toBe(0);
    } finally {
      httpsSpy.mockRestore();
    }

    const afterList = (await (
      await request("viewer", `/images/project/${id}`)
    ).json()) as { rows: { id: number }[] };
    expect(afterList.rows.length).toBe(beforeCount);
  });

  it("imports an image from a public URL into storage with palette and variants, gated by role", async () => {
    requireProject();
    const imgBytes = new Uint8Array(
      await sharp({
        create: {
          width: 48,
          height: 48,
          channels: 3,
          background: { r: 40, g: 120, b: 230 },
        },
      })
        .jpeg()
        .toBuffer()
    );

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "image/jpeg" });
      res.end(imgBytes);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    const { port } = server.address() as AddressInfo;

    const realHttpsRequest = https.request.bind(https);
    const httpsSpy = spyOn(https, "request").mockImplementation(((
      options: string | URL | https.RequestOptions,
      callback?: (res: http.IncomingMessage) => void
    ) => {
      if (
        typeof options === "object" &&
        options !== null &&
        !(options instanceof URL) &&
        options.hostname === "1.1.1.1"
      ) {
        return http.request(
          {
            hostname: "127.0.0.1",
            port,
            path: options.path,
            method: options.method,
            headers: options.headers,
            signal: options.signal,
            agent: false,
          },
          callback
        );
      }
      return realHttpsRequest(options as never, callback as never);
    }) as typeof https.request);

    try {
      const asViewer = await request("viewer", "/images/import", {
        method: "POST",
        body: JSON.stringify({
          url: "https://1.1.1.1/imported-cover.jpg",
          projectId: suite.projectId,
        }),
      });
      expect(asViewer.status).toBe(403);

      const privateUrl = await asEditor("/images/import", {
        method: "POST",
        body: JSON.stringify({
          url: "http://127.0.0.1/nope.jpg",
          projectId: suite.projectId,
        }),
      });
      expect(privateUrl.status).toBe(400);

      const imported = await asEditor("/images/import", {
        method: "POST",
        body: JSON.stringify({
          url: "https://1.1.1.1/imported-cover.jpg",
          projectId: suite.projectId,
        }),
      });
      expect(imported.status).toBe(201);
      const image = (await imported.json()) as {
        id: number;
        name: string;
        assetPath: string;
        accentHue: number | null;
        accentChroma: number | null;
        variantsJobId: number | null;
      };
      expect(image.name).toBe("imported-cover.jpg");
      expect(existsSync(onDiskPath(image.assetPath))).toBe(true);
      expect(image.accentHue).not.toBeNull();
      expect(image.accentChroma).not.toBeNull();
      expect(Number.isInteger(image.variantsJobId)).toBe(true);
    } finally {
      httpsSpy.mockRestore();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("image variants", () => {
  it("serves cached webp/png resizes with distinct ETags, honours If-None-Match, and rejects invalid widths/formats", async () => {
    requireProject();
    const image = await uploadImage("resize-me.jpeg");
    const staticPath = servedAt(image.assetPath);
    const auth = { Cookie: owner.cookie };

    const original = await app.request(staticPath, { headers: auth });
    const webp = await app.request(`${staticPath}?w=256`, { headers: auth });
    expect(webp.status).toBe(200);
    expect(webp.headers.get("content-type")).toBe("image/webp");
    expect(webp.headers.get("cache-control")).toBe(
      "private, max-age=31536000, immutable"
    );
    expect(webp.headers.get("x-content-type-options")).toBe("nosniff");
    const webpTag = webp.headers.get("etag")!;
    expect(webpTag).toMatch(/^"image-\d+-\d+-w256-webp"$/);
    expect(webpTag).not.toBe(original.headers.get("etag"));
    const bytes = await webp.arrayBuffer();
    expect(Buffer.from(bytes.slice(8, 12)).toString()).toBe("WEBP");

    // Cached file is not rewritten on repeat, and matching ETag answers 304.
    const cached = variantPath(image.assetPath, 256);
    const { mtimeMs } = await stat(cached);
    const repeat = await app.request(`${staticPath}?w=256`, {
      headers: { ...auth, "If-None-Match": webpTag },
    });
    expect(repeat.status).toBe(304);
    expect((await stat(cached)).mtimeMs).toBe(mtimeMs);

    // Format negotiation + rejection of unsupported widths/formats/non-images.
    const png = await app.request(`${staticPath}?w=64&format=png`, {
      headers: auth,
    });
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(png.headers.get("etag")).not.toBe(webpTag);
    expect(
      (await sharp(Buffer.from(await png.arrayBuffer())).metadata()).format
    ).toBe("png");

    expect(
      (await app.request(`${staticPath}?w=64&format=avif`, { headers: auth }))
        .status
    ).toBe(400);
    expect(
      (await app.request(`${staticPath}?w=300`, { headers: auth })).status
    ).toBe(400);
    const audioAsset = await uploadTypedAsset("song.wav", "audio/wav", fakeWav);
    expect(
      (
        await app.request(`${servedAt(audioAsset.assetPath)}?w=64`, {
          headers: auth,
        })
      ).status
    ).toBe(400);
  });

  it("gates variants on membership and refuses direct access to cached variant files", async () => {
    requireProject();
    const image = await uploadImage("still-private.jpeg");
    const staticPath = `${servedAt(image.assetPath)}?w=64`;

    expect((await app.request(staticPath)).status).toBe(401);
    expect(
      (await app.request(staticPath, { headers: { Cookie: outsider.cookie } }))
        .status
    ).toBe(403);
    const member = await app.request(staticPath, {
      headers: { Cookie: viewer.cookie },
    });
    expect(member.status).toBe(200);
    await member.arrayBuffer();

    const direct = await app.request(
      servedAt(variantPath(image.assetPath, 64).replace("./static/", "")),
      { headers: { Cookie: owner.cookie } }
    );
    expect(direct.status).toBe(404);
  });

  it("pre-generates every width on upload and deletes variants when the project is deleted", async () => {
    requireProject();
    const created = await request("owner", "/projects", {
      method: "POST",
      body: JSON.stringify({
        name: `Variant Project ${Date.now()}`,
        links: [],
      }),
    });
    expect(created.status).toBe(201);
    const doomedId = (await created.json()).id as number;

    const form = new FormData();
    form.append(
      "file",
      new File([await testImage()], "variants-go-too.jpeg", {
        type: "image/jpeg",
      })
    );
    form.append("projectId", String(doomedId));
    const uploaded = await app.request(`${baseUrl}/images/upload`, {
      method: "POST",
      headers: { Cookie: owner.cookie, Origin: trustedOrigin },
      body: form,
    });
    expect(uploaded.status).toBe(201);
    const image = (await uploaded.json()) as {
      assetPath: string;
      variantsJobId: number;
    };

    await settleJobs([image.variantsJobId]);
    const cached = VARIANT_WIDTHS.map((width) =>
      variantPath(image.assetPath, width)
    );
    expect(cached.every(existsSync)).toBe(true);

    expect(
      (await request("owner", `/projects/${doomedId}`, { method: "DELETE" })).ok
    ).toBe(true);
    expect(cached.some(existsSync)).toBe(false);
  });
});

type ImagesPage = {
  rows: { id: number }[];
  rowCount: number;
  page: number;
  pageSize: number;
};

describe("paged project listing", () => {
  it("pages a project's images, clamps oversized pageSize, and rejects page 0", async () => {
    const paging = await throwawayProject("Paging");

    async function upload(name: string) {
      const form = new FormData();
      form.append(
        "file",
        new File([await testImage()], name, { type: "image/jpeg" })
      );
      form.append("projectId", String(paging.id));
      const res = await app.request(`${baseUrl}/images/upload`, {
        method: "POST",
        headers: { Cookie: paging.owner.cookie, Origin: trustedOrigin },
        body: form,
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { id: number }).id;
    }

    const ids: number[] = [];
    for (let i = 0; i < 3; i++) {
      ids.push(await upload(`paging-set-${i}.jpeg`));
    }

    const firstPage = (await (
      await requestAs(paging.owner, `/images/project/${paging.id}?pageSize=2`)
    ).json()) as ImagesPage;
    expect(firstPage.rowCount).toBe(3);
    expect(firstPage.rows.map((r) => r.id)).toEqual(ids.slice(0, 2));

    const secondPage = (await (
      await requestAs(
        paging.owner,
        `/images/project/${paging.id}?page=2&pageSize=2`
      )
    ).json()) as ImagesPage;
    expect(secondPage.rows.map((r) => r.id)).toEqual(ids.slice(2));

    const tooLargePage = (await (
      await requestAs(paging.owner, `/images/project/${paging.id}?pageSize=500`)
    ).json()) as ImagesPage;
    expect(tooLargePage.pageSize).toBe(MAX_PAGE_SIZE);

    expect(
      (await requestAs(paging.owner, `/images/project/${paging.id}?page=0`))
        .status
    ).toBe(400);
  });
});
