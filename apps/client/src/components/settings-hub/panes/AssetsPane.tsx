import { getAssetsForProject } from "@/actions/assets";
import { getProjectStorage } from "@/actions/storage";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { DuplicateAudioAudit } from "@/components/settings/DuplicateAudioAudit";
import { SettingsStorage } from "@/components/settings/SettingsStorage";
import { AssetsTable } from "@/components/tables/AssetsTable";
import { FileUploader } from "@/components/uploads/FileUploader";
import { cachedFormatters } from "@/lib/formatters";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { cachedProjectRepos } from "@/lib/server-data";
import { parseTableQuery } from "@/lib/table-params";
import { hrefFromParsedRoute } from "@/lib/utils";
import { isActionError } from "@workspace/api/lib/action-result";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { Separator } from "@workspace/ui/components/separator";
import type { HubPaneProps } from "./types";

/** The project's storage, its uploads and every file it holds. */
export async function AssetsPane({ project, searchParams }: HubPaneProps) {
  if (!project) return null;
  const query = parseTableQuery(searchParams);
  const [result, storage, repos, format] = await Promise.all([
    getAssetsForProject(project.id, { page: 1, q: query.q, sort: query.sort }),
    getProjectStorage(project.id),
    cachedProjectRepos(project.id),
    cachedFormatters(),
  ]);
  if (isActionError(result)) redirectIfUnauthorized(result);
  if (isActionError(storage)) redirectIfUnauthorized(storage);
  if (isActionError(repos)) redirectIfUnauthorized(repos);

  return (
    <div className="space-y-4">
      {isActionError(storage) ? (
        <section>
          <SectionHead>STORAGE</SectionHead>
          <ReadErrorState
            variant="compact"
            title="Couldn't load storage usage from the server."
            detail="Retry when your connection stabilizes."
          />
        </section>
      ) : (
        <SettingsStorage
          storage={storage}
          repositories={
            isActionError(repos)
              ? null
              : {
                  count: repos.length,
                  href: hrefFromParsedRoute({ kind: "repos" }, project.id),
                }
          }
          format={format}
        />
      )}
      <FileUploader />
      <DuplicateAudioAudit projectId={project.id} />
      <Separator />
      {isActionError(result) ? (
        <ReadErrorState
          title="Couldn't load project assets from the server."
          detail="Your uploaded files are safe. Retry when your connection stabilizes."
        />
      ) : (
        <AssetsTable
          assets={result.rows}
          rowCount={result.rowCount}
          projectId={project.id}
        />
      )}
    </div>
  );
}
