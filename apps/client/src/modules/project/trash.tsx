import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { ProjectTrash } from "@/components/trash/ProjectTrash";
import { projectTrashRows } from "@/components/trash/trash-row";
import { TRASH_DAYS } from "@/entities/deletion-copy";
import { cachedFormatters } from "@/lib/formatters";
import { loaded } from "@/lib/loaded";
import { roleSatisfies } from "@/lib/roles";
import { cachedProject, cachedProjectTrash } from "@/lib/server-data";
import { createBreadcrumbs, hrefFromParsedRoute } from "@/lib/utils";
import { isActionError } from "@workspace/api/lib/action-result";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";
import { PAGE } from "@workspace/ui/lib/shell";

export default async function TrashPage({ projectId }: { projectId: number }) {
  const project = loaded(await cachedProject(projectId));
  const canEdit = roleSatisfies(project.role, "editor");
  const [items, format] = await Promise.all([
    canEdit ? cachedProjectTrash(projectId) : [],
    cachedFormatters(projectId),
  ]);

  return (
    <ScrollRoot className={PAGE}>
      <PageHead
        crumbs={
          <Breadcrumbs
            crumbs={[
              ...createBreadcrumbs(project),
              {
                label: "Trash",
                href: hrefFromParsedRoute({ kind: "trash" }, projectId),
              },
            ]}
          />
        }
        title="Trash"
        lede={`Deleted tracks and collections wait here for ${TRASH_DAYS} days, then go for good. Until then their files still count towards storage.`}
      />
      {!canEdit ? (
        <p className="border-t border-rule py-4 text-small text-ink-soft">
          Only people who can edit this project can see its trash.
        </p>
      ) : isActionError(items) ? (
        <ReadErrorState title="Couldn't load the trash" detail={items.error} />
      ) : (
        <ProjectTrash
          projectId={projectId}
          items={items.map(({ kind, id }) => ({ kind, id }))}
          rows={projectTrashRows(items, format)}
        />
      )}
    </ScrollRoot>
  );
}
