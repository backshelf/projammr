import { MusicPlayer } from "@/components/music-player/MusicPlayer";
import { AppLink } from "@/components/navigation/AppLink";
import { AppSidebarGroup } from "@/components/sidebar/AppSidebarGroup";
import AppSidebarHeader from "@/components/sidebar/AppSidebarHeader";
import { ResponsiveSidebar } from "@/components/sidebar/ResponsiveSidebar";
import SignOutDropdownMenuItem from "@/components/sidebar/SignOutDropdownMenuItem";
import { roleSatisfies } from "@/lib/roles";
import { cachedProjectToday, cachedShellData } from "@/lib/server-data";
import { getCachedSession, sessionUser } from "@/lib/session";
import { SETTINGS_HREF } from "@/lib/settings/href";
import { imageUrl, initials } from "@/lib/utils";
import { Settings as SettingsIcon, UserCircle } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@workspace/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { Loading } from "@workspace/ui/components/layout/loading";
import {
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
} from "@workspace/ui/components/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import { Suspense } from "react";

/**
 * The sidebar sits in the root layout, so anything it awaits delays the whole
 * page. It renders its shell synchronously and streams the project list and
 * the per-project groups in behind their own boundaries.
 */
export const AppSidebar = ({
  hasCurrentProject = true,
}: {
  hasCurrentProject?: boolean;
} = {}) => {
  return (
    <ResponsiveSidebar>
      <Suspense
        fallback={
          <SidebarProjectsFallback hasCurrentProject={hasCurrentProject} />
        }
      >
        <SidebarProjects />
      </Suspense>
      <SidebarContent
        className={
          "[mask-image:linear-gradient(to_bottom,#000_calc(100%-16px),transparent_100%)]"
        }
      >
        <Loading>
          <SidebarGroups />
        </Loading>
      </SidebarContent>
      <MusicPlayer placement={"sidebar"} />
      <SidebarFooter className={"border-t border-rule/70"}>
        <SidebarMenu>
          <SidebarMenuItem className={"flex items-center gap-0.5"}>
            <Suspense fallback={<SidebarAccountFallback />}>
              <SidebarAccount />
            </Suspense>
            <Tooltip>
              <TooltipTrigger asChild>
                <AppLink
                  href={SETTINGS_HREF}
                  prefetch="intent"
                  aria-label={"Settings"}
                  className={
                    "flex size-7 shrink-0 items-center justify-center rounded-sm text-ink-soft motion-ink hover:text-ink focus-visible:focus-ring"
                  }
                >
                  <SettingsIcon className={"size-4"} aria-hidden />
                </AppLink>
              </TooltipTrigger>
              <TooltipContent>Settings</TooltipContent>
            </Tooltip>
            <SidebarTrigger
              className={"shrink-0 text-ink-soft hover:text-ink"}
              aria-label={"Hide sidebar"}
            />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </ResponsiveSidebar>
  );
};

async function SidebarProjects() {
  const { user, projects, currentProject } = await cachedShellData();

  if (!user) return null;

  const canEdit =
    currentProject != null && roleSatisfies(currentProject.role, "editor");
  const today = canEdit ? await cachedProjectToday(currentProject.id) : null;
  const unassignedCount =
    today && !isActionError(today) ? today.unassignedSets.total : 0;

  return (
    <AppSidebarHeader
      projects={projects}
      currentProject={currentProject}
      unassignedCount={unassignedCount}
    />
  );
}

async function SidebarGroups() {
  const { currentProject } = await cachedShellData();

  return <AppSidebarGroup project={currentProject ?? undefined} />;
}

function SidebarProjectsFallback({
  hasCurrentProject,
}: {
  hasCurrentProject: boolean;
}) {
  return (
    <SidebarHeader
      data-slot="sidebar-projects-fallback"
      aria-hidden
      className={"border-b border-rule/70"}
    >
      <SidebarMenu className={"gap-1"}>
        <SidebarMenuItem className={"flex items-center gap-1"}>
          <div
            className={
              "flex h-8 min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-2 py-1.5"
            }
          >
            <span className={"flex min-w-0 items-center gap-2"}>
              <span
                className={
                  "size-5 shrink-0 rounded-sm border border-rule/70 bg-paper-sunk"
                }
              />
              <span
                className={
                  "h-2.5 w-24 max-w-full rounded-sm border border-rule/70 bg-paper-sunk"
                }
              />
            </span>
          </div>
        </SidebarMenuItem>

        {hasCurrentProject && (
          <>
            <SidebarMenuItem>
              <div
                className={
                  "flex h-7 w-full items-center justify-between gap-2 rounded-md border border-rule/70 bg-paper-sunk/60 px-2 py-1.5"
                }
              >
                <span className={"h-2.5 w-14 rounded-sm bg-paper-sunk"} />
                <span className={"h-2.5 w-6 rounded-sm bg-paper-sunk"} />
              </div>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <div
                className={
                  "flex h-7 w-full items-center gap-2 rounded-md px-2 py-1.5"
                }
              >
                <span
                  className={
                    "size-3.5 shrink-0 rounded-sm border border-rule/70 bg-paper-sunk"
                  }
                />
                <span
                  className={
                    "h-2.5 w-12 rounded-sm border border-rule/70 bg-paper-sunk"
                  }
                />
              </div>
            </SidebarMenuItem>
          </>
        )}
      </SidebarMenu>
    </SidebarHeader>
  );
}

function SidebarAccountFallback() {
  return (
    <div
      data-slot="sidebar-account-fallback"
      aria-hidden
      className={
        "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5"
      }
    >
      <span
        className={
          "size-5 shrink-0 rounded-full border border-rule/70 bg-paper-sunk"
        }
      />
      <span
        className={
          "h-2.5 w-20 max-w-full rounded-sm border border-rule/70 bg-paper-sunk"
        }
      />
    </div>
  );
}

function SignedOutAccount() {
  return (
    <SidebarMenuButton size={"default"} className={"min-w-0 flex-1"} asChild>
      <AppLink href={"/"} prefetch="intent">
        <Avatar className={"size-5 shrink-0"}>
          <AvatarFallback className={"text-micro"}>
            <UserCircle className={"size-3.5"} aria-hidden />
          </AvatarFallback>
        </Avatar>
        <span className={"truncate"}>Sign in</span>
      </AppLink>
    </SidebarMenuButton>
  );
}

async function SidebarAccount() {
  const session = await getCachedSession();
  const user = sessionUser(session);

  if (!user) return <SignedOutAccount />;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size={"default"} className={"min-w-0 flex-1"}>
          <Avatar className={"size-5 shrink-0"}>
            <AvatarImage src={imageUrl(user.image, 64)} alt="" />
            <AvatarFallback className={"text-micro"}>
              {initials(user.name)}
            </AvatarFallback>
          </Avatar>
          <span className={"truncate"}>{user.name}</span>
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem asChild>
          <AppLink href="/profile" prefetch="intent">
            Profile
          </AppLink>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <SignOutDropdownMenuItem />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
