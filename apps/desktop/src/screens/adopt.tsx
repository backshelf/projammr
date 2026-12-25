import { useId, useMemo, useState, type JSX } from "react";
import { ArrowUpRight } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { Field, FieldLabel } from "@workspace/ui/components/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import type { AdoptOffer, Connection } from "../ipc";
import { PanelHead } from "../panel-head";
import { shortenHome } from "../settings/paths";
import { useCommand } from "../use-command";

/** The project the offer starts on: the one last tracked into, else the only one there is. The app reads the list from the hub after the offer appears, so this is asked again with each snapshot. */
function startingProject(offer: AdoptOffer): string {
  const only = offer.projects.length === 1 ? offer.projects[0] : undefined;
  const id = offer.projectId ?? only?.id;
  return id === undefined ? "" : String(id);
}

/**
 * Live opened a set in a folder dit does not track. The folder's facts, the project it would be tracked into, and
 * the two answers: "Track it" and "Not now".
 */
export function Adopt({
  offer,
  connection = "online",
  home,
}: {
  offer: AdoptOffer;
  connection?: Connection;
  home?: string;
}): JSX.Element {
  const projectId = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const { run, pending, error } = useCommand();
  const items = useMemo(
    () =>
      offer.projects.map((entry) => ({
        value: String(entry.id),
        label: entry.name,
      })),
    [offer.projects]
  );
  const validPicked =
    picked !== null && items.some((item) => item.value === picked)
      ? picked
      : null;
  const project = validPicked ?? startingProject(offer);
  const offline = connection !== "online";
  const projectsFailed = !offline && offer.projectsState === "failed";
  const projectsLoading = !offline && offer.projectsState === "loading";
  const projectsEmpty =
    !offline && offer.projectsState === "ready" && items.length === 0;
  const showProjectSelect =
    !offline && !projectsLoading && !projectsFailed && !projectsEmpty;
  const trackDisabled =
    pending || offline || offer.projectsState !== "ready" || project === "";

  const adoptLocalOnly = (): void => {
    void run(() => call("adopt", { folder: offer.folder, projectId: null }));
  };

  const refreshProjects = (): void => {
    void run(() => call("refresh_offer_projects"));
  };

  return (
    <div className="flex flex-col gap-4">
      <PanelHead
        title="Track this project?"
        lede={`${offer.name} has ${offer.setCount === 1 ? "1 set" : `${offer.setCount} sets`}. dit keeps every save and lets you name the ones that matter.`}
      />
      <p
        title={offer.folder}
        className="font-mono text-micro [overflow-wrap:anywhere] text-ink-soft"
      >
        {shortenHome(offer.folder, home)}
      </p>
      {offer.syncedBy !== null && (
        <p
          role="status"
          className="border-l-2 border-warn pl-3 text-small text-pretty text-ink-soft"
        >
          This folder is synced by {offer.syncedBy}. Two computers sharing one
          repo will corrupt it.
        </p>
      )}
      <Field>
        <FieldLabel htmlFor={showProjectSelect ? projectId : undefined}>
          Project
        </FieldLabel>
        {offline ? (
          <div className="flex flex-col gap-2.5 rounded-lg border border-rule bg-paper-sunk p-3">
            <p className="text-small text-pretty text-ink-soft">
              Offline — projects load when dit reconnects.
            </p>
            <p className="text-small text-pretty text-ink-soft">
              Tracking locally keeps saves on this computer only and will not
              sync to a hub project.
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                disabled={pending}
                onClick={adoptLocalOnly}
              >
                Track locally
              </Button>
            </div>
          </div>
        ) : projectsLoading ? (
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="text-small text-ink-soft"
          >
            Loading projects…
          </p>
        ) : projectsFailed ? (
          <div className="flex flex-col gap-2.5 rounded-lg border border-rule bg-paper-sunk p-3">
            <p role="alert" className="text-small text-pretty text-danger">
              {offer.projectsError ??
                "Couldn\u2019t load projects from the hub."}
            </p>
            <p className="text-small text-pretty text-ink-soft">
              Tracking locally keeps saves on this computer only and will not
              sync to a hub project.
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                disabled={pending}
                onClick={refreshProjects}
              >
                Retry
              </Button>
              <Button
                variant="outline"
                disabled={pending}
                onClick={adoptLocalOnly}
              >
                Track locally
              </Button>
            </div>
          </div>
        ) : projectsEmpty ? (
          <div className="flex flex-col gap-2.5 rounded-lg border border-rule bg-paper-sunk p-3">
            <p className="text-small text-pretty text-ink-soft">
              No projects on your hub yet. Create one on the web, then refresh.
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => void run(() => call("open_web", { path: null }))}
              >
                Create project on web
                <ArrowUpRight aria-hidden className="size-3" />
              </Button>
              <Button
                variant="outline"
                disabled={pending}
                onClick={refreshProjects}
              >
                Refresh
              </Button>
            </div>
          </div>
        ) : (
          <Select items={items} value={project} onValueChange={setPicked}>
            <SelectTrigger id={projectId} className="w-full">
              <SelectValue placeholder="Choose a project" />
            </SelectTrigger>
            <SelectContent className="min-w-(--anchor-width)">
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      <ErrorLine error={error} />
      <div className="flex items-center gap-2">
        <Button
          size="lg"
          disabled={trackDisabled}
          onClick={() =>
            void run(() =>
              call("adopt", {
                folder: offer.folder,
                projectId: Number(project),
              })
            )
          }
        >
          Track it
        </Button>
        <Button
          size="lg"
          variant="outline"
          disabled={pending}
          onClick={() =>
            void run(() => call("decline_folder", { folder: offer.folder }))
          }
        >
          Not now
        </Button>
      </div>
    </div>
  );
}
