import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type JSX,
} from "react";
import { ArrowUpRight, DotsHorizontal } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { Empty, EmptyTitle } from "@workspace/ui/components/empty";
import { Field, FieldLabel } from "@workspace/ui/components/field";
import { useFormat } from "@workspace/ui/components/format-provider";
import { IconButton } from "@workspace/ui/components/icon-button";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";
import type { Formatters } from "@workspace/ui/lib/formatters";
import { cn } from "@workspace/ui/lib/utils";

import { call, pickFolder } from "../bridge";
import { ErrorLine } from "../error-line";
import { useFocusTarget } from "../focus-target";
import type {
  Connection,
  HubProject,
  RenameProposal,
  RenderCard,
  RepoRow,
} from "../ipc";
import { usePanelActions } from "../panel-actions";
import { PanelHead } from "../panel-head";
import { PanelInput } from "../panel-input";
import { matching, recentFirst } from "../repo-list";
import { RenderBand } from "../renders/render-list";
import { RenameProposals } from "../set/rename-proposal";
import { describeFailure, useCommand } from "../use-command";
import { useOpenBackfill } from "../use-open-backfill";

const NO_RENDERS: readonly RenderCard[] = [];
const NO_RENAMES: readonly RenameProposal[] = [];

type ExpandedRow = { path: string; kind: "link" | "untrack" };

/** The repos dit tracks, newest first and filtered as you type; the first-run line when there are none. */
export function Repos({
  repos,
  renders = NO_RENDERS,
  renameProposals = NO_RENAMES,
  connection = "online",
  flushTop = true,
}: {
  repos: RepoRow[];
  /** The renders waiting: with no set open, their cards are still the way to decide them. */
  renders?: readonly RenderCard[];
  /** Detected set renames waiting for confirmation when no set is open. */
  renameProposals?: readonly RenameProposal[];
  /** Hub reachability so inline project linking explains offline state instead of failing silently. */
  connection?: Connection;
  flushTop?: boolean;
}): JSX.Element {
  const { nav } = usePanelActions();
  const openBackfill = useOpenBackfill();
  const focusTarget = useFocusTarget();
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState<ExpandedRow | null>(null);
  const ordered = useMemo(() => recentFirst(repos), [repos]);
  const shown = useMemo(() => matching(ordered, filter), [ordered, filter]);

  const closeExpanded = useCallback(() => {
    setExpanded(null);
  }, []);

  return (
    <div className="flex flex-col gap-4">
      {repos.length === 0 ? (
        <>
          <PanelHead title="Repos" back={nav === "repos"} />
          <RenameProposals proposals={renameProposals} />
          <RenderBand cards={renders} />
          <Empty className="p-4">
            <EmptyTitle>
              Open a set in Live and dit will offer to track its project, or
              track folders in bulk.
            </EmptyTitle>
            <Button variant="outline" onClick={() => void openBackfill()}>
              {"Bring in projects\u2026"}
            </Button>
          </Empty>
        </>
      ) : (
        <>
          <div
            className={cn(
              "sticky top-0 z-10 -mx-4 flex flex-col gap-3 border-b border-rule bg-paper px-4 pb-3",
              flushTop ? "-mt-4 pt-4" : "pt-1"
            )}
          >
            <PanelHead title="Repos" back={nav === "repos"} />
            <PanelInput
              ref={focusTarget}
              type="search"
              aria-label="Filter repos"
              placeholder="Filter repos"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              spellCheck={false}
            />
          </div>
          <RenameProposals proposals={renameProposals} />
          <RenderBand cards={renders} />
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={
              shown.length === 0 ? "text-small text-ink-soft" : "sr-only"
            }
          >
            {shown.length === 0 ? `No repo matches “${filter.trim()}”.` : ""}
          </p>
          {shown.length > 0 && (
            <Rows as="ul" className="border-b border-rule">
              {shown.map((repo) => (
                <RepoItem
                  key={repo.path}
                  repo={repo}
                  connection={connection}
                  expandedKind={
                    expanded?.path === repo.path ? expanded.kind : null
                  }
                  onExpand={setExpanded}
                  onCloseExpanded={closeExpanded}
                />
              ))}
            </Rows>
          )}
        </>
      )}
    </div>
  );
}

