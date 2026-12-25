import {
  HomeProjectListClient,
  type HomeProjectItem,
} from "@/components/home/HomeProjectListClient";
import { cachedFormatters } from "@/lib/formatters";
import type { MyProject } from "@workspace/api/api";

/**
 * The signed-in user's own projects: a hairline row per project linking
 * straight into it, with enough at a glance — cover, track count, how
 * recently anything happened — to tell them apart without opening one.
 */
export async function HomeProjectList({ projects }: { projects: MyProject[] }) {
  const format = await cachedFormatters();

  const items: HomeProjectItem[] = projects.map((project) => {
    const activityAt = project.lastActivityAt ?? project.updatedAt;
    return {
      id: project.id,
      name: project.name,
      image: project.image ?? null,
      archived: project.archivedAt !== null,
      trackCount: project.trackCount,
      archivedTrackCount: project.archivedTrackCount,
      unreadComments: project.unreadComments,
      activityAt,
      relativeActivity: format.relative(activityAt),
    };
  });

  return <HomeProjectListClient projects={items} />;
}
