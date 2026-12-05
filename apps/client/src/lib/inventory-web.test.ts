import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { PatchNode } from "@workspace/ui/lib/patchbay";
import {
  MAX_WEB_ITEMS,
  STOCK_MIN_SETS,
  clearInventoryWebLayoutCache,
  inventoryWeb,
  type WebCable,
} from "./inventory-web";

const set = (id: string): PatchNode => ({
  id,
  label: `Invented Set ${id}`,
  href: `/project/7/session/${id}`,
});
const item = (id: string, extra: Partial<PatchNode> = {}): PatchNode => ({
  id,
  label: id,
  href: `/project/7/plugins?device=${id}`,
  ...extra,
});
const uses = (setId: string, itemId: string, count?: number): WebCable => ({
  left: setId,
  right: itemId,
  ...(count === undefined ? {} : { uses: count }),
});

const PLUGINS = { minShared: 1, stock: false, item: "device" };
const SAMPLES = { minShared: 2, stock: false, item: "sample" };

function library() {
  const sets = Array.from({ length: 20 }, (_, i) => set(String(i + 1)));
  const rare = Array.from({ length: 10 }, (_, i) => item(`Rare ${i + 1}`));
  const cables: WebCable[] = sets.flatMap((s, i) => [
    uses(s.id, "Echo", 3),
    ...(i % 2 === 0 ? [uses(s.id, "Glue")] : []),
    uses(s.id, `Rare ${Math.floor(i / 2) + 1}`),
  ]);
  return {
    left: sets,
    right: [item("Echo"), item("Glue"), ...rare],
    cables,
  };
}

