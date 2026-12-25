"use client";

import { useFeedback } from "@/components/feedback/FeedbackProvider";
import { UnreadCount } from "@/components/feedback/UnreadCount";
import { useAnswerInvite } from "@/components/invites/use-answer-invite";
import { JobsTray } from "@/components/jobs/JobsTray";
import { AppLink } from "@/components/navigation/AppLink";
import LeaveProjectDropdownMenuItem, {
  LeaveProjectScope,
} from "@/components/sidebar/LeaveProjectDropdownMenuItem";
import { useSidebarData } from "@/components/sidebar/SidebarDataProvider";
import { SidebarNavLink } from "@/components/sidebar/SidebarNavLink";
import { SidebarSearchTrigger } from "@/components/sidebar/SidebarSearchTrigger";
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
  Home as HomeIcon,
  LayoutGrid,
  Message,
  Plus,
  Settings,
  Users,
  X,
} from "@backshelf/icons";
import type { MyProject, ReceivedInvite } from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@workspace/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import {
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@workspace/ui/components/sidebar";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

type SwitcherProject = Pick<
  MyProject,
  "name" | "image" | "id" | "role" | "unreadComments"
>;

function ProjectAvatar({ project }: { project?: SwitcherProject }) {
  return (
    <Avatar className={"size-5 shrink-0 rounded-sm"}>
      <AvatarImage src={imageUrl(project?.image, 64)} alt="" />
      <AvatarFallback className={"rounded-sm text-micro"}>
        {project && initials(project.name)}
      </AvatarFallback>
    </Avatar>
  );
}

/** The project switcher, search, Home and Feedback, for the project the shell is on. */
export default function AppSidebarHeader({
  projects,
  invites,
}: {
  projects: SwitcherProject[];
  /** The invites waiting for the reader. */
  invites: ReceivedInvite[];
}) {
  const { answering, accept, decline } = useAnswerInvite();
  const { projectId, loaded } = useSidebarData();
  const router = useRouter();
  const currentProject = projects.find((project) => project.id === projectId);
  const { summary } = useFeedback();
  const unreadElsewhere = projects.some(
    (project) => project.id !== projectId && project.unreadComments > 0
  );
  const waiting = [
    invites.length > 0 && pluralizeCount(invites.length, "invite"),
    unreadElsewhere && "Unread comments in another project",
  ].filter((what) => what !== false);
  const unassignedCount =
    loaded?.kind === "project" ? loaded.unassignedCount : 0;

  // `projects` is as old as the shell's last server render, so a project created
  // or joined since is missing from it. One refresh per project fetches it; a
  // project the viewer cannot see stays missing.
  const missingId =
    projectId !== null && currentProject === undefined ? projectId : null;
  const refreshedForRef = useRef<number | null>(null);
  useEffect(() => {
    if (missingId === null || refreshedForRef.current === missingId) return;
    refreshedForRef.current = missingId;
    router.refresh();
  }, [missingId, router]);

  return (
    <SidebarHeader className={"border-b border-rule/70"}>
      <SidebarMenu className={"gap-1"}>
        <SidebarMenuItem className={"flex items-center gap-1"}>
          <LeaveProjectScope project={currentProject}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size={"default"}
                  className={
                    "min-w-0 flex-1 items-center justify-between gap-2 text-ink"
                  }
                >
                  <span className={"flex min-w-0 items-center gap-2"}>
                    <ProjectAvatar project={currentProject} />

                    {currentProject?.name ? (
                      <span className={"truncate font-medium text-ink"}>
                        {currentProject.name}
                      </span>
                    ) : (
                      <span className={"truncate text-ink-soft italic"}>
                        Select a project…
                      </span>
                    )}
                  </span>

                  <span className={"flex shrink-0 items-center gap-1.5"}>
                    {waiting.length > 0 && (
                      <span
                        role="img"
                        aria-label={waiting.join(", ")}
                        className={"size-1.5 shrink-0 rounded-full bg-art"}
                      />
                    )}
                    <ChevronsUpDown
                      className={"size-3.5 shrink-0 text-ink-faint"}
                      aria-hidden
                    />
                  </span>
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Your projects</DropdownMenuLabel>
                  {projects.length !== 0 ? (
                    projects.map((project) => (
                      <DropdownMenuItem key={project.id} asChild>
                        <AppLink
                          href={hrefFromParsedRoute(
                            { kind: "project" },
                            project.id
                          )}
                          aria-current={
                            project.id === projectId ? "true" : undefined
                          }
                        >
                          <ProjectAvatar project={project} />
                          <span className="min-w-0 truncate">
                            {project.name}
                          </span>
                          <span className="ml-auto flex shrink-0 items-center gap-1.5">
                            <UnreadCount
                              count={
                                project.id === projectId
                                  ? (summary?.unread ?? 0)
                                  : project.unreadComments
                              }
                            />
                            {project.id === projectId && (
                              <Check className="text-ink-soft" aria-hidden />
                            )}
                          </span>
                        </AppLink>
                      </DropdownMenuItem>
                    ))
                  ) : (
                    <DropdownMenuLabel>No projects</DropdownMenuLabel>
                  )}
                </DropdownMenuGroup>
                {invites.map((invite) => (
                  <DropdownMenuGroup key={invite.id}>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel>
                      Invite to {invite.projectName}
                    </DropdownMenuLabel>
                    <DropdownMenuItem
                      disabled={answering !== null}
                      onSelect={() => void accept(invite)}
                      aria-label={`Accept the invite to ${invite.projectName}`}
                    >
                      <Check />
                      Accept
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={answering !== null}
                      onSelect={() => void decline(invite)}
                      aria-label={`Decline the invite to ${invite.projectName}`}
                    >
                      <X />
                      Decline
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem asChild>
                    <AppLink href={PROJECTS_HREF}>
                      <LayoutGrid />
                      All projects
                    </AppLink>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <AppLink href={NEW_PROJECT_HREF}>
                      <Plus />
                      New project
                    </AppLink>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                {currentProject && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem asChild>
                        <AppLink
                          href={settingsHref({
                            section: "project",
                            projectId: currentProject.id,
                          })}
                        >
                          <Settings />
                          Project settings
                        </AppLink>
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild>
                        <AppLink
                          href={settingsHref({
                            section: "project",
                            projectId: currentProject.id,
                            group: "members",
                          })}
                        >
                          <Users />
                          Members
                        </AppLink>
                      </DropdownMenuItem>
                      <LeaveProjectDropdownMenuItem
                        isOwner={currentProject.role === "owner"}
                      />
                    </DropdownMenuGroup>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </LeaveProjectScope>
          {currentProject && <JobsTray />}
        </SidebarMenuItem>

        {currentProject && (
          <>
            <SidebarMenuItem>
              <SidebarSearchTrigger />
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarNavLink
                href={hrefFromParsedRoute(
                  { kind: "project" },
                  currentProject.id
                )}
                className={"flex items-center gap-2"}
              >
                <HomeIcon
                  className={
                    "size-3.5 shrink-0 text-ink-faint group-hover/menu-button:text-ink group-data-[active=true]/menu-button:text-ink"
                  }
                  aria-hidden
                />
                <span>Home</span>
                {unassignedCount > 0 && (
                  <span
                    role="img"
                    aria-label={`${unassignedCount} unassigned DAW sets`}
                    className={"ml-auto size-1.5 shrink-0 rounded-full bg-art"}
                  />
                )}
              </SidebarNavLink>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarNavLink
                href={hrefFromParsedRoute(
                  { kind: "feedback" },
                  currentProject.id
                )}
                className={"flex items-center gap-2"}
              >
                <Message
                  className={
                    "size-3.5 shrink-0 text-ink-faint group-hover/menu-button:text-ink group-data-[active=true]/menu-button:text-ink"
                  }
                  aria-hidden
                />
                <span>Feedback</span>
                <UnreadCount count={summary?.unread ?? 0} className="ml-auto" />
              </SidebarNavLink>
            </SidebarMenuItem>
          </>
        )}
      </SidebarMenu>
    </SidebarHeader>
  );
}
