import { TopStrip, TopStripFallback } from "@/components/dock/TopStrip";
import { CommandProjectRole } from "@/components/commands/provider";
import { JobsRole } from "@/components/jobs/JobsProvider";
import { ProjectProvider } from "@/hooks/use-project-role";
import { loaded } from "@/lib/loaded";
import {
  cachedIsInstanceAdmin,
  cachedProject,
  currentProjectIdCookie,
} from "@/lib/server-data";
import { getCachedSession, sessionUser } from "@/lib/session";
import { SettingsProvider } from "@/lib/settings/provider";
import {
  cachedEffectiveSettings,
  cachedSettingsHub,
} from "@/lib/settings/server";
import { isActionError } from "@workspace/api/lib/action-result";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { LABEL, PAGE } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import {
  SETTINGS,
  type SettingKey,
  type SettingSection,
} from "@workspace/settings";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { ResetGroupButton } from "./export/ResetGroupButton";
import { HubRowsProvider } from "./hub-rows";
import type { HubNavSection } from "./HubNav";
import { HubShell } from "./HubShell";
import { hubLayout, type HubGroupEntry, type HubSectionView } from "./layout";
import { PANE_CONTENT } from "./panes";
import { HUB_PANES } from "./panes/catalogue";
import type { HubPaneProps, HubProject } from "./panes/types";
import { RestartNotice } from "./RestartNotice";
import { SavePruneNote } from "./SavePruneNote";
import { SettingGroupView } from "./SettingGroupView";

/** Why a page was sent to the hub in place of the one asked for, as `?notice=`. */
const HUB_NOTICES = {
  "no-project":
    "There is no current project to show the settings of. Open one, and its settings join these.",
} as const;

export type HubNotice = keyof typeof HUB_NOTICES;

export const isHubNotice = (value: unknown): value is HubNotice =>
  typeof value === "string" && Object.hasOwn(HUB_NOTICES, value);

/** The group or pane a section's optional catch-all names; a deeper path is a 404. */
export function entrySegment(
  rest: readonly string[] | undefined
): string | undefined {
  if (rest !== undefined && rest.length > 1) notFound();
  return rest?.[0];
}

type SearchParams = HubPaneProps["searchParams"];

/** The page frame every hub page shares: the phone's top strip over a scrolling page. */
function HubFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Suspense fallback={<TopStripFallback />}>
        <TopStrip back />
      </Suspense>
      <div className="min-h-0 flex-1">
        <ScrollRoot className={cn(PAGE, "[&>*]:max-w-[68rem]")}>
          {children}
        </ScrollRoot>
      </div>
    </div>
  );
}

/**
 * Resolves the page's project from a pre-fetched project read: a URL-named
 * project must be readable (404/redirect via `loaded` otherwise), while a
 * cookie-selected project is dropped when it cannot be read.
 */
function resolveHubProject(
  named: number | undefined,
  rawProject: Awaited<ReturnType<typeof cachedProject>> | null
): HubProject | null {
  if (named !== undefined) {
    const { id, name, role } = loaded(rawProject!);
    return { id, name, role };
  }
  if (rawProject === null || isActionError(rawProject)) return null;
  return { id: rawProject.id, name: rawProject.name, role: rawProject.role };
}

const navOf = (sections: readonly HubSectionView[]): HubNavSection[] =>
  sections.map(({ id, label, detail, href, entries }) => ({
    id,
    label,
    ...(detail === undefined ? {} : { detail }),
    href,
    entries: entries.map((entry) => ({
      id: entry.id,
      label: entry.label,
      href: entry.href,
      advanced: entry.advanced ?? false,
    })),
  }));

/** Which page of the hub a URL names. */
type HubPlace = {
  section: SettingSection;
  /** The Project section's project, from its URL. */
  projectId?: number;
  /** The group or pane the URL names. */
  entry?: string;
};

/**
 * What a hub page shows: one of a section's groups or panes, the first where
 * the URL names none. Everything a row shows comes from one hub read, resolved
 * with the page's project (the URL's in the Project section, the current one
 * elsewhere), so the rows and the search agree. A group or pane the section
 * does not have, for this caller, is a 404. The reads are cached for the
 * request, so the page and its title share them.
 */
async function readHubPage({ section, projectId, entry }: HubPlace) {
  const targetProjectId =
    projectId ?? ((await currentProjectIdCookie()) || undefined);
  const wantProjectSettings =
    section === "project" && targetProjectId !== undefined;

  const [session, isAdmin, rawProject, rawHub, projectSettings] =
    await Promise.all([
      getCachedSession(),
      cachedIsInstanceAdmin(),
      targetProjectId !== undefined ? cachedProject(targetProjectId) : null,
      cachedSettingsHub(targetProjectId),
      wantProjectSettings ? cachedEffectiveSettings(targetProjectId) : null,
    ]);
  const user = sessionUser(session);
  if (!user) redirect("/");

  const project = resolveHubProject(projectId, rawProject);
  const cookieProjectFailed =
    projectId === undefined &&
    targetProjectId !== undefined &&
    project === null;
  const hub = cookieProjectFailed ? await cachedSettingsHub(undefined) : rawHub;
  const rows = loaded(hub);

  const { sections, index, pages } = hubLayout({
    visible: new Set(Object.keys(rows)),
    isAdmin,
    project,
    panes: HUB_PANES,
  });
  const current = sections.find(({ id }) => id === section);
  if (!current) notFound();
  const shown =
    entry === undefined
      ? current.entries[0]
      : current.entries.find(({ id }) => id === entry);
  if (!shown) notFound();

  return {
    user,
    project,
    projectSettings,
    rows,
    sections,
    index,
    pages,
    current,
    shown,
  };
}

