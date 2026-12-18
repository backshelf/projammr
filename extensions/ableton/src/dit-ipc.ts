/**
 * Client for `dit`'s local IPC endpoint (Unix domain socket on macOS/Linux,
 * deterministic named pipe `\\.\pipe\dit-<sha256>` on Windows),
 * speaking protocol v1 as defined in `backshelf/dit`'s `crates/dit-ipc/src/protocol.rs`.
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import type { Duplex } from "node:stream";
import { StringDecoder } from "node:string_decoder";

const PROTOCOL_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_SAMPLE_HINTS = 20;
const WINDOWS_PIPE_PREFIX = "\\\\.\\pipe\\";
const WINDOWS_EXTENDED_PREFIX = "\\\\?\\";

export type ConnectSocket = (socketPath: string) => Duplex;

export interface DitDone {
  stdout: string;
  code: number;
  refusal: string | null;
}

export interface DitStatusRow {
  setId: string;
  file: string;
  branch: string;
  savesSinceCommit: number;
  workingChanged: boolean;
  pendingSaves: number;
  pendingCommits: number;
  pendingSamples: number;
}

export interface DitStatusResult {
  sets: DitStatusRow[];
}

export interface DitCommitResult {
  id: string;
  message: string;
  pushError?: string;
}

export interface ActiveSetResult {
  found: boolean;
  projectRoot: string | null;
  setPath: string | null;
  setFile: string | null;
  hasDit: boolean;
  instance: string | null;
  hubRepoId: number | null;
  ditSetId: string | null;
  sessionId: number | null;
  signedIn: boolean;
}

export interface CommentTarget {
  targetType: "track_audio" | "session";
  targetId: number;
  label: string;
}

export interface ProjammrComment {
  id: number;
  content: string;
  positionMs: number | null;
  resolvedAt: string | null;
  user: {
    name?: string | null;
    email?: string | null;
  } | null;
}

export interface CommentListResult {
  target: CommentTarget;
  comments: ProjammrComment[];
}

type Frame =
  | { id: number; stream: "stderr"; text: string }
  | { id: number; done: DitDone }
  | { id: number; ok: boolean }
  | { id: number; error: string };

function normalizeWindowsSocketPath(
  socketPath: string,
  canonicalizeParent?: (dir: string) => string
): string {
  const input = socketPath.startsWith(WINDOWS_EXTENDED_PREFIX)
    ? socketPath.slice(WINDOWS_EXTENDED_PREFIX.length)
    : socketPath;
  const parent = path.win32.dirname(input);
  const name = path.win32.basename(input);
  let resolved: string | null = null;

  if (parent && name && parent !== input) {
    const canonicalize =
      canonicalizeParent ??
      (process.platform === "win32"
        ? (dir: string) => fs.realpathSync.native(dir)
        : undefined);
    if (canonicalize) {
      try {
        resolved = path.win32.join(canonicalize(parent), name);
      } catch {
        // Parent may not exist yet; fall through to syntactic resolution.
      }
    }
  }

  const finalPath = resolved ?? path.win32.resolve(input);
  const stripped = finalPath.startsWith(WINDOWS_EXTENDED_PREFIX)
    ? finalPath.slice(WINDOWS_EXTENDED_PREFIX.length)
    : finalPath;
  return stripped.replaceAll("/", "\\").toLowerCase();
}

/**
 * Maps a Windows socket file path to the deterministic named pipe address
 * (`\\.\pipe\dit-<first 16 SHA-256 bytes as 32 hex chars>`) derived by
 * `backshelf/dit`'s `crates/dit-ipc/src/transport_windows.rs::pipe_name`.
 */
