import { ApiDownloadLink } from "@/components/download/ApiDownloadLink";
import { Download } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import type { HubPane, HubPaneProps } from "./types";

function Export({ project }: HubPaneProps) {
  if (!project) return null;

  return (
    <section className="flex flex-col items-start gap-4">
      <div className="flex max-w-[54ch] flex-col gap-2 text-small text-pretty text-ink-soft">
        <p>
          A zip of everything catalogued in {project.name}: tracks, collections
          and their running orders, sets, statuses, labels and custom fields,
          archived ones included. It holds a spreadsheet of each list, one JSON
          file with all of it, and every track&rsquo;s lyrics and notes as text.
        </p>
        <p>
          It holds no audio, set files, samples, images or comments. A
          track&rsquo;s versions download from its page, and a repository from
          its own.
        </p>
      </div>
      <Button variant="outline" size="sm" asChild>
        <ApiDownloadLink
          href={`/api/projects/${project.id}/export`}
          fallbackFilename={`${project.name}.zip`}
        >
          <Download aria-hidden data-icon="inline-start" />
          Export project
        </ApiDownloadLink>
      </Button>
    </section>
  );
}

/** The project's catalogue as one download, for any member. */
export const ExportPane: HubPane = {
  id: "export",
  section: "project",
  label: "Export",
  order: 55,
  minRole: "viewer",
  Content: Export,
};
