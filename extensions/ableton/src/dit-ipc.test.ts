import assert from "node:assert/strict";
import { Duplex } from "node:stream";
import { describe, it } from "node:test";
import {
  defaultSocketPath,
  DitIpcClient,
  windowsPipeName,
  type ConnectSocket,
} from "./dit-ipc.js";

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

  it("falls back from USER to USERNAME in IPC env payloads", async () => {
    const seenEnvs: Array<Record<string, string>> = [];
    const runWithEnv = async (env: NodeJS.ProcessEnv) => {
      const prevUser = process.env.USER;
      const prevUsername = process.env.USERNAME;
      const prevAuthor = process.env.DIT_AUTHOR;
      const prevMachine = process.env.DIT_MACHINE;
      try {
        delete process.env.USER;
        delete process.env.USERNAME;
        delete process.env.DIT_AUTHOR;
        delete process.env.DIT_MACHINE;
        Object.assign(process.env, env);
        const client = new DitIpcClient(
          "/mock/dit.sock",
          mockConnect((req, write) => {
            seenEnvs.push(req.env as Record<string, string>);
            write({
              id: req.id as number,
              done: { stdout: "{}", code: 0, refusal: null },
            });
          })
        );
        await client.run("/", ["status"]);
      } finally {
        if (prevUser === undefined) delete process.env.USER;
        else process.env.USER = prevUser;
        if (prevUsername === undefined) delete process.env.USERNAME;
        else process.env.USERNAME = prevUsername;
        if (prevAuthor === undefined) delete process.env.DIT_AUTHOR;
        else process.env.DIT_AUTHOR = prevAuthor;
        if (prevMachine === undefined) delete process.env.DIT_MACHINE;
        else process.env.DIT_MACHINE = prevMachine;
      }
    };

    await runWithEnv({ USERNAME: "winuser" });
    await runWithEnv({ USER: "", USERNAME: "winuser" });
    await runWithEnv({ USER: "unixuser", USERNAME: "winuser" });

    assert.deepEqual(seenEnvs, [
      { USER: "winuser" },
      { USER: "winuser" },
      { USER: "unixuser" },
    ]);
  });

  it("decodes multi-byte UTF-8 IPC frames split across chunk boundaries", async () => {
    const client = new DitIpcClient("/mock/dit.sock", () => {
      const stream = new Duplex({
        read() {},
        write(chunk, _encoding, callback) {
          const req = JSON.parse(chunk.toString("utf8").trim()) as {
            id: number;
          };
          const payload = Buffer.from(
            `${JSON.stringify({
              id: req.id,
              done: {
                stdout: JSON.stringify({
                  id: "utf8ok",
                  message: "pushing… café 🎹",
                }),
                code: 0,
                refusal: null,
              },
            })}\n`,
            "utf8"
          );
          const emojiByte = payload.indexOf(Buffer.from("🎹", "utf8"));
          assert.ok(emojiByte > 0);
          queueMicrotask(() => {
            // Split directly inside the 4-byte UTF-8 emoji sequence.
            stream.push(payload.subarray(0, emojiByte + 2));
            queueMicrotask(() => {
              stream.push(payload.subarray(emojiByte + 2));
            });
          });
          callback();
        },
      });
      return stream;
    });

    const committed = await client.commit("/tmp/Project", {
      message: "test",
    });
    assert.equal(committed.message, "pushing… café 🎹");
  });

  it("rejects immediately on malformed JSON IPC frames instead of silently skipping them", async () => {
    const client = new DitIpcClient("/mock/dit.sock", () => {
      const stream = new Duplex({
        read() {},
        write(_chunk, _encoding, callback) {
          queueMicrotask(() => {
            stream.push("{not valid json\n");
          });
          callback();
        },
      });
      return stream;
    });

    await assert.rejects(
      () => client.run("/", ["status"], { timeoutMs: 250 }),
      /malformed/i
    );
  });
});

