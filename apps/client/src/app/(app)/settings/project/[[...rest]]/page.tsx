import {
  hubMetadata,
  HubPage,
  type HubNotice,
} from "@/components/settings-hub/HubPage";
import { parseId } from "@/lib/route-pattern";
import { cachedShellData } from "@/lib/server-data";
import { settingsHref } from "@/lib/settings/href";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

type Props = {
  params: Promise<{ rest?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const NO_PROJECT: HubNotice = "no-project";

/** The project and the group or pane a path names; a malformed one is a 404. */
function placeOf([id, entry, ...deeper]: string[]) {
  const projectId = parseId(id);
  if (projectId === null || deeper.length > 0) notFound();
  return { section: "project", projectId, entry } as const;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { rest } = await params;
  return rest === undefined
    ? { title: "Project settings" }
    : hubMetadata(placeOf(rest));
}

/**
 * `/settings/project/<id>[/<group-or-pane>]`. Bare `/settings/project` goes on
 * to the current project's settings, or, with no current project (none yet,
 * or one since deleted or left), to Personal with a note saying why.
 */
export default async function Page({ params, searchParams }: Props) {
  const [{ rest }, query] = await Promise.all([params, searchParams]);

  if (rest === undefined) {
    const { currentProject } = await cachedShellData();
    redirect(
      currentProject
        ? settingsHref({ section: "project", projectId: currentProject.id })
        : `${settingsHref({ section: "personal" })}?notice=${NO_PROJECT}`
    );
  }

  return <HubPage {...placeOf(rest)} searchParams={query} />;
}
