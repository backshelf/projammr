"use client";

import { useInventoryQuery } from "@/components/inventory/inventory-search-context";
import { VirtualizedInventoryRows } from "@/components/inventory/VirtualizedInventoryRows";
import { AppLink } from "@/components/navigation/AppLink";
import { useShellPolicy } from "@/lib/policies/provider";
import {
  deviceMeta,
  pluginsPageHref,
  type PluginOrigin,
} from "@/lib/plugins-graph";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { PluginSession, PluginUsage } from "@workspace/api/api";
import {
  Row,
  RowMain,
  RowMeta,
  Rows,
  RowTitle,
} from "@workspace/ui/components/layout/rows";
import { pluralizeCount } from "@workspace/session-diff/format";
import { cn } from "@workspace/ui/lib/utils";
import { useMemo, type ReactNode } from "react";

type IndexedPlugin = {
  plugin: PluginUsage;
  searchText: string;
};

/**
 * The devices the origin tab left standing, most-used first, as rows that open
 * on `?device=` to list the sessions carrying them. The search box lives in
 * the page head; this list only reads its deferred query from
 * {@link useInventoryQuery}. `emptyLine` is what to say when the server left
 * no device to list.
 */
export function PluginRows({
  projectId,
  plugins,
  origin,
  stock,
  emptyLine,
  expanded,
}: {
  projectId: number;
  plugins: PluginUsage[];
  /** The tab the rows link within; a row's link adds `device`. */
  origin?: PluginOrigin;
  /** Kept on every row's link, so opening a row leaves the web as it is. */
  stock?: boolean;
  emptyLine: ReactNode;
  /** The open row's device and the sessions carrying it, already read by the server. */
  expanded?: { device: string; sessions: PluginSession[] };
}) {
  const query = useInventoryQuery();

  const indexed = useMemo<IndexedPlugin[]>(
    () =>
      plugins.map((plugin) => ({
        plugin,
        searchText: `${plugin.name.toLowerCase()}\0${(plugin.manufacturer ?? "").toLowerCase()}`,
      })),
    [plugins]
  );

  const visible = useMemo(
    () =>
      query
        ? indexed.filter((item) => item.searchText.includes(query))
        : indexed,
    [indexed, query]
  );

  const expandedIndex = useMemo(
    () =>
      expanded
        ? visible.findIndex((item) => item.plugin.name === expanded.device)
        : -1,
    [visible, expanded]
  );

  if (plugins.length === 0) {
    return <p className="text-small text-ink-soft">{emptyLine}</p>;
  }

  if (visible.length === 0) {
    return <p className="text-small text-ink-soft">No devices match.</p>;
  }

  return (
    <VirtualizedInventoryRows
      items={visible}
      getKey={(item) => item.plugin.name}
      expandedKey={expanded?.device}
      expandedIndex={expandedIndex}
      renderItem={({ plugin }) => (
        <PluginRow
          projectId={projectId}
          plugin={plugin}
          origin={origin}
          stock={stock}
          sessions={
            expanded?.device === plugin.name ? expanded.sessions : undefined
          }
        />
      )}
    />
  );
}

function PluginRow({
  projectId,
  plugin,
  origin,
  stock,
  sessions,
}: {
  projectId: number;
  plugin: PluginUsage;
  origin?: PluginOrigin;
  stock?: boolean;
  sessions?: PluginSession[];
}) {
  const open = sessions !== undefined;
  const defaults = useShellPolicy().inventoryDefaults.plugins;

  return (
    <>
      <Row
        as={AppLink}
        href={pluginsPageHref(
          projectId,
          {
            origin: origin ?? "all",
            stock,
            device: open ? undefined : plugin.name,
          },
          defaults
        )}
        scroll={false}
        aria-current={open ? "true" : undefined}
        className={cn(
          open && "border-l-2 border-art",
          "phone:flex-col phone:items-stretch phone:gap-1"
        )}
      >
        <RowMain>
          <RowTitle
            title={plugin.name}
            className={
              plugin.origin === "builtin" ? "text-ink-soft" : undefined
            }
          >
            {plugin.name}
          </RowTitle>
          <RowMeta>{deviceMeta(plugin)}</RowMeta>
        </RowMain>
        <span className="contents phone:flex phone:items-baseline phone:gap-1.5">
          <span className="w-20 shrink-0 text-right text-micro text-ink-soft tabular-nums phone:w-auto phone:text-left">
            {pluralizeCount(plugin.sessions, "set")}
          </span>
          <span
            aria-hidden
            className="hidden text-micro text-ink-faint phone:inline"
          >
            ·
          </span>
          <span className="w-16 shrink-0 text-right text-micro text-ink-soft tabular-nums phone:w-auto phone:text-left">
            {pluralizeCount(plugin.tracks, "set track")}
          </span>
        </span>
      </Row>
      {sessions && (
        <PluginSessionRows projectId={projectId} sessions={sessions} />
      )}
    </>
  );
}

/** The sessions a device sits in, drilled in under its row in the list. */
function PluginSessionRows({
  projectId,
  sessions,
}: {
  projectId: number;
  sessions: PluginSession[];
}) {
  if (sessions.length === 0) {
    return (
      <p className="py-2 pl-8 text-micro text-ink-soft phone:pl-4">
        No sessions carry this device.
      </p>
    );
  }

  return (
    <Rows>
      {sessions.map((session) => (
        <Row
          as={AppLink}
          key={session.id}
          href={hrefFromParsedRoute(
            {
              kind: "session",
              sessionId: session.id,
              trackId: session.trackId ?? undefined,
            },
            projectId
          )}
          className="pl-8 phone:pl-4"
        >
          <RowMain>
            <RowTitle title={session.name}>{session.name}</RowTitle>
            <RowMeta>
              on {session.onTracks.join(", ")}
              {session.trackTitle && ` · ${session.trackTitle}`}
            </RowMeta>
          </RowMain>
        </Row>
      ))}
    </Rows>
  );
}