describe("defaultSocketPath", () => {
  const ALICE_APPDATA_PIPE =
    "\\\\.\\pipe\\dit-544a96e3ca9043ad2f8c9f9285ff817d";
  const CUSTOM_WIN_PIPE = "\\\\.\\pipe\\dit-5f27f86bab9d288daa8361432f656395";

  it("resolves macOS paths and respects DIT_CONFIG_DIR and DIT_SOCK", () => {
    assert.equal(
      defaultSocketPath("/Users/alice", "darwin", {}),
      "/Users/alice/Library/Application Support/dit/dit.sock"
    );
    assert.equal(
      defaultSocketPath("/Users/alice", "darwin", {
        DIT_CONFIG_DIR: "/tmp/custom-dit",
      }),
      "/tmp/custom-dit/dit.sock"
    );
    assert.equal(
      defaultSocketPath("/Users/alice", "darwin", {
        DIT_CONFIG_DIR: "/tmp/custom-dit",
        DIT_SOCK: "/tmp/override.sock",
      }),
      "/tmp/override.sock"
    );
  });

  it("resolves Linux paths using XDG_CONFIG_HOME and DIT_CONFIG_DIR", () => {
    assert.equal(
      defaultSocketPath("/home/alice", "linux", {}),
      "/home/alice/.config/dit/dit.sock"
    );
    assert.equal(
      defaultSocketPath("/home/alice", "linux", {
        XDG_CONFIG_HOME: "/xdg",
      }),
      "/xdg/dit/dit.sock"
    );
    assert.equal(
      defaultSocketPath("/home/alice", "linux", {
        XDG_CONFIG_HOME: "/xdg",
        DIT_CONFIG_DIR: "/srv/dit",
      }),
      "/srv/dit/dit.sock"
    );
  });

  it("derives deterministic Windows named pipes matching dit-ipc golden vectors", () => {
    assert.equal(
      defaultSocketPath("C:\\Users\\Alice", "win32", {
        APPDATA: "C:\\Users\\Alice\\AppData\\Roaming",
      }),
      ALICE_APPDATA_PIPE
    );
    // Fallback when APPDATA is unset uses <home>\AppData\Roaming\dit\dit.sock
    assert.equal(
      defaultSocketPath("C:\\Users\\Alice", "win32", {}),
      ALICE_APPDATA_PIPE
    );
    // Forward slashes, mixed casing, and \\?\ prefixes normalize identically
    assert.equal(
      defaultSocketPath("C:\\Users\\Alice", "win32", {
        APPDATA: "C:/Users/ALICE/AppData/Roaming",
      }),
      ALICE_APPDATA_PIPE
    );
    assert.equal(
      defaultSocketPath("C:\\Users\\Alice", "win32", {
        DIT_SOCK: "\\\\?\\C:\\Users\\Alice\\AppData\\Roaming\\dit\\dit.sock",
      }),
      ALICE_APPDATA_PIPE
    );
    // DIT_CONFIG_DIR takes precedence over APPDATA
    assert.equal(
      defaultSocketPath("C:\\Users\\Alice", "win32", {
        APPDATA: "C:\\Users\\Alice\\AppData\\Roaming",
        DIT_CONFIG_DIR: "D:\\Custom\\dit",
      }),
      CUSTOM_WIN_PIPE
    );
    // Explicit named pipe in DIT_SOCK is passed through unchanged
    assert.equal(
      defaultSocketPath("C:\\Users\\Alice", "win32", {
        DIT_SOCK: "\\\\.\\pipe\\dit-explicit",
      }),
      "\\\\.\\pipe\\dit-explicit"
    );
    // Parent directory canonicalization (e.g. 8.3 short paths) matches canonical golden vector
    assert.equal(
      windowsPipeName(
        "C:\\Users\\ALICE~1\\AppData\\Roaming\\dit\\dit.sock",
        () => "\\\\?\\C:\\Users\\Alice\\AppData\\Roaming\\dit"
      ),
      ALICE_APPDATA_PIPE
    );
  });
});