describe("inventoryWeb", () => {
  beforeEach(() => {
    clearInventoryWebLayoutCache();
  });
  it("folds items below minShared into their sets' own count and drops sets with no remaining edges", async () => {
    const { web } = await inventoryWeb(
      {
        left: [set("1"), set("2"), set("3")],
        right: [item("shared.wav"), item("mine.wav"), item("solo.wav")],
        cables: [
          uses("1", "shared.wav"),
          uses("2", "shared.wav"),
          uses("1", "mine.wav"),
          uses("3", "solo.wav"),
        ],
      },
      SAMPLES
    );
    expect(web.nodes.map((node) => node.id).sort()).toEqual([
      "item:shared.wav",
      "set:1",
      "set:2",
    ]);
    expect(web.nodes.find((node) => node.id === "set:1")?.count).toBe(
      "1 sample · +1 own"
    );
  });

  it("parks ubiquitous stock items when sets >= STOCK_MIN_SETS, drops stock-only sets, and draws stock on request", async () => {
    const input = library();
    input.left.push(set("stock-only"));
    input.cables.push(uses("stock-only", "Echo"));

    const { web, stock } = await inventoryWeb(input, PLUGINS);
    expect(stock.map((entry) => [entry.label, entry.sets])).toEqual([
      ["Echo", 21],
      ["Glue", 10],
    ]);
    expect(web.nodes.some((node) => node.id === "item:Echo")).toBe(false);
    expect(web.nodes.some((node) => node.id === "set:stock-only")).toBe(false);

    const drawn = await inventoryWeb(library(), { ...PLUGINS, stock: true });
    expect(drawn.web.nodes.some((node) => node.id === "item:Echo")).toBe(true);
    expect(drawn.web.edges).toHaveLength(50);

    const small = await inventoryWeb(
      {
        left: [set("1"), set("2"), set("3")],
        right: [item("Echo")],
        cables: [uses("1", "Echo"), uses("2", "Echo"), uses("3", "Echo")],
      },
      PLUGINS
    );
    expect(small.stock).toEqual([]);
    expect(STOCK_MIN_SETS).toBeGreaterThan(3);
  });

  it("drops cables referencing unknown ids, merges repeated cables, and flags missing items", async () => {
    const { web } = await inventoryWeb(
      {
        left: [set("1")],
        right: [item("Verb", { missing: true })],
        cables: [uses("1", "Verb", 1), uses("1", "Verb", 1), uses("9", "Verb")],
      },
      PLUGINS
    );

    expect(web.edges).toEqual([[0, 1, 1, 2]]);
    expect(web.nodes.find((node) => node.id === "item:Verb")?.warn).toBe(true);
  });

  it("lays out deterministically without overlapping nodes, updates key on change, and yields between passes", async () => {
    const pause = mock(() => Promise.resolve());
    const first = await inventoryWeb(library(), {
      ...PLUGINS,
      stock: true,
      pause,
    });
    const second = await inventoryWeb(library(), { ...PLUGINS, stock: true });

    expect(second.web).toEqual(first.web);
    expect(pause.mock.calls.length).toBeGreaterThan(1);

    for (const [i, a] of first.web.nodes.entries()) {
      for (const b of first.web.nodes.slice(i + 1)) {
        const gap = Math.hypot(a.x - b.x, a.y - b.y);
        expect(gap).toBeGreaterThanOrEqual(a.size + b.size);
      }
    }

    const other = library();
    other.cables.pop();
    expect(
      (await inventoryWeb(other, { ...PLUGINS, stock: true })).web.key
    ).not.toBe(first.web.key);
  });

  it("caches settled layouts across identical topologies and recomputes when topology changes", async () => {
    const firstPause = mock(() => Promise.resolve());
    const first = await inventoryWeb(library(), {
      ...PLUGINS,
      stock: true,
      pause: firstPause,
    });
    expect(firstPause.mock.calls.length).toBeGreaterThan(1);

    const secondPause = mock(() => Promise.resolve());
    const second = await inventoryWeb(library(), {
      ...PLUGINS,
      stock: true,
      pause: secondPause,
    });
    expect(secondPause.mock.calls.length).toBe(0);
    expect(second.web).toEqual(first.web);

    const changed = library();
    changed.cables.pop();
    const thirdPause = mock(() => Promise.resolve());
    const third = await inventoryWeb(changed, {
      ...PLUGINS,
      stock: true,
      pause: thirdPause,
    });
    expect(thirdPause.mock.calls.length).toBeGreaterThan(1);
    expect(third.web.key).not.toBe(first.web.key);
  });

  it("deduplicates concurrent layout computations for the same topology", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const firstPause = mock(() => gate);
    const secondPause = mock(() => Promise.resolve());

    const p1 = inventoryWeb(library(), {
      ...PLUGINS,
      stock: true,
      pause: firstPause,
    });
    const p2 = inventoryWeb(library(), {
      ...PLUGINS,
      stock: true,
      pause: secondPause,
    });

    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r2.web).toEqual(r1.web);
    expect(firstPause.mock.calls.length).toBeGreaterThan(1);
    expect(secondPause.mock.calls.length).toBe(0);
  });

  it("caps rendered items to the most-shared maxItems and reports omittedItems", async () => {
    const sets = Array.from({ length: 12 }, (_, i) => set(String(i + 1)));
    const items = Array.from({ length: 10 }, (_, i) => item(`s-${i + 1}`));
    // Give items distinct carrier counts: s-10 in 4 sets, s-9 in 4, ..., s-1 in 2.
    // All stay below STOCK_SHARE (0.4 * 12 = 4.8) so none are parked as stock.
    const cables: WebCable[] = [];
    for (let i = 0; i < 10; i++) {
      const carriers = i >= 7 ? 4 : i >= 4 ? 3 : 2;
      for (let s = 0; s < carriers; s++) {
        cables.push(uses(sets[(i + s) % sets.length]!.id, items[i]!.id));
      }
    }

    const capped = await inventoryWeb(
      { left: sets, right: items, cables },
      { ...SAMPLES, maxItems: 5 }
    );
    const drawnItemIds = capped.web.nodes
      .filter((n) => n.shape === "square")
      .map((n) => n.id);
    expect(drawnItemIds).toHaveLength(5);
    expect(drawnItemIds).toContain("item:s-10");
    expect(drawnItemIds).toContain("item:s-9");
    expect(drawnItemIds).toContain("item:s-8");
    expect(capped.omittedItems).toBe(5);
    expect(MAX_WEB_ITEMS).toBeGreaterThanOrEqual(100);
  });
});
