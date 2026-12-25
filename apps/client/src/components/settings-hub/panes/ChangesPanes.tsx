import { RecentChanges } from "../audit/RecentChanges";
import type { HubPaneProps } from "./types";

/** The latest changes to a project's settings, for its owner and admins. */
export function ProjectChangesPane({ project }: HubPaneProps) {
  return project ? (
    <RecentChanges target={{ scope: "project", id: project.id }} />
  ) : null;
}

/** The latest changes to the instance's settings. */
export function InstanceChangesPane() {
  return <RecentChanges target={{ scope: "instance", id: "instance" }} />;
}