/** The browser tab's title for a hub page: the page, then whose settings they are. */
export async function hubMetadata(place: HubPlace): Promise<Metadata> {
  const { current, shown } = await readHubPage(place);
  const owner = current.detail ?? current.label;
  return {
    title: shown.label === owner ? owner : `${shown.label} · ${owner}`,
  };
}

/** One page of the settings hub. */
export async function HubPage({
  notice,
  searchParams,
  ...place
}: HubPlace & {
  notice?: HubNotice;
  searchParams: SearchParams;
}) {
  const { section } = place;
  const {
    user,
    project,
    projectSettings,
    rows,
    sections,
    index,
    pages,
    current,
    shown,
  } = await readHubPage(place);
  const inProject = section === "project" && project !== null;

  const hubPage = (
    <HubRowsProvider
      initial={rows}
      projectId={project?.id ?? null}
      userId={user.id}
    >
      <HubShell
        sections={navOf(sections)}
        place={{ section, entry: shown.id }}
        index={index}
        pages={pages}
      >
        <PageHead
          crumbs={
            <p className={cn(LABEL, "text-ink-faint")}>
              {current.detail ?? current.label}
            </p>
          }
          title={shown.label}
          lede={shown.description}
          action={
            shown.kind === "group" && resetsWhole(section, shown) ? (
              <ResetGroupButton group={shown} />
            ) : undefined
          }
        />
        <RestartNotice keys={restartKeys(current)} />
        {notice && (
          <p
            role="status"
            className="max-w-[54ch] border-l border-rule-strong pl-3 text-small text-pretty text-ink-soft"
          >
            {HUB_NOTICES[notice]}
          </p>
        )}
        {shown.kind === "group" ? (
          <SettingGroupView group={shown} notes={ROW_NOTES} />
        ) : (
          <PaneContent
            section={section}
            id={shown.id}
            project={project}
            searchParams={searchParams}
          />
        )}
      </HubShell>
    </HubRowsProvider>
  );

  return (
    <HubFrame>
      {inProject && projectSettings ? (
        // Outside `/project/:id`, so the section mounts its project's role,
        // settings and jobs role itself, as the project layout would.
        <ProjectProvider project={project}>
          <SettingsProvider initial={projectSettings} projectId={project.id}>
            <JobsRole projectId={project.id} role={project.role} />
            <CommandProjectRole projectId={project.id} role={project.role} />
            {hubPage}
          </SettingsProvider>
        </ProjectProvider>
      ) : (
        hubPage
      )}
    </HubFrame>
  );
}

/**
 * Whether a group's page offers to reset it whole: a person's own settings,
 * and the instance's advanced tuning. A gathered page would clear rows of
 * several groups under one name, so it does not.
 */
const resetsWhole = (section: SettingSection, group: HubGroupEntry) =>
  (section === "personal" && !group.gathered) ||
  (section === "instance" && group.advanced === true);

/** The section's restart-required settings: any of them waiting shows on each of its pages. */
const restartKeys = (section: HubSectionView): SettingKey[] =>
  section.entries.flatMap((each) =>
    each.kind === "group"
      ? each.rows
          .filter(({ key }) => SETTINGS[key].restartRequired)
          .map(({ key }) => key)
      : []
  );

/** A line under a setting's row, by key. */
const ROW_NOTES: Partial<Record<SettingKey, ReactNode>> = {
  "instance-jobs.saveContentRetentionDays": (
    <Suspense fallback={<Skeleton className="h-3 w-56" aria-hidden />}>
      <SavePruneNote />
    </Suspense>
  ),
};

/** Quiet hairline-row placeholder while an async hub pane streams in. */
function PaneSkeleton() {
  return (
    <div
      className="flex flex-col"
      role="status"
      aria-busy
      aria-label="Loading section"
    >
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          className="flex items-start justify-between gap-8 border-t border-rule px-2 py-4"
        >
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3 w-full max-w-80" />
          </div>
          <Skeleton className="h-7 w-24" />
        </div>
      ))}
    </div>
  );
}

function PaneContent({
  section,
  id,
  project,
  searchParams,
}: {
  section: SettingSection;
  id: string;
  project: HubProject | null;
  searchParams: SearchParams;
}) {
  const Content = PANE_CONTENT[`${section}/${id}`];
  if (!Content) return null;
  return (
    <Suspense fallback={<PaneSkeleton />}>
      <Content project={project} searchParams={searchParams} />
    </Suspense>
  );
}
