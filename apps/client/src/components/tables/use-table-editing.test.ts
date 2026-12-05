import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useState } from "react";
import { useTableEditing } from "./use-table-editing";

type Row = {
  id: number;
  title: string;
  bpm: number | null;
  fields: Record<string, string | number | boolean | string[] | null>;
};

afterEach(cleanup);

describe("useTableEditing", () => {
  it("rolls back only the failed field and preserves concurrent sibling edits on the same row (including custom fields and rejected promises)", async () => {
    let resolveTitle!: (ok: boolean) => void;
    let rejectBpm!: (err: Error) => void;
    let resolveCf1!: (ok: boolean) => void;
    let resolveCf2!: (ok: boolean) => void;

    const onCellSave = mock(
      (_rowId: number, field: string) =>
        new Promise<boolean>((resolve, reject) => {
          if (field === "title") resolveTitle = resolve;
          else if (field === "bpm") rejectBpm = reject;
          else if (field === "cf_1") resolveCf1 = resolve;
          else if (field === "cf_2") resolveCf2 = resolve;
        })
    );

    const { result } = renderHook(() => {
      const [data, setData] = useState<Row[]>([
        {
          id: 1,
          title: "Original",
          bpm: 120,
          fields: { cf_1: "Warm", cf_2: "Dry" },
        },
      ]);
      const editing = useTableEditing<Row>({
        editableCells: {
          title: { type: "text" },
          bpm: { type: "number" },
          cf_1: { type: "text" },
          cf_2: { type: "text" },
        },
        onCellSave,
        canEdit: true,
        data,
        setData,
      });
      return { data, editing };
    });

    // Fire concurrent edits on two built-in fields on the same row.
    let titlePromise!: Promise<boolean>;
    let bpmPromise!: Promise<boolean>;
    act(() => {
      titlePromise = result.current.editing.handleCellSave(
        1,
        "title",
        "Updated"
      );
      bpmPromise = result.current.editing.handleCellSave(1, "bpm", 140);
    });

    expect(result.current.data[0]).toMatchObject({
      title: "Updated",
      bpm: 140,
    });

    // Title succeeds while BPM rejects — only BPM rolls back; Title stays Updated.
    await act(async () => {
      resolveTitle(true);
      rejectBpm(new Error("network"));
      await Promise.all([titlePromise, bpmPromise]);
    });

    expect(result.current.data[0]?.title).toBe("Updated");
    expect(result.current.data[0]?.bpm).toBe(120);

    // Fire concurrent edits on two custom fields on the same row.
    let cf1Promise!: Promise<boolean>;
    let cf2Promise!: Promise<boolean>;
    act(() => {
      cf1Promise = result.current.editing.handleCellSave(1, "cf_1", "Bright");
      cf2Promise = result.current.editing.handleCellSave(1, "cf_2", "Wet");
    });

    await act(async () => {
      resolveCf1(true);
      resolveCf2(false);
      await Promise.all([cf1Promise, cf2Promise]);
    });

    expect(result.current.data[0]?.fields).toEqual({
      cf_1: "Bright",
      cf_2: "Dry",
    });
  });
});
