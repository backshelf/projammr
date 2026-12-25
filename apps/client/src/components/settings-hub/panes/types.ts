import type { MemberRole, Project } from "@workspace/api/api";
import type { SettingSection } from "@workspace/settings";
import type { ReactNode } from "react";

/** The project a Project section page is for, and the caller's role in it. */
export type HubProject = Pick<Project, "id" | "name" | "role">;

export type HubPaneProps = {
  /** The project a Project pane is for; `null` in every other section. */
  project: HubProject | null;
  /** The page's query string, for a pane that pages or filters. */
  searchParams: Record<string, string | string[] | undefined>;
};

/** One part of a pane that a search finds by its own name. */
type HubPaneTopic = {
  label: string;
  /** The id of the element it scrolls to, which carries `data-setting-row`. */
  anchor: string;
  /** Extra words a search matches besides the label. */
  keywords: readonly string[];
};

/**
 * A whole component a section shows as one of its pages, beside the groups
 * the registry declares: a list editor, a table, a form of its own. It is
 * listed in its section's nav with the groups and has its own URL,
 * `/settings/<section>/<id>` (the project's id before it in the Project
 * section).
 */
export type HubPaneInfo = {
  /** The pane's URL segment; unique among its section's groups and panes. */
  id: string;
  section: SettingSection;
  label: string;
  /** What the page is for, under its title. */
  description?: string;
  /** Sorts the pane among its section's groups and panes, lowest first; ties by id. */
  order: number;
  /** The lowest project role that sees the pane. Counts in the Project section only. */
  minRole?: MemberRole;
  /** Extra words a search matches besides the label. */
  keywords: readonly string[];
  topics?: readonly HubPaneTopic[];
  /** The palette command that already opens it, so the palette does not list it twice. */
  command?: string;
};

/** What a pane shows: a server component that loads its own data. */
export type HubPaneContent = (
  props: HubPaneProps
) => ReactNode | Promise<ReactNode>;
