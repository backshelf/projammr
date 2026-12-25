"use client";

import { BottomSheet, SHEET_ROW } from "@/components/dock/BottomSheet";
import { useFeedback } from "@/components/feedback/FeedbackProvider";
import { UnreadCount } from "@/components/feedback/UnreadCount";
import { ReceivedInvites } from "@/components/invites/ReceivedInvites";
import { AppLink } from "@/components/navigation/AppLink";
import { settingsHref } from "@/lib/settings/href";
import {
  hrefFromParsedRoute,
  imageUrl,
  initials,
  NEW_PROJECT_HREF,
  PROJECTS_HREF,
} from "@/lib/utils";
import {
  Check,
  ChevronsUpDown,
  LayoutGrid,
  Message,
  Plus,
  Settings,
  Users,
} from "@backshelf/icons";
import type { MyProject, ReceivedInvite } from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@workspace/ui/components/avatar";
import { SheetClose } from "@workspace/ui/components/sheet";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

type ProjectSummary = Pick<
  MyProject,
  "id" | "name" | "image" | "unreadComments"
>;

export function ProjectSwitcherSheet({
  projects,
  invites,
  currentProject,
}: {
  projects: ProjectSummary[];
  /** The invites waiting for the reader. */
  invites: ReceivedInvite[];
  currentProject?: Pick<ProjectSummary, "id" | "name">;
}) {
  const { summary } = useFeedback();
  const unreadIn = (project: ProjectSummary) =>
    project.id === currentProject?.id && summary
      ? summary.unread
      : project.unreadComments;

  const links = [
    ...(currentProject
      ? [
          {
            href: hrefFromParsedRoute({ kind: "feedback" }, currentProject.id),
            label: "Feedback",
            icon: Message,
          },
        ]
      : []),
    { href: PROJECTS_HREF, label: "All projects", icon: LayoutGrid },
    { href: NEW_PROJECT_HREF, label: "New project", icon: Plus },
    ...(currentProject
      ? [
          {
            href: settingsHref({
              section: "project",
              projectId: currentProject.id,
            }),
            label: "Project settings",
            icon: Settings,
          },
          {
            href: settingsHref({
              section: "project",
              projectId: currentProject.id,
              group: "members",
            }),
            label: "Members",
            icon: Users,
          },
        ]
      : []),
  ];

  return (
    <BottomSheet
      title={"Switch project"}
      trigger={
        <button
          type={"button"}
          className={
            "flex min-h-11 min-w-0 items-center gap-1 text-small font-medium text-ink"
          }
        >
          <span className={cn("truncate", !currentProject && "text-ink-soft")}>
            {currentProject?.name ?? "Select a project"}
          </span>
          {projects.some((project) => unreadIn(project) > 0) && (
            <span
              role="img"
              aria-label="Unread comments"
              className={"size-1.5 shrink-0 rounded-full bg-art"}
            />
          )}
          <ChevronsUpDown className={"size-4 shrink-0 text-ink-faint"} />
          {invites.length > 0 && (
            <span
              role="img"
              aria-label={pluralizeCount(invites.length, "invite")}
              className="size-1.5 shrink-0 rounded-full bg-art"
            />
          )}
        </button>
      }
    >
      <p className={cn(LABEL, "px-4 py-2 text-ink-soft")}>Your projects</p>
      {projects.map((project) => {
        const current = project.id === currentProject?.id;
        return (
          <SheetClose asChild nativeButton={false} key={project.id}>
            <AppLink
              href={hrefFromParsedRoute({ kind: "project" }, project.id)}
              aria-current={current ? "true" : undefined}
              className={cn(SHEET_ROW, !current && "text-ink-soft")}
            >
              <Avatar className={"size-6 shrink-0"}>
                <AvatarImage src={imageUrl(project.image, 64)} alt={""} />
                <AvatarFallback>{initials(project.name)}</AvatarFallback>
              </Avatar>
              <span className={"truncate"}>{project.name}</span>
              <span className="ml-auto flex shrink-0 items-center gap-2">
                <UnreadCount count={unreadIn(project)} />
                {current && <Check className="size-4 shrink-0" aria-hidden />}
              </span>
            </AppLink>
          </SheetClose>
        );
      })}
      {invites.length > 0 && (
        <div className="px-4 pb-2">
          <p className={cn(LABEL, "py-2 text-ink-soft")}>Invites</p>
          <ReceivedInvites invites={invites} />
        </div>
      )}
      {links.map(({ href, label, icon: Icon }) => (
        <SheetClose asChild nativeButton={false} key={href}>
          <AppLink href={href} className={SHEET_ROW}>
            <Icon className={"size-6 shrink-0 p-1 text-ink-faint"} />
            {label}
          </AppLink>
        </SheetClose>
      ))}
    </BottomSheet>
  );
}
