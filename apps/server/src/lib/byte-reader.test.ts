import { describe, expect, it } from "bun:test";
import { byteReader } from "./byte-reader.js";

const streamOf = (...chunks: number[][]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(Uint8Array.from(chunk));
      controller.close();
    },
  });

const bytes = (array: Uint8Array) => [...array];

describe("byteReader", () => {
  it("joins cross-chunk reads, splits large chunks, and skips empty chunks", async () => {
    const { read } = byteReader(
      streamOf([], [1, 2, 3], [], [4, 9, 9, 9], [9, 8])
    );

    expect((await read(0)).length).toBe(0);
    expect(bytes(await read(4))).toEqual([1, 2, 3, 4]);
    expect(bytes(await read(4))).toEqual([9, 9, 9, 9]);
    expect(bytes(await read(1))).toEqual([8]);
  });

  it("returns remaining bytes or empty when the stream ends before or on a read boundary", async () => {
    const { read } = byteReader(streamOf([1, 2], [3]));

    expect(bytes(await read(2))).toEqual([1, 2]);
    expect(bytes(await read(10))).toEqual([3]);
    expect((await read(1)).length).toBe(0);
  });

  it("propagates stream errors", async () => {
    const failing = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.from([1]));
        controller.error(new Error("over the limit"));
      },
    });
    const { read } = byteReader(failing);

    await expect(read(2)).rejects.toThrow("over the limit");
  });
});
