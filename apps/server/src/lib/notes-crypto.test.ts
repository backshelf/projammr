import { randomBytes } from "node:crypto";
import { describe, expect, it } from "bun:test";
import {
  type Envelope,
  type MasterKeys,
  newEnvelope,
  open,
  openJson,
  rewrap,
  scopeKey,
  seal,
  sealJson,
  unwrap,
} from "./notes-crypto.js";

const master = randomBytes(32);
const keys: MasterKeys = { current: master, previous: null, version: 1 };

describe("notes-crypto", () => {
  it("round-trips buffers and JSON, and rejects tampered ciphertext", () => {
    const key = randomBytes(32);
    const plaintext = Buffer.from("the lyrics live here", "utf8");
    const sealed = seal(key, plaintext);
    expect(open(key, sealed)).toEqual(plaintext);

    const lastByte = sealed.length - 1;
    sealed.writeUInt8(sealed.readUInt8(lastByte) ^ 0xff, lastByte);
    expect(() => open(key, sealed)).toThrow();

    const blocks = [{ type: "paragraph", text: "verse one" }];
    expect(openJson<typeof blocks>(key, sealJson(key, blocks))).toEqual(blocks);
  });

  it("derives distinct per-scope keys and invalidates the old scope on rewrap", () => {
    expect(
      scopeKey(master, "user:author-1", 1).equals(
        scopeKey(master, "project:1", 1)
      )
    ).toBe(false);

    const { dataKey, envelope } = newEnvelope(keys, "user:author-1");
    expect(envelope.keyVersion).toBe(1);
    expect(unwrap(keys, envelope)).toEqual(dataKey);

    const rewrapped = rewrap(keys, envelope, "project:7");
    expect(unwrap(keys, rewrapped)).toEqual(dataKey);
    expect(() =>
      unwrap(keys, { ...rewrapped, keyScope: "user:author-1" })
    ).toThrow();
  });

  describe("key rotation", () => {
    const previous = randomBytes(32);
    const current = randomBytes(32);
    const CURRENT_VERSION = 2;
    const rotating: MasterKeys = {
      current,
      previous,
      version: CURRENT_VERSION,
    };
    const OLD_VERSION = CURRENT_VERSION - 1;

    function oldVersionRow(
      scope: Envelope["keyScope"],
      dataKey: Buffer
    ): Envelope {
      return {
        wrappedKey: seal(scopeKey(previous, scope, OLD_VERSION), dataKey),
        keyScope: scope,
        keyVersion: OLD_VERSION,
      };
    }

    it("unwraps old/current versions with the right key and rewraps onto the current version", () => {
      const oldDataKey = randomBytes(32);
      const oldRow = oldVersionRow("user:author-1", oldDataKey);
      expect(unwrap(rotating, oldRow)).toEqual(oldDataKey);

      const { dataKey: curKey, envelope: curEnv } = newEnvelope(
        rotating,
        "user:author-1"
      );
      expect(unwrap(rotating, curEnv)).toEqual(curKey);

      const rotated = rewrap(rotating, oldRow, oldRow.keyScope);
      expect(rotated.keyVersion).toBe(CURRENT_VERSION);
      expect(
        unwrap({ current, previous: null, version: CURRENT_VERSION }, rotated)
      ).toEqual(oldDataKey);
    });

    it("names NOTES_MASTER_KEY_PREVIOUS when an older-version row has no previous key configured", () => {
      const row = oldVersionRow("user:author-1", randomBytes(32));
      const noPrevious: MasterKeys = {
        current,
        previous: null,
        version: CURRENT_VERSION,
      };
      expect(() => unwrap(noPrevious, row)).toThrow(
        /NOTES_MASTER_KEY_PREVIOUS/
      );
    });
  });
});