export function windowsPipeName(
  socketPath: string,
  canonicalizeParent?: (dir: string) => string
): string {
  if (socketPath.toLowerCase().startsWith(WINDOWS_PIPE_PREFIX)) {
    return socketPath;
  }
  const normalized = normalizeWindowsSocketPath(socketPath, canonicalizeParent);
  const hex32 = crypto
    .createHash("sha256")
    .update(normalized, "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${WINDOWS_PIPE_PREFIX}dit-${hex32}`;
}

export function defaultSocketPath(
  home = os.homedir(),
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env
): string {
  if (env.DIT_SOCK) {
    return platform === "win32" ? windowsPipeName(env.DIT_SOCK) : env.DIT_SOCK;
  }
  const configDir = env.DIT_CONFIG_DIR;
  if (platform === "win32") {
    const socketFile = configDir
      ? path.win32.join(configDir, "dit.sock")
      : path.win32.join(
          env.APPDATA || path.win32.join(home, "AppData", "Roaming"),
          "dit",
          "dit.sock"
        );
    return windowsPipeName(socketFile);
  }
  if (configDir) {
    return path.posix.join(configDir, "dit.sock");
  }
  if (platform === "darwin") {
    return path.posix.join(
      home,
      "Library",
      "Application Support",
      "dit",
      "dit.sock"
    );
  }
  const configBase = env.XDG_CONFIG_HOME || path.posix.join(home, ".config");
  return path.posix.join(configBase, "dit", "dit.sock");
}

function collectIpcEnv(
  source: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  const env: Record<string, string> = {};
  if (source.DIT_AUTHOR) env.DIT_AUTHOR = source.DIT_AUTHOR;
  const user = source.USER || source.USERNAME;
  if (user) env.USER = user;
  if (source.DIT_MACHINE) env.DIT_MACHINE = source.DIT_MACHINE;
  return env;
}

function sendRequest(
  socketPath: string,
  connect: ConnectSocket,
  payload: Record<string, unknown>,
  options?: { timeoutMs?: number; onStderr?: (text: string) => void }
): Promise<Frame> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const socket = connect(socketPath);
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      fn();
    };

    const handleLine = (line: string): boolean => {
      if (!line.trim()) return false;
      let frame: Frame;
      try {
        frame = JSON.parse(line) as Frame;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        finish(() =>
          reject(
            new Error(`Received malformed IPC frame from dit (${detail}).`)
          )
        );
        return true;
      }
      if ("stream" in frame && frame.stream === "stderr") {
        options?.onStderr?.(frame.text);
        return false;
      }
      finish(() => resolve(frame));
      return true;
    };

    if ("setTimeout" in socket && typeof socket.setTimeout === "function") {
      socket.setTimeout(timeoutMs);
    }

    socket.on("timeout", () => {
      finish(() =>
        reject(new Error("Timed out waiting for the dit app to respond."))
      );
    });

    socket.on("error", (error: NodeJS.ErrnoException) => {
      const detail =
        error.code === "ENOENT" || error.code === "ECONNREFUSED"
          ? "The dit menu bar app isn't running."
          : `Could not reach dit (${error.message}).`;
      finish(() => reject(new Error(detail)));
    });

    socket.on("data", (chunk: Buffer | string) => {
      buffer += typeof chunk === "string" ? chunk : decoder.write(chunk);
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (handleLine(line)) return;
      }
    });

    socket.on("end", () => {
      buffer += decoder.end();
      if (buffer.trim() && handleLine(buffer)) return;
      finish(() => reject(new Error("dit closed the socket unexpectedly.")));
    });

    socket.write(`${JSON.stringify(payload)}\n`);
  });
}

function formatCliFailure(refusal: string | null, fallback: string): Error {
  const message = refusal?.trim() || fallback;
  if (/unrecognized subcommand/i.test(message)) {
    return new Error(
      "Update and relaunch the dit menu bar app to use this action from Live."
    );
  }
  return new Error(message);
}

let nextRequestId = 1;

export class DitIpcClient {
  constructor(
    private readonly socketPath = defaultSocketPath(),
    private readonly connect: ConnectSocket = (p) => net.createConnection(p)
  ) {}

  async ping(): Promise<boolean> {
    try {
      const frame = await sendRequest(
        this.socketPath,
        this.connect,
        { v: PROTOCOL_VERSION, id: nextRequestId++, op: "ping" },
        { timeoutMs: 3_000 }
      );
      return "ok" in frame && frame.ok === true;
    } catch {
      return false;
    }
  }

  async showPanel(): Promise<void> {
    const frame = await sendRequest(
      this.socketPath,
      this.connect,
      { v: PROTOCOL_VERSION, id: nextRequestId++, op: "show-panel" },
      { timeoutMs: 3_000 }
    );
    if ("error" in frame) {
      throw new Error(frame.error);
    }
  }

