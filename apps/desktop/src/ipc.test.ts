import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { isDeepDiff, type DeepDiff } from "@workspace/session-diff";

import fixture from "../fixtures/snapshot.json";
import tauriConfig from "../src-tauri/tauri.conf.json";
import {
  artUrl,
  type AdoptProjectsState,
  type Clause,
  type Commands,
  type LlmProvider,
  type MergeMode,
  type Platform,
  type RenderState,
  type RestoreState,
  type SettingChange,
  type Snapshot,
  type StructureTrack,
  type TrackPick,
  type UpdateState,
} from "./ipc";

type Widen<T> = T extends string
  ? string
  : T extends readonly (infer E)[]
    ? Widen<E>[]
    : T extends object
      ? { [K in keyof T]: Widen<T[K]> }
      : T;

type ElementOf<T> = T extends readonly (infer E)[] ? E : never;
type KeysOf<S> = S extends unknown ? keyof S : never;
type PropOf<S, K> = S extends unknown
  ? K extends keyof S
    ? S[K]
    : never
  : never;

type Known<F, S> = F extends readonly unknown[]
  ? Known<ElementOf<F>, ElementOf<NonNullable<S>>>[]
  : F extends object
    ? {
        [K in keyof F]: K extends KeysOf<NonNullable<S>>
          ? Known<F[K], PropOf<NonNullable<S>, K>>
          : never;
      }
    : F;

const wide = fixture satisfies Widen<Snapshot>;
wide satisfies Known<typeof fixture, Widen<Snapshot>>;

const _validSettings: Commands["set_setting"]["args"][] = [
  { key: "shortcut", value: "Alt+Shift+D" },
  { key: "shortcut", value: null },
  { key: "maxUploadMb", value: 25 },
  { key: "watchRoots", value: ["/Users/me/Music"] },
  { key: "excluded", value: [] },
  { key: "autostart", value: true },
  { key: "machineName", value: "Studio" },
  { key: "llmProvider", value: "openrouter" },
  { key: "llmBaseUrl", value: "https://openrouter.ai/api/v1" },
  { key: "llmModel", value: "google/gemini-2.5-flash" },
];
void _validSettings;
// @ts-expect-error cliInstalled is read-only
const _readOnlySetting: SettingChange = { key: "cliInstalled", value: null };
// @ts-expect-error maxUploadMb expects a number, not a string
const _wrongValueSetting: SettingChange = { key: "maxUploadMb", value: "25" };
void _readOnlySetting;
void _wrongValueSetting;

const PLATFORMS: Platform[] = ["macos", "windows", "linux"];
const AUTH: Snapshot["auth"]["state"][] = [
  "signed-out",
  "signing-in",
  "signed-in",
  "revoked",
  "keychain-locked",
];
const CONNECTION: Snapshot["connection"][] = [
  "online",
  "offline",
  "no-hub",
  "refused",
];
const CLAUSE_KINDS: Clause["kind"][] = [
  "tracks",
  "rename",
  "devices",
  "tempo",
  "timeSignature",
  "key",
  "clips",
  "scenes",
  "samples",
  "dawVersion",
  "section",
  "sampleBytes",
  "more",
  "initial",
];
const RENDER_STATES: RenderState[] = [
  "waiting",
  "proposed",
  "uploading",
  "queued-offline",
  "added",
  "over-limit",
];
const RESTORE_STATES: RestoreState["state"][] = [
  "idle",
  "fetching",
  "writing",
  "opened",
  "failed",
];
const UPDATE_STATES: UpdateState["state"][] = [
  "none",
  "available",
  "installing",
  "failed",
];
const LLM_PROVIDERS: LlmProvider[] = [
  "off",
  "openrouter",
  "gemini",
  "local",
  "custom",
];
const TRACK_KINDS: StructureTrack["kind"][] = [
  "audio",
  "midi",
  "return",
  "group",
  "master",
  "other",
];
const ADOPT_PROJECTS_STATES: AdoptProjectsState[] = [
  "loading",
  "ready",
  "failed",
];
const MERGE_MODES: MergeMode[] = ["merge", "rebase"];
const TRACK_PICKS: TrackPick[] = ["ours", "theirs"];

