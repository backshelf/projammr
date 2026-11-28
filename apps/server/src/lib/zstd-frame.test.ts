import { constants, zstdCompressSync } from "node:zlib";
import { describe, expect, it } from "bun:test";
import { readZstdFrame } from "./zstd-frame.js";

const frameOf = (
  data: Uint8Array,
  params: Record<number, number> = {}
): Uint8Array =>
  zstdCompressSync(data, {
    params: { [constants.ZSTD_c_compressionLevel]: 3, ...params },
  });

const join = (...parts: Iterable<number>[]) =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

const text = Buffer.from("hello hello hello ".repeat(20));

const noise = (length: number) =>
  Uint8Array.from({ length }, (_, i) => ((i * 2654435761) >>> 13) & 255);

const SKIPPABLE = [0x50, 0x2a, 0x4d, 0x18, 0, 0, 0, 0];

describe("readZstdFrame", () => {
  it("accepts valid single frames across compression levels, content-size widths, checksums, RLE, multi-block, and dict id 0", () => {
    for (const level of [1, 3, 19]) {
      expect(
        readZstdFrame(
          frameOf(text, { [constants.ZSTD_c_compressionLevel]: level })
        )
      ).toEqual({ contentSize: text.length });
      expect(
        readZstdFrame(
          frameOf(text, {
            [constants.ZSTD_c_compressionLevel]: level,
            [constants.ZSTD_c_contentSizeFlag]: 0,
          })
        )
      ).toEqual({ contentSize: null });
    }

    expect(readZstdFrame(frameOf(new Uint8Array(0)))).toEqual({
      contentSize: 0,
    });

    // Content size field widths: 1, 2 (size - 256), and 4 bytes.
    for (const size of [1, 255, 256, 65_791, 65_792, 300_000]) {
      expect(readZstdFrame(frameOf(noise(size)))).toEqual({
        contentSize: size,
      });
    }

    // Multi-block with and without checksum, plus RLE blocks and no content size.
    const multi = join(noise(400_000), new Uint8Array(500_000).fill(9));
    expect(
      readZstdFrame(frameOf(multi, { [constants.ZSTD_c_checksumFlag]: 1 }))
    ).toEqual({ contentSize: multi.length });
    expect(
      readZstdFrame(frameOf(multi, { [constants.ZSTD_c_contentSizeFlag]: 0 }))
    ).toEqual({ contentSize: null });

    const rle = new Uint8Array(1_000_000).fill(7);
    const rleFrame = frameOf(rle);
    expect(rleFrame.length).toBeLessThan(100);
    expect(readZstdFrame(rleFrame)).toEqual({ contentSize: rle.length });

    // 8-byte content size.
    const frame8 = join(
      [0x28, 0xb5, 0x2f, 0xfd, 0xe0],
      [0x39, 0x30, 0, 0, 0, 0, 0, 0],
      [0x01, 0, 0]
    );
    expect(readZstdFrame(frame8)).toEqual({ contentSize: 12_345 });

    // Dictionary id zero is treated as no dictionary.
    const base = frameOf(text);
    const dict0 = join(
      base.subarray(0, 4),
      [base[4]! | 0b01],
      [0],
      base.subarray(5)
    );
    expect(readZstdFrame(dict0)).toEqual({ contentSize: text.length });
  });

  it("refuses empty or truncated frames (including missing checksum bytes)", () => {
    const small = frameOf(text);
    for (let length = 0; length < small.length; length++) {
      expect(readZstdFrame(small.subarray(0, length))).toBeNull();
    }

    const big = frameOf(join(noise(400_000), new Uint8Array(500_000).fill(9)), {
      [constants.ZSTD_c_checksumFlag]: 1,
    });
    for (const fraction of [0.01, 0.5, 0.999]) {
      expect(
        readZstdFrame(big.subarray(0, Math.floor(big.length * fraction)))
      ).toBeNull();
    }
    for (const missing of [1, 2, 3, 4]) {
      expect(readZstdFrame(big.subarray(0, big.length - missing))).toBeNull();
    }
  });

  it("refuses trailing bytes, concatenated frames, and skippable frames", () => {
    const frame = frameOf(text);
    expect(readZstdFrame(join(frame, [0]))).toBeNull();
    expect(readZstdFrame(join(frame, frame))).toBeNull();
    expect(readZstdFrame(join(frame, SKIPPABLE))).toBeNull();
    expect(readZstdFrame(Uint8Array.from(SKIPPABLE))).toBeNull();
  });

  it("refuses invalid magic, reserved descriptor/block bits, non-zero dictionary ids, and overflowing 8-byte sizes", () => {
    const frame = frameOf(text);

    const badMagic = Uint8Array.from(frame);
    badMagic[0] = badMagic[0]! ^ 1;
    expect(readZstdFrame(badMagic)).toBeNull();

    const reservedDesc = Uint8Array.from(frame);
    reservedDesc[4] = reservedDesc[4]! | 0b0000_1000;
    expect(readZstdFrame(reservedDesc)).toBeNull();

    const reservedBlock = Uint8Array.from(frame);
    reservedBlock[7] = reservedBlock[7]! | 0b110;
    expect(readZstdFrame(reservedBlock)).toBeNull();

    for (const [flag, id] of [
      [0b01, [5]],
      [0b10, [1, 0]],
      [0b11, [0, 0, 0, 1]],
    ] as const) {
      const withDict = join(
        frame.subarray(0, 4),
        [frame[4]! | flag],
        id,
        frame.subarray(5)
      );
      expect(readZstdFrame(withDict)).toBeNull();
    }

    const hugeSize = join(
      [0x28, 0xb5, 0x2f, 0xfd, 0xe0],
      [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
      [0x01, 0, 0]
    );
    expect(readZstdFrame(hugeSize)).toBeNull();
  });
});
