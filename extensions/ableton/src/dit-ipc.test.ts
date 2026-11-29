import assert from "node:assert/strict";
import { Duplex } from "node:stream";
import { describe, it } from "node:test";
import { DitIpcClient, type ConnectSocket } from "./dit-ipc.js";

function mockConnect(
  handler: (
    request: Record<string, unknown>,
    write: (frame: Record<string, unknown>) => void
  ) => void
): ConnectSocket {
  return () => {
    let incoming = "";
    const stream = new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        incoming += chunk.toString("utf8");
        const idx = incoming.indexOf("\n");
        if (idx !== -1) {
          const req = JSON.parse(incoming.slice(0, idx)) as Record<
            string,
            unknown
          >;
          incoming = incoming.slice(idx + 1);
          queueMicrotask(() => {
            handler(req, (frame) => {
              stream.push(`${JSON.stringify(frame)}\n`);
            });
          });
        }
        callback();
      },
    });
    return stream;
  };
}

describe("DitIpcClient", () => {
  it("handles ping, showPanel, and streaming run frames", async () => {
    const stderrLines: string[] = [];
    const seenRequests: Record<string, unknown>[] = [];
    const client = new DitIpcClient(
      "/mock/dit.sock",
      mockConnect((req, write) => {
        seenRequests.push(req);
        const id = req.id as number;
        if (req.op === "ping" || req.op === "show-panel") {
          write({ id, ok: true });
          return;
        }
        write({ id, stream: "stderr", text: "pushing…\n" });
        write({
          id,
          done: {
            stdout: JSON.stringify({ id: "deadbeef", message: "chorus" }),
            code: 0,
            refusal: null,
          },
        });
      })
    );

    assert.equal(await client.ping(), true);
    await client.showPanel();
    const committed = await client.commit("/tmp/Project", {
      message: "chorus",
      onStderr: (line) => stderrLines.push(line),
    });

    assert.equal(committed.id, "deadbeef");
    assert.equal(committed.message, "chorus");
    assert.deepEqual(stderrLines, ["pushing…\n"]);
    assert.deepEqual(seenRequests[2]?.argv, [
      "commit",
      "--json",
      "-m",
      "chorus",
    ]);
  });

  it("resolves activeSet, commentTarget, listComments, and addComment over dit.sock", async () => {
    const seenArgvs: string[][] = [];
    const client = new DitIpcClient(
      "/mock/dit.sock",
      mockConnect((req, write) => {
        const id = req.id as number;
        const argv = req.argv as string[];
        seenArgvs.push(argv);
        if (argv[0] === "active-set") {
          write({
            id,
            done: {
              stdout: JSON.stringify({
                found: true,
                projectRoot: "/music/Song Project",
                setPath: "/music/Song Project/Song.als",
                setFile: "Song.als",
                hasDit: true,
                instance: "https://projammr.example",
                hubRepoId: 7,
                ditSetId: "abc123",
                sessionId: 42,
                signedIn: true,
              }),
              code: 0,
              refusal: null,
            },
          });
          return;
        }
        if (argv[0] === "comments" && argv[1] === "target") {
          write({
            id,
            done: {
              stdout: JSON.stringify({
                targetType: "track_audio",
                targetId: 102,
                label: "Song · Audio v2",
              }),
              code: 0,
              refusal: null,
            },
          });
          return;
        }
        if (argv[0] === "comments" && argv[1] === "list") {
          write({
            id,
            done: {
              stdout: JSON.stringify({
                target: {
                  targetType: "track_audio",
                  targetId: 102,
                  label: "Song · Audio v2",
                },
                comments: [
                  {
                    id: 9,
                    content: "snare hot",
                    positionMs: 4000,
                    resolvedAt: null,
                    user: { name: "Spence" },
                  },
                ],
              }),
              code: 0,
              refusal: null,
            },
          });
          return;
        }
        if (argv[0] === "comments" && argv[1] === "add") {
          write({
            id,
            done: {
              stdout: JSON.stringify({
                id: 10,
                content: "tuck hat",
                positionMs: 8000,
                resolvedAt: null,
                user: { name: "Spence" },
              }),
              code: 0,
              refusal: null,
            },
          });
        }
      })
    );

    const active = await client.activeSet([
      "/music/Song Project/Samples/kick.wav",
      "/music/Song Project/Samples/kick.wav",
    ]);
    assert.equal(active.found, true);
    assert.equal(active.sessionId, 42);
    assert.deepEqual(seenArgvs[0], [
      "active-set",
      "--json",
      "--sample",
      "/music/Song Project/Samples/kick.wav",
    ]);

    const target = await client.commentTarget(42);
    assert.equal(target.targetId, 102);

    const listed = await client.listComments(42);
    assert.equal(listed.comments.length, 1);

    const created = await client.addComment({
      targetType: "track_audio",
      targetId: 102,
      content: "tuck hat",
      positionMs: 8000,
    });
    assert.equal(created.id, 10);
    assert.deepEqual(seenArgvs[3], [
      "comments",
      "add",
      "--json",
      "--target-type",
      "track_audio",
      "--target-id",
      "102",
      "--content",
      "tuck hat",
      "--position-ms",
      "8000",
    ]);
  });

  it("turns unrecognized subcommand errors into an update prompt", async () => {
    const client = new DitIpcClient(
      "/mock/dit.sock",
      mockConnect((req, write) => {
        write({
          id: req.id as number,
          done: {
            stdout: "",
            code: 2,
            refusal: "error: unrecognized subcommand 'active-set'",
          },
        });
      })
    );

    await assert.rejects(
      () => client.activeSet(),
      /Update and relaunch the dit menu bar app/
    );
  });

  it("reports not running when socket is missing", async () => {
    const client = new DitIpcClient("/mock/missing.sock", () => {
      const stream = new Duplex({
        read() {},
        write(_c, _e, cb) {
          cb();
        },
      });
      queueMicrotask(() => {
        const err = new Error("ENOENT") as NodeJS.ErrnoException;
        err.code = "ENOENT";
        stream.destroy(err);
      });
      return stream;
    });
    assert.equal(await client.ping(), false);
    await assert.rejects(() => client.showPanel(), /isn't running/);
  });
});
