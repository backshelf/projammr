import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { DiffChip } from "@workspace/session-diff";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import {
  commitRowId,
  foldLog,
  type LogCommit,
  type LogSave,
} from "@workspace/ui/lib/commit-log";
import { CommitLog, SaveLog } from "./commit-log";

const format = defaultFormatters("UTC");
const asOf = new Date("2026-06-10T12:00:00Z");
const chip = (label: string): DiffChip => ({ kind: "tempo", label });

const save = (id: number, over: Partial<LogSave> = {}): LogSave => ({
  id,
  fileUpdatedAt: "2026-06-01T10:00:00.000Z",
  machineName: "studio",
  source: "dit",
  contentState: "stored",
  chips: [chip(`save ${id} chip`)],
  previousId: null,
  ...over,
});

const commit = (
  id: number,
  kind: LogCommit["kind"],
  saves: LogSave[],
  over: Partial<LogCommit> = {}
): LogCommit => ({
  id,
  hash: `${id}`.padEnd(64, "a"),
  shortId: `${id}`.padEnd(8, "a"),
  message: `commit ${id}`,
  kind,
  branch: "main",
  committedAt: "2026-06-08T12:00:00.000Z",
  machineName: "studio",
  authorName: "Alex",
  saveId: saves[0]?.id ?? 0,
  baselineSaveId: null,
  chips: [chip(`commit ${id} chip`)],
  chipsKnown: true,
  saves,
  samplesReferenced: 0,
  samplesHeld: 0,
  timeInSet: null,
  ...over,
});

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const actions = () => <span>actions</span>;

describe("CommitLog & SaveLog", () => {
  it("renders folded checkpoints, summed timeInSet, native disclosure, marked compare endpoints, and uncommitted saves", () => {
    const commits = [
      commit(4, "checkpoint", [save(14)], { timeInSet: 60 }),
      commit(3, "user", [save(13)], { timeInSet: 7_200 }),
      commit(2, "checkpoint", [save(12), save(11)], { timeInSet: 840 }),
      commit(1, "user", [save(10)], { timeInSet: null }),
    ];
    const out = html(
      <CommitLog
        entries={foldLog(commits, false)}
        uncommitted={[save(20), save(21)]}
        format={format}
        asOf={asOf}
        marked={{ from: 10, to: 13 }}
        renderCommitActions={actions}
        renderSaveActions={actions}
      />
    );

    expect(out).toContain(`id="${commitRowId(3)}"`);
    expect(out).toContain("commit 3");
    expect(out).toContain("1 checkpoint · 3 saves");
    expect(out).not.toContain(">commit 2<");
    expect(out).toContain("2h 14m");
    expect(out).toContain("1m");
    expect(out).not.toContain("0m");
    expect(out).toContain(">From<");
    expect(out).toContain(">To<");
    expect(out).toContain("<details");
    expect(out).toContain("2 saves since the last commit");
  });

  it("distinguishes unknown diff baselines from confirmed unchanged diffs", () => {
    const unknown = html(
      <CommitLog
        entries={foldLog(
          [commit(5, "user", [save(15)], { chips: [], chipsKnown: false })],
          false
        )}
        format={format}
        asOf={asOf}
        renderCommitActions={actions}
        renderSaveActions={actions}
      />
    );
    expect(unknown).not.toContain("clip count changes");

    const none = html(
      <CommitLog
        entries={foldLog(
          [commit(6, "user", [save(16)], { chips: [], message: "" })],
          false
        )}
        format={format}
        asOf={asOf}
        renderCommitActions={actions}
        renderSaveActions={actions}
      />
    );
    expect(none).toContain("No track, device or clip count changes");
  });

  it("does not contradict a message that says what changed", () => {
    const out = html(
      <CommitLog
        entries={foldLog(
          [
            commit(6, "user", [save(16)], {
              chips: [],
              message: "Edited 4 tracks",
            }),
          ],
          false
        )}
        format={format}
        asOf={asOf}
        renderCommitActions={actions}
        renderSaveActions={actions}
      />
    );
    expect(out).toContain("Edited 4 tracks");
    expect(out).not.toMatch(/nothing|no track/i);
  });

  it("heads the commit a set was brought in with by its saves' dates, unfolded", () => {
    const saves = [
      save(3, { fileUpdatedAt: "2024-05-02T12:00:00.000Z" }),
      save(2, { fileUpdatedAt: "2023-11-20T12:00:00.000Z" }),
      save(1, { fileUpdatedAt: "2023-09-04T12:00:00.000Z" }),
    ];
    const render = (over: Partial<LogCommit>) =>
      html(
        <CommitLog
          entries={foldLog(
            [
              commit(6, "user", saves, {
                message: "Brought into dit",
                ...over,
              }),
            ],
            false
          )}
          format={format}
          asOf={asOf}
          renderCommitActions={actions}
          renderSaveActions={actions}
        />
      );

    const imported = render({});
    expect(imported).toContain("3 saves, 4 Sept 2023 – 2 May 2024");
    expect(imported).toContain("Brought into dit");
    expect(imported).toMatch(/<details[^>]* open/);

    for (const over of [{ message: "first draft" }, { baselineSaveId: 9 }]) {
      const other = render(over);
      expect(other).not.toContain("3 saves, ");
      expect(other).not.toMatch(/<details[^>]* open/);
    }
  });

  it("SaveLog renders chips and unchanged fallback wording", () => {
    const out = html(
      <SaveLog
        saves={[save(1), save(2, { chips: [] })]}
        format={format}
        renderSaveActions={actions}
      />
    );
    expect(out).toContain("save 1 chip");
    expect(out).toContain("Saved, nothing tracked changed");
  });
});
