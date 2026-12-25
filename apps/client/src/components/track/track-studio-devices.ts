import { pluginMeta } from "@/lib/device-meta";
import type { GetSession } from "@workspace/api/api";

export type StudioTab = "overview" | "history" | "gear";
const VALID_TABS = new Set<StudioTab>(["overview", "history", "gear"]);

export function parseTab(raw: string | null): StudioTab | null {
  if (!raw) return null;
  return VALID_TABS.has(raw as StudioTab) ? (raw as StudioTab) : "overview";
}

export function extractDevices(structure: GetSession["structure"]) {
  if (!structure?.tracks) return { thirdParty: [], builtins: [] };
  const counts = new Map<string, number>();
  for (const track of structure.tracks) {
    for (const dev of track.devices ?? []) {
      counts.set(dev, (counts.get(dev) ?? 0) + 1);
    }
  }
  const pluginsMap = structure.plugins ?? {};
  const thirdParty: { name: string; count: number; meta?: string }[] = [];
  const builtins: { name: string; count: number }[] = [];
  for (const [name, count] of counts) {
    const info = pluginsMap[name];
    if (info) {
      thirdParty.push({
        name,
        count,
        meta: pluginMeta(info),
      });
    } else {
      builtins.push({ name, count });
    }
  }
  thirdParty.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  builtins.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { thirdParty, builtins };
}
