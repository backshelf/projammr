"use client";

import { ImportAudioButton } from "@/components/audio-import/AudioImport";
import { AppLink } from "@/components/navigation/AppLink";
import { DIT_SETUP_HREF } from "@/lib/dit";
import { settingsHref } from "@/lib/settings/href";
import { useSetting, useUserSettingsWrite } from "@/lib/settings/provider";
import { Check } from "@backshelf/icons";
import type { Machine, ProjectSetup } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import { Row, RowMain, Rows } from "@workspace/ui/components/layout/rows";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import type { ReactNode } from "react";
import { toast } from "sonner";

/**
 * A project's first steps, in the order that gets someone to their own music
 * soonest: upload audio, track an Ableton folder with dit, invite people. A
 * step that is done keeps one ticked line, and the first one left leads. On an
 * empty project the list is the page; after that it can be hidden, which
 * `pages.getStarted` remembers. Viewers see a plain read-only empty message.
 */
export function ProjectQuickstart({
  projectId,
  canEdit,
  canInvite,
  empty,
  setup,
  machines,
}: {
  projectId: number;
  canEdit: boolean;
  /** Whether the viewer's role may invite people to this project. */
  canInvite: boolean;
  empty: boolean;
  setup: ProjectSetup;
  machines: Machine[];
}) {
  const wanted = useSetting("pages.getStarted");

  if (!canEdit) {
    return (
      <section aria-label="Empty project" className="border-t border-rule pt-5">
        <p className="text-body text-ink-soft">
          No tracks or sessions in this project yet
        </p>
      </section>
    );
  }

  if (!empty && !wanted) return null;

  const machine = machines.find(({ online }) => online) ?? machines[0];
  const lead = !setup.hasAudio ? "audio" : !setup.hasSaves ? "dit" : "invite";
  const variant = (step: typeof lead) =>
    step === lead ? "default" : "outline";

  return (
    <Arrive>
      <section aria-label="Get started">
        <SectionHead action={empty ? undefined : <HideSteps />}>
          GET STARTED
        </SectionHead>
        <Rows as="ul" className="border-b border-rule">
          {setup.hasAudio ? (
            <DoneStep>Audio uploaded</DoneStep>
          ) : (
            <Step
              title="Upload your first audio"
              action={
                <ImportAudioButton variant={variant("audio")}>
                  Upload audio
                </ImportAudioButton>
              }
            >
              Choose bounces or demos, or drop them anywhere on this page. Each
              becomes a track you can listen to and comment on.
            </Step>
          )}

          {setup.hasSaves ? (
            <DoneStep>dit is saving this project&apos;s sets</DoneStep>
          ) : machine ? (
            <Step
              title="Track this project's Ableton sets"
              action={
                <Button variant={variant("dit")} asChild>
                  <AppLink href={settingsHref({ section: "devices" })}>
                    Manage machines
                  </AppLink>
                </Button>
              }
            >
              dit is on {machine.name}, but nothing in this project comes from
              it yet. Open one of its sets in Ableton Live and dit offers to
              track the folder.
            </Step>
          ) : (
            <Step
              title="Connect dit"
              action={
                <Button variant={variant("dit")} asChild>
                  <AppLink href={DIT_SETUP_HREF}>Connect dit</AppLink>
                </Button>
              }
            >
              dit is a desktop app that watches your Ableton folders, so every
              save and what changed in it shows up here.
            </Step>
          )}

          {setup.hasCompany ? (
            <DoneStep>Shared with others</DoneStep>
          ) : (
            canInvite && (
              <Step
                title="Invite collaborators"
                action={
                  <Button variant={variant("invite")} asChild>
                    <AppLink
                      href={settingsHref({
                        section: "project",
                        projectId,
                        group: "members",
                      })}
                    >
                      Invite
                    </AppLink>
                  </Button>
                }
              >
                Add co-writers, bandmates, or a mix engineer to listen and leave
                timecoded notes.
              </Step>
            )
          )}
        </Rows>
      </section>
    </Arrive>
  );
}

function Step({
  title,
  action,
  children,
}: {
  title: string;
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <Row
      as="li"
      className="flex-wrap items-center justify-between gap-4 py-5 sm:flex-nowrap"
    >
      <RowMain>
        <h3 className="text-body font-medium text-ink">{title}</h3>
        <p className="mt-1 max-w-[54ch] text-small text-ink-soft">{children}</p>
      </RowMain>
      {action}
    </Row>
  );
}

function DoneStep({ children }: { children: ReactNode }) {
  return (
    <Row as="li" className="text-small text-ink-soft">
      <Check size={14} aria-hidden className="shrink-0 text-art" />
      <RowMain>
        <span className="sr-only">Done: </span>
        {children}
      </RowMain>
    </Row>
  );
}

/** Puts the list away for good, on every project that has work in it. */
function HideSteps() {
  const write = useUserSettingsWrite();
  const show = (shown: boolean) =>
    write({ "pages.getStarted": shown }).catch(() => {
      toast.error("Couldn't save that. Try again.");
    });

  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-ink-soft"
      onClick={() => {
        void show(false);
        toast.success("Get started is hidden", {
          description: "Bring it back in Settings, under Pages.",
          action: { label: "Undo", onClick: () => void show(true) },
        });
      }}
    >
      Hide
      <span className="sr-only"> the Get started steps</span>
    </Button>
  );
}