describe("IPC snapshot contract & artUrl", () => {
  test("fixtures/snapshot.json matches the Snapshot schema and union values", () => {
    expect(PLATFORMS).toContain(fixture.host.platform as Platform);
    expect(AUTH).toContain(fixture.auth.state as Snapshot["auth"]["state"]);
    expect(CONNECTION).toContain(fixture.connection as Snapshot["connection"]);
    expect(["script", "log", "title", "saves"]).toContain(fixture.open.signal);
    for (const render of fixture.renders) {
      expect(RENDER_STATES).toContain(render.state as RenderState);
    }
    expect(RESTORE_STATES).toContain(
      fixture.restore.state as RestoreState["state"]
    );
    expect(UPDATE_STATES).toContain(
      fixture.update.state as UpdateState["state"]
    );
    expect(["idle", "pushing", "waiting", "failed"]).toContain(
      fixture.push.state
    );
    expect([
      "not-installed",
      "installed",
      "connected",
      "live-not-found",
    ]).toContain(fixture.script.state);
    for (const clause of fixture.clauses) {
      expect(CLAUSE_KINDS).toContain(clause.kind as Clause["kind"]);
    }
    for (const track of fixture.headMeta.structure.tracks) {
      expect(TRACK_KINDS).toContain(track.kind as StructureTrack["kind"]);
    }
    expect(LLM_PROVIDERS).toContain(
      fixture.settings.llm.provider as LlmProvider
    );
    expect(fixture.branches.length).toBeGreaterThan(0);
    expect(fixture.branches[0]?.name).toBe("main");
    expect(fixture.renameProposals.length).toBeGreaterThan(0);
    expect(typeof fixture.pendingRestore.needsClone).toBe("boolean");
    expect(MERGE_MODES).toContain(fixture.merge.mode as MergeMode);
    expect(fixture.merge.conflicts.length).toBeGreaterThan(0);
    for (const pick of Object.values(fixture.merge.picks)) {
      expect(TRACK_PICKS).toContain(pick as TrackPick);
    }
    expect(ADOPT_PROJECTS_STATES).toContain(
      fixture.adoptOffer.projectsState as AdoptProjectsState
    );
    expect(fixture.adoptOffer.projectsError).toBeNull();
    const _refreshOfferProjects: Commands["refresh_offer_projects"]["args"] =
      undefined;
    const _retryAuth: Commands["retry_auth"]["args"] = undefined;
    void _refreshOfferProjects;
    void _retryAuth;
    const _untrackRepo: Commands["untrack_repo"]["args"] = {
      path: "/Users/me/Music/science Project",
    };
    const _relocateRepo: Commands["relocate_repo"]["args"] = {
      oldPath: "/Volumes/Gone/other Project",
      newPath: "/Volumes/SSD/other Project",
    };
    const _listHubProjects: Commands["list_hub_projects"]["args"] = undefined;
    const _bindRepo: Commands["bind_repo"]["args"] = {
      path: "/Users/me/Music/science Project",
      project: "Summer EP",
    };
    void _untrackRepo;
    void _relocateRepo;
    void _listHubProjects;
    void _bindRepo;
    expect(typeof fixture.repos[0]?.bound).toBe("boolean");
    expect(fixture.repos[0]?.failedBind).toBeNull();
    expect(fixture.merge.step.current).toBe(1);
    expect(fixture.merge.step.total).toBe(2);
  });

  test("merge/rebase command contracts match expected argument and result shapes", () => {
    const _startMerge: Commands["start_merge"]["args"] = { branch: "alt-mix" };
    const _startRebase: Commands["start_rebase"]["args"] = { branch: "main" };
    const _openConflict: Commands["open_merge_conflict"]["args"] = {
      repo: "/Users/me/Music/science Project",
    };
    const _closeConflict: Commands["close_merge_conflict"]["args"] = undefined;
    const _pick: Commands["pick_merge_conflict"]["args"] = {
      key: "track:MidiTrack:2",
      pick: "ours",
    };
    const _continue: Commands["continue_merge"]["args"] = undefined;
    const _abort: Commands["abort_merge"]["args"] = undefined;
    void _startMerge;
    void _startRebase;
    void _openConflict;
    void _closeConflict;
    void _pick;
    void _continue;
    void _abort;
    expect(_pick.pick).toBe("ours");
    expect(fixture.repos[0]?.pausedConflict?.total).toBe(1);
    expect(fixture.repos[1]?.pausedConflict).toBeNull();
  });

  test("artUrl builds dit-art static URLs with optional width and encodes path segments", () => {
    expect(artUrl("ab/cd/cover.png", undefined, "macos")).toBe(
      "dit-art://localhost/static/ab/cd/cover.png"
    );
    expect(artUrl("/ab/cover.png", 256, "linux")).toBe(
      "dit-art://localhost/static/ab/cover.png?w=256"
    );
    expect(artUrl("a b/c?d#e.png", undefined, "macos")).toBe(
      "dit-art://localhost/static/a%20b/c%3Fd%23e.png"
    );
    expect(artUrl("ab/cd/cover.png", undefined, "windows")).toBe(
      "http://dit-art.localhost/static/ab/cd/cover.png"
    );
    expect(artUrl("/ab/cover.png", 256, "windows")).toBe(
      "http://dit-art.localhost/static/ab/cover.png?w=256"
    );
    expect(artUrl("a b/c?d#e.png", undefined, "windows")).toBe(
      "http://dit-art.localhost/static/a%20b/c%3Fd%23e.png"
    );
  });

  test("tauri.conf.json CSP and devCsp allow http://dit-art.localhost in img-src for Windows WebView2", () => {
    const { csp, devCsp } = tauriConfig.app.security;
    const imgSrc = (policy: string): string | undefined =>
      policy
        .split(";")
        .map((directive) => directive.trim())
        .find((directive) => directive.startsWith("img-src "));

    expect(imgSrc(csp)).toContain("dit-art:");
    expect(imgSrc(csp)).toContain("http://dit-art.localhost");
    expect(imgSrc(devCsp)).toContain("dit-art:");
    expect(imgSrc(devCsp)).toContain("http://dit-art.localhost");
  });

  test("get_deep_diff command contract accepts undefined args and returns DeepDiff | null", () => {
    const sample: DeepDiff = {
      tracks: [
        {
          id: 2,
          name: "Bass",
          kind: "midi",
          status: "changed",
          mixer: {
            volumeDb: { from: -6.0, to: -3.5 },
            pan: { from: 0, to: -0.2 },
            sends: [{ target: "Reverb", fromDb: null, toDb: -12.0 }],
          },
          devices: [
            {
              name: "EQ Eight",
              tag: "Eq8",
              status: "added",
              isPlugin: false,
              params: [{ name: "1 Frequency A", from: null, to: "80 Hz" }],
              blobChanged: false,
              rackChanged: false,
            },
          ],
          clips: [],
          automation: [{ target: "Volume", status: "changed" }],
        },
      ],
      sections: [],
      samplesReplaced: [],
      truncated: false,
    };

    const _args: Commands["get_deep_diff"]["args"] = undefined;
    const _some: Commands["get_deep_diff"]["result"] = sample;
    const _none: Commands["get_deep_diff"]["result"] = null;
    void _args;
    void _some;
    void _none;

    expect(isDeepDiff(sample)).toBe(true);
  });

  test("CLAUDE.md matches the dev Keychain service and Rust-owned draft architecture", () => {
    const doc = readFileSync(new URL("../CLAUDE.md", import.meta.url), "utf8");
    expect(doc).toContain("`dit.dev` Keychain service");
    expect(doc).not.toContain("shared `dit` Keychain service");
    expect(doc).not.toContain("`draft.ts`");
  });
});