  async run(
    cwd: string,
    argv: string[],
    options?: { timeoutMs?: number; onStderr?: (text: string) => void }
  ): Promise<DitDone> {
    const env = collectIpcEnv(process.env);
    const frame = await sendRequest(
      this.socketPath,
      this.connect,
      { v: PROTOCOL_VERSION, id: nextRequestId++, cwd, env, argv },
      options
    );
    if ("error" in frame) {
      throw new Error(frame.error);
    }
    if (!("done" in frame)) {
      throw new Error("Unexpected response from dit.");
    }
    return frame.done;
  }

  async activeSet(
    samplePaths: readonly string[] = []
  ): Promise<ActiveSetResult> {
    const argv = ["active-set", "--json"];
    const seen = new Set<string>();
    for (const sample of samplePaths) {
      if (!sample || seen.has(sample)) continue;
      seen.add(sample);
      argv.push("--sample", sample);
      if (seen.size >= MAX_SAMPLE_HINTS) break;
    }
    const done = await this.run("/", argv);
    if (done.code !== 0) {
      throw formatCliFailure(done.refusal, "dit active-set failed.");
    }
    return JSON.parse(done.stdout) as ActiveSetResult;
  }

  async commentTarget(sessionId: number): Promise<CommentTarget> {
    const done = await this.run("/", [
      "comments",
      "target",
      "--json",
      "--session",
      String(sessionId),
    ]);
    if (done.code !== 0) {
      throw formatCliFailure(done.refusal, "Could not resolve comment target.");
    }
    return JSON.parse(done.stdout) as CommentTarget;
  }

  async listComments(sessionId: number): Promise<CommentListResult> {
    const done = await this.run("/", [
      "comments",
      "list",
      "--json",
      "--session",
      String(sessionId),
    ]);
    if (done.code !== 0) {
      throw formatCliFailure(done.refusal, "Could not load comments.");
    }
    return JSON.parse(done.stdout) as CommentListResult;
  }

  async addComment(input: {
    targetType: CommentTarget["targetType"];
    targetId: number;
    content: string;
    positionMs?: number | null;
  }): Promise<ProjammrComment> {
    const argv = [
      "comments",
      "add",
      "--json",
      "--target-type",
      input.targetType,
      "--target-id",
      String(input.targetId),
      "--content",
      input.content,
    ];
    if (typeof input.positionMs === "number") {
      argv.push("--position-ms", String(Math.round(input.positionMs)));
    }
    const done = await this.run("/", argv);
    if (done.code !== 0) {
      throw formatCliFailure(done.refusal, "Could not post comment.");
    }
    return JSON.parse(done.stdout) as ProjammrComment;
  }

  async status(cwd: string, setFile?: string): Promise<DitStatusResult> {
    const argv = ["status", "--json"];
    if (setFile) argv.push(setFile);
    const done = await this.run(cwd, argv);
    if (done.code !== 0) {
      throw formatCliFailure(done.refusal, "dit status failed.");
    }
    return JSON.parse(done.stdout) as DitStatusResult;
  }

  async suggestedCommit(
    cwd: string,
    setFile?: string
  ): Promise<{ message: string | null; firstCommit: boolean }> {
    const argv = ["diff"];
    if (setFile) argv.push("--set", setFile);
    const done = await this.run(cwd, argv);
    if (done.code !== 0) {
      return {
        message: null,
        firstCommit: Boolean(done.refusal?.includes("has no commits yet")),
      };
    }
    const firstLine = done.stdout.trim().split("\n")[0]?.trim();
    return {
      message: firstLine && firstLine !== "no changes" ? firstLine : null,
      firstCommit: false,
    };
  }

  async commit(
    cwd: string,
    options: {
      message?: string;
      noPush?: boolean;
      setFile?: string;
      onStderr?: (text: string) => void;
    }
  ): Promise<DitCommitResult> {
    const argv = ["commit", "--json"];
    if (options.message?.trim()) {
      argv.push("-m", options.message.trim());
    }
    if (options.noPush) {
      argv.push("--no-push");
    }
    if (options.setFile) {
      argv.push(options.setFile);
    }
    const done = await this.run(cwd, argv, {
      timeoutMs: 60_000,
      ...(options.onStderr ? { onStderr: options.onStderr } : {}),
    });
    if (done.code !== 0) {
      throw formatCliFailure(done.refusal, "dit commit failed.");
    }
    return JSON.parse(done.stdout) as DitCommitResult;
  }
}