function RepoItem({
  repo,
  connection,
  expandedKind,
  onExpand,
  onCloseExpanded,
}: {
  repo: RepoRow;
  connection: Connection;
  expandedKind: ExpandedRow["kind"] | null;
  onExpand: (next: ExpandedRow) => void;
  onCloseExpanded: () => void;
}): JSX.Element {
  const titleId = useId();
  const format = useFormat();
  const { go } = usePanelActions();
  const { run, pending, error, clear } = useCommand();
  const unreachable = repo.unreachable !== null;
  const conflict = repo.pausedConflict;
  const canLink = !unreachable && !repo.bound;

  async function openConflict(): Promise<void> {
    if (await run(() => call("open_merge_conflict", { repo: repo.path }))) {
      go("home");
    }
  }

  async function relocate(): Promise<void> {
    clear();
    let folder: string | null;
    try {
      folder = await pickFolder();
    } catch (reason) {
      await run(() => Promise.reject(reason));
      return;
    }
    if (folder === null) return;
    const ok = await run(() =>
      call("relocate_repo", { oldPath: repo.path, newPath: folder })
    );
    if (ok && expandedKind !== null) {
      onCloseExpanded();
    }
  }

  async function retryLink(): Promise<void> {
    if (!repo.failedBind) return;
    const project = repo.failedBind.project;
    const ok = await run(() => call("bind_repo", { path: repo.path, project }));
    if (ok && expandedKind === "link") {
      onCloseExpanded();
    }
  }

  return (
    <Row as="li" className="flex-wrap items-start px-0">
      <RowMain>
        <RowTitle id={titleId} className={cn(unreachable && "text-ink-soft")}>
          {repo.name}
        </RowTitle>
        <RowMeta
          title={repo.path}
          className={cn(
            (unreachable || repo.busy || conflict !== null) &&
              "whitespace-normal",
            unreachable && "text-danger"
          )}
        >
          {repoMeta(repo, format)}
        </RowMeta>
        {conflict !== null && (
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-micro text-warn tabular-nums">
              Versions to choose · {conflict.resolved}/{conflict.total} resolved
            </span>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              aria-describedby={titleId}
              onClick={() => void openConflict()}
            >
              Choose versions
            </Button>
          </div>
        )}
      </RowMain>
      {unreachable && (
        <Button
          variant="outline"
          disabled={pending}
          aria-describedby={titleId}
          className="shrink-0"
          onClick={() => void relocate()}
        >
          {"Relocate\u2026"}
        </Button>
      )}
      {repo.webPath !== null && (
        <IconButton
          aria-label="Open on the web"
          aria-describedby={titleId}
          title="Open on the web"
          className="shrink-0"
          onClick={() =>
            void run(() => call("open_web", { path: repo.webPath }))
          }
        >
          <ArrowUpRight aria-hidden />
        </IconButton>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            aria-label="Row actions"
            aria-describedby={titleId}
            aria-expanded={expandedKind !== null ? true : undefined}
            className={cn(
              "shrink-0",
              expandedKind !== null && "bg-paper-sunk text-ink"
            )}
          >
            <DotsHorizontal aria-hidden />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {canLink && repo.failedBind !== null && (
            <DropdownMenuItem
              disabled={pending}
              onClick={() => void retryLink()}
            >
              Retry link
            </DropdownMenuItem>
          )}
          {canLink && (
            <DropdownMenuItem
              disabled={pending}
              onClick={() => {
                clear();
                onExpand({ path: repo.path, kind: "link" });
              }}
            >
              {"Link to project\u2026"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem disabled={pending} onClick={() => void relocate()}>
            {"Relocate\u2026"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={pending}
            onClick={() => {
              clear();
              onExpand({ path: repo.path, kind: "untrack" });
            }}
          >
            Untrack
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ErrorLine error={error} />
      {expandedKind === "link" && canLink && (
        <LinkProjectStrip
          repo={repo}
          connection={connection}
          onClose={onCloseExpanded}
        />
      )}
      {expandedKind === "untrack" && (
        <UntrackStrip repo={repo} onClose={onCloseExpanded} />
      )}
    </Row>
  );
}

type ProjectsLoadState =
  | { status: "loading" }
  | { status: "ready"; projects: HubProject[] }
  | { status: "failed"; error: string };

function LinkProjectStrip({
  repo,
  connection,
  onClose,
}: {
  repo: RepoRow;
  connection: Connection;
  onClose: () => void;
}): JSX.Element {
  const selectId = useId();
  const offline = connection !== "online";
  const [loadState, setLoadState] = useState<ProjectsLoadState>({
    status: "loading",
  });
  const [reloadTick, setReloadTick] = useState(0);
  const [picked, setPicked] = useState<string>("");
  const bind = useCommand();
  const web = useCommand();
  const failedProject = repo.failedBind?.project ?? null;

  const reloadProjects = useCallback((): void => {
    setLoadState({ status: "loading" });
    setReloadTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    if (offline) return;
    let cancelled = false;
    call("list_hub_projects").then(
      (projects) => {
        if (cancelled) return;
        setLoadState({ status: "ready", projects });
        setPicked((current) => {
          if (current && projects.some((p) => p.name === current)) {
            return current;
          }
          if (
            failedProject !== null &&
            projects.some((p) => p.name === failedProject)
          ) {
            return failedProject;
          }
          return projects[0]?.name ?? "";
        });
      },
      (reason: unknown) => {
        if (cancelled) return;
        setLoadState({ status: "failed", error: describeFailure(reason) });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [offline, reloadTick, failedProject]);

  const items = useMemo(
    () =>
      loadState.status === "ready"
        ? loadState.projects.map((project) => ({
            value: project.name,
            label: project.name,
          }))
        : [],
    [loadState]
  );

  const selectedProject = items.some((item) => item.value === picked)
    ? picked
    : (items[0]?.value ?? "");

  async function submitLink(): Promise<void> {
    if (!selectedProject) return;
    const ok = await bind.run(() =>
      call("bind_repo", { path: repo.path, project: selectedProject })
    );
    if (ok) onClose();
  }

  return (
    <div className="mt-2 flex basis-full flex-col gap-2.5 rounded-lg border border-rule bg-paper-sunk p-3">
      <Field>
        <FieldLabel
          htmlFor={
            !offline && loadState.status === "ready" && items.length > 0
              ? selectId
              : undefined
          }
        >
          Project
        </FieldLabel>
        {offline ? (
          <p role="alert" className="text-small text-pretty text-ink-soft">
            Offline — projects load when dit reconnects.
          </p>
        ) : loadState.status === "loading" ? (
          <p className="text-small text-ink-soft">{"Loading projects\u2026"}</p>
        ) : loadState.status === "failed" ? (
          <p role="alert" className="text-small text-pretty text-danger">
            {loadState.error}
          </p>
        ) : items.length === 0 ? (
          <p className="text-small text-pretty text-ink-soft">
            No projects on your hub yet. Create one on the web, then refresh.
          </p>
        ) : (
          <Select
            items={items}
            value={selectedProject}
            onValueChange={setPicked}
          >
            <SelectTrigger id={selectId} className="w-full bg-paper">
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
      <ErrorLine error={bind.error ?? web.error} />
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" disabled={bind.pending} onClick={onClose}>
          Cancel
        </Button>
        {offline || loadState.status === "failed" ? (
          <Button
            variant="outline"
            disabled={bind.pending}
            onClick={reloadProjects}
          >
            Retry
          </Button>
        ) : loadState.status === "ready" && items.length === 0 ? (
          <>
            <Button
              variant="outline"
              disabled={web.pending}
              onClick={() =>
                void web.run(() => call("open_web", { path: null }))
              }
            >
              Create project on web
              <ArrowUpRight aria-hidden className="size-3" />
            </Button>
            <Button variant="outline" onClick={reloadProjects}>
              Refresh
            </Button>
          </>
        ) : (
          <Button
            disabled={
              bind.pending ||
              loadState.status !== "ready" ||
              selectedProject === ""
            }
            onClick={() => void submitLink()}
          >
            {bind.pending ? "Linking\u2026" : "Link"}
          </Button>
        )}
      </div>
    </div>
  );
}

function UntrackStrip({
  repo,
  onClose,
}: {
  repo: RepoRow;
  onClose: () => void;
}): JSX.Element {
  const untrack = useCommand();

  async function confirm(): Promise<void> {
    const ok = await untrack.run(() =>
      call("untrack_repo", { path: repo.path })
    );
    if (ok) onClose();
  }

  return (
    <div className="mt-2 flex basis-full flex-col gap-2.5 rounded-lg border border-rule bg-paper-sunk p-3">
      <p className="text-small text-pretty text-ink-soft">
        Stop watching {repo.name}? Your Ableton files and .dit history stay on
        disk.
      </p>
      <ErrorLine error={untrack.error} />
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" disabled={untrack.pending} onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          disabled={untrack.pending}
          onClick={() => void confirm()}
        >
          {untrack.pending ? "Untracking\u2026" : "Untrack"}
        </Button>
      </div>
    </div>
  );
}

/** The row's second line: why it cannot be opened, else hub-link hint and what it last did, then whether another writer holds it. */
function repoMeta(repo: RepoRow, format: Formatters): string {
  const parts: string[] = [];
  if (repo.unreachable !== null) {
    parts.push(`Can't open the folder: ${repo.unreachable}`);
  } else {
    if (!repo.bound) {
      parts.push(repo.failedBind !== null ? "Link failed" : "Local only");
    }
    if (repo.lastCommit) {
      parts.push(
        `${repo.lastCommit.message} · ${format.relative(repo.lastCommit.at)}`
      );
    } else {
      parts.push("No commits yet");
    }
  }
  if (repo.busy) parts.push("waiting for repo");
  return parts.join(" · ");
}
