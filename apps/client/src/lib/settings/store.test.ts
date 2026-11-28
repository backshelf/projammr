import { ART_FALLBACK_PROPERTY } from "@workspace/settings/appearance";
import { afterEach, describe, expect, it } from "bun:test";
import { effectiveSettings, type EffectiveSettings } from "./effective";
import { SettingsStore, type SettingsTransport } from "./store";

function fakeTransport(fresh: EffectiveSettings) {
  const reads: (number | null)[] = [];
  const transport: SettingsTransport = {
    send: async () => ({}),
    read: async (projectId) => {
      reads.push(projectId);
      return fresh;
    },
  };
  return { transport, reads };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("SettingsStore router-cache freshness", () => {
  const after = effectiveSettings({ "editor.rhymePrefix": "!" }, "after");

  it("re-reads a cached project store when a write or external refresh landed since it was first mounted", async () => {
    const { transport, reads } = fakeTransport(after);
    const root = new SettingsStore(
      effectiveSettings({}, "root"),
      null,
      null,
      transport
    );
    root.attach();

    const cached = effectiveSettings({}, "project-before");
    new SettingsStore(cached, 5, root, transport).attach()();

    // No write yet: restoring from router cache trusts the cached read.
    new SettingsStore(cached, 5, root, transport).attach()();
    await settle();
    expect(reads).toEqual([]);

    // After a write, restoring the old payload re-reads project 5.
    await root.queue.write("user", "someone", { "editor.rhymePrefix": "!" });
    const restored = new SettingsStore(cached, 5, root, transport);
    restored.attach();
    await settle();

    expect(reads).toEqual([5]);
    expect(restored.values["editor.rhymePrefix"]).toBe("!");
  });

  it("tracks staleness per project even when two projects share the same version string", async () => {
    const reads: (number | null)[] = [];
    const transport: SettingsTransport = {
      send: async () => ({}),
      read: async (projectId) => {
        reads.push(projectId);
        return effectiveSettings({}, "same");
      },
    };
    const root = new SettingsStore(
      effectiveSettings({}, "root"),
      null,
      null,
      transport
    );
    root.attach();

    const cached = effectiveSettings({}, "same");
    new SettingsStore(cached, 5, root, transport).attach()();
    await root.queue.write("project", 5, { "editor.rhymePrefix": "!" });
    new SettingsStore(
      effectiveSettings({}, "same"),
      6,
      root,
      transport
    ).attach();
    new SettingsStore(cached, 5, root, transport).attach();
    await settle();

    expect(reads).toEqual([5]);
  });
});

describe("SettingsStore document accent property", () => {
  // eslint-disable-next-line no-restricted-syntax -- setting values under test
  const ROOT_COLOUR = "#112233";
  // eslint-disable-next-line no-restricted-syntax -- setting values under test
  const OTHER_COLOUR = "#ff8800";

  const property = () =>
    document.documentElement.style.getPropertyValue(ART_FALLBACK_PROPERTY);

  afterEach(() => {
    document.documentElement.style.removeProperty(ART_FALLBACK_PROPERTY);
  });

  it("repaints on adopt and hands the accent property back when a nested project store detaches", () => {
    const { transport } = fakeTransport(effectiveSettings({}, "unused"));
    const root = new SettingsStore(
      effectiveSettings({ "appearance.accentFallback": ROOT_COLOUR }, "root"),
      null,
      null,
      transport
    );
    root.attach();
    expect(property()).toBe(ROOT_COLOUR);

    const detach = new SettingsStore(
      effectiveSettings(
        { "appearance.accentFallback": OTHER_COLOUR },
        "project"
      ),
      5,
      root,
      transport
    ).attach();
    expect(property()).toBe(OTHER_COLOUR);

    detach();
    expect(property()).toBe(ROOT_COLOUR);

    root.adopt(
      effectiveSettings({ "appearance.accentFallback": OTHER_COLOUR }, "after")
    );
    expect(property()).toBe(OTHER_COLOUR);
  });
});
