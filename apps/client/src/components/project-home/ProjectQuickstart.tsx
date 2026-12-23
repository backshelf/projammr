import { AppLink } from "@/components/navigation/AppLink";
import { settingsHref } from "@/lib/settings/href";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { ActionError, Machine } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { Row, RowMain, Rows } from "@workspace/ui/components/layout/rows";
import { SectionHead } from "@workspace/ui/components/layout/section-head";

const DEVICE_CONNECT_HREF = "/device";

/**
 * Whether a project has zero collections, zero tracks (live or archived), and
 * zero sessions. Returns `false` if any read failed so an API error never
 * hides real project activity behind onboarding UI.
 */
export function isProjectEmpty({
  collections,
  tracks,
  archivedTracks,
  sessions,
}: {
  collections: readonly unknown[] | ActionError;
  tracks: { rowCount: number } | ActionError;
  archivedTracks: { rowCount: number } | ActionError;
  sessions: { rowCount: number } | ActionError;
}): boolean {
  if (
    isActionError(collections) ||
    isActionError(tracks) ||
    isActionError(archivedTracks) ||
    isActionError(sessions)
  ) {
    return false;
  }

  return (
    collections.length === 0 &&
    tracks.rowCount === 0 &&
    archivedTracks.rowCount === 0 &&
    sessions.rowCount === 0
  );
}

/**
 * In-place quickstart shown on an empty project (zero collections, tracks, and
 * sessions). Editors see hairline-divided rows for connecting `dit` (or
 * watching an Ableton Live folder on an already-paired machine), uploading an
 * audio version directly, and inviting collaborators. Viewers see a plain
 * read-only empty message.
 */
export function ProjectQuickstart({
  projectId,
  canEdit,
  machines,
}: {
  projectId: number;
  canEdit: boolean;
  machines: Machine[];
}) {
  if (!canEdit) {
    return (
      <section aria-label="Empty project" className="border-t border-rule pt-5">
        <p className="text-body text-ink-soft">
          No tracks or sessions in this project yet
        </p>
      </section>
    );
  }

  const primaryMachine =
    machines.find((machine) => machine.online) ?? machines[0];
  const extraMachines =
    machines.length > 1 ? ` (+${machines.length - 1} more)` : "";
  const devicesHref = settingsHref({ section: "devices" });
  const uploadHref = hrefFromParsedRoute({ kind: "track-new" }, projectId);
  const membersHref = settingsHref({
    section: "project",
    projectId,
    group: "members",
  });

  return (
    <section aria-label="Get started">
      <SectionHead>GET STARTED</SectionHead>
      <Rows as="ul" className="border-b border-rule">
        <Row
          as="li"
          className="flex-wrap items-center justify-between gap-4 py-5 sm:flex-nowrap"
        >
          <RowMain>
            <h3 className="text-body font-medium text-ink">
              {primaryMachine
                ? `dit connected · ${primaryMachine.name}${extraMachines}`
                : "Connect dit"}
            </h3>
            <p className="mt-1 max-w-[54ch] text-small text-ink-soft">
              {primaryMachine
                ? `Watch an Ableton Live folder in dit on ${primaryMachine.name} so saves and diffs appear automatically.`
                : "Watch Ableton Live folders from your studio computer so saves and diffs appear automatically."}
            </p>
          </RowMain>
          <Button variant={primaryMachine ? "outline" : "default"} asChild>
            <AppLink href={primaryMachine ? devicesHref : DEVICE_CONNECT_HREF}>
              {primaryMachine ? "Manage devices" : "Connect dit"}
            </AppLink>
          </Button>
        </Row>

        <Row
          as="li"
          className="flex-wrap items-center justify-between gap-4 py-5 sm:flex-nowrap"
        >
          <RowMain>
            <h3 className="text-body font-medium text-ink">
              Upload first audio version
            </h3>
            <p className="mt-1 max-w-[54ch] text-small text-ink-soft">
              Drop a bounce or demo directly into a new track to start listening
              and commenting.
            </p>
          </RowMain>
          <Button variant={primaryMachine ? "default" : "outline"} asChild>
            <AppLink href={uploadHref}>Upload audio</AppLink>
          </Button>
        </Row>

        <Row
          as="li"
          className="flex-wrap items-center justify-between gap-4 py-5 sm:flex-nowrap"
        >
          <RowMain>
            <h3 className="text-body font-medium text-ink">
              Invite collaborators
            </h3>
            <p className="mt-1 max-w-[54ch] text-small text-ink-soft">
              Add co-writers, bandmates, or a mix engineer to listen and leave
              timecoded notes.
            </p>
          </RowMain>
          <Button variant="outline" asChild>
            <AppLink href={membersHref}>Manage members</AppLink>
          </Button>
        </Row>
      </Rows>
    </section>
  );
}
