"use client";

import {
  createSharelink,
  getShareOptions,
  updateSharelink,
  updateSharelinkTracks,
} from "@/actions/sharelinks";
import { useSetting } from "@/lib/settings/provider";
import type { ShareCommentPrivacy } from "@workspace/settings/groups/project-sharing";
import { useCopyText } from "@/components/copy-text/CopyTextProvider";
import { LinkReachNote } from "@/components/sharing/LinkReachNote";
import { ShareVersionPicker } from "@/components/sharing/ShareVersionPicker";
import { useOrigin } from "@/hooks/use-origin";
import {
  defaultAudio,
  fromDateInputValue,
  NEVER_EXPIRES,
  hasExpired,
  neverExpires,
  SHARE_TYPE_DESCRIPTIONS,
  SHARE_TYPE_LABELS,
  sharePath,
  toDateInputValue,
} from "@/lib/share-links";
import type {
  ActionError,
  ManagedSharelink,
  NewShareRequest,
  ShareOption,
  ShareOptions,
  Sharelink,
} from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { FieldError } from "@workspace/ui/components/field";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Switch } from "@workspace/ui/components/switch";
import { Textarea } from "@workspace/ui/components/textarea";
import { cn } from "@workspace/ui/lib/utils";
import { LABEL } from "@workspace/ui/lib/shell";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

type ShareType = Sharelink["shareType"];

type Draft = {
  shareType: ShareType;
  /** What the team calls the link; guests never see it. */
  label: string;
  title: string;
  description: string;
  expires: boolean;
  expiresOn: string;
  hasPassword: boolean;
  /** A new password. Blank leaves the one a link already has. */
  password: string;
  showTeamComments: boolean;
  privateComments: boolean;
  downloadsEnabled: boolean;
  /** The chosen version of each track, keyed by track id. Snapshots only. */
  versions: Record<number, number>;
  /** What each track is called once frozen, keyed by track id. */
  titles: Record<number, string>;
};

/** What a new link starts from: the project's sharing settings. */
type ShareDefaults = {
  kind: ShareType;
  expiresDays: number | null;
  commentPrivacy: ShareCommentPrivacy;
  downloads: boolean;
};

/** The day a date field offers when the project's links never expire by default. */
const FALLBACK_EXPIRY_DAYS = 30;

function expiryIn(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toDateInputValue(date.toISOString());
}

function draftFrom(
  link: ManagedSharelink | undefined,
  defaults: ShareDefaults,
  version: SharedVersion | undefined
): Draft {
  if (!link) {
    return {
      shareType: version ? "snapshot" : defaults.kind,
      label: "",
      title: "",
      description: "",
      expires: defaults.expiresDays !== null,
      expiresOn: expiryIn(defaults.expiresDays ?? FALLBACK_EXPIRY_DAYS),
      hasPassword: false,
      password: "",
      showTeamComments: false,
      privateComments: defaults.commentPrivacy === "private",
      downloadsEnabled: defaults.downloads,
      versions: version ? { [version.trackId]: version.trackAudioId } : {},
      titles: {},
    };
  }

  const expires = !neverExpires(link.expiresAt);
  return {
    shareType: link.shareType,
    label: link.label ?? "",
    title: link.title ?? "",
    description: link.description ?? "",
    expires,
    expiresOn: expires
      ? toDateInputValue(link.expiresAt)
      : expiryIn(defaults.expiresDays ?? FALLBACK_EXPIRY_DAYS),
    hasPassword: link.hasPassword,
    password: "",
    showTeamComments: link.showTeamComments,
    privateComments: link.isCommentsPrivate,
    downloadsEnabled: link.isDownloadsEnabled,
    versions: Object.fromEntries(
      link.tracks
        .map((track) => [track.trackAudio.trackId, track.trackAudio.id])
        .filter(([trackId, audioId]) => trackId != null && audioId != null)
    ),
    titles: Object.fromEntries(
      link.tracks
        .map((track) => [track.trackAudio.trackId, track.title ?? ""])
        .filter(([trackId]) => trackId != null)
    ),
  };
}

type SnapshotOverrides = NonNullable<NewShareRequest["snapshotOverrides"]>;

/**
 * The versions a snapshot commits, in the entity's own running order, each
 * under the name a guest should see. A track share sets no per-track name:
 * the share's own title is what its single track is called.
 */
function chosenVersions(
  draft: Draft,
  options: ShareOption[],
  entityType: NewShareRequest["entityType"]
): SnapshotOverrides["trackAudios"] {
  return options.flatMap((track) => {
    const id = draft.versions[track.id] ?? defaultAudio(track)?.id;
    if (id == null) return [];
    const title =
      entityType === "collection" ? draft.titles[track.id]?.trim() : "";
    return [{ id, ...(title && { title }) }];
  });
}

const expiresAtFrom = (draft: Draft) =>
  draft.expires ? fromDateInputValue(draft.expiresOn) : NEVER_EXPIRES;

/** The date a link already has, which saving something else about it keeps. */
const keepsExpiry = (draft: Draft, link: ManagedSharelink | undefined) =>
  link !== undefined &&
  draft.expires === !neverExpires(link.expiresAt) &&
  (!draft.expires || draft.expiresOn === toDateInputValue(link.expiresAt));

/** What is wrong with the chosen date, or null. */
function expiryProblem(
  draft: Draft,
  link: ManagedSharelink | undefined
): string | null {
  if (!draft.expires || keepsExpiry(draft, link)) return null;
  const expiresAt = fromDateInputValue(draft.expiresOn);
  if (!expiresAt) return "Choose a valid expiry date or turn off expiry.";
  return hasExpired(expiresAt)
    ? "That date has passed. Choose today or later."
    : null;
}

const MIN_PASSWORD = 6;

function passwordProblem(
  draft: Draft,
  link: ManagedSharelink | undefined
): string | null {
  if (!draft.hasPassword) return null;
  if (!draft.password && link?.hasPassword) return null;
  return draft.password.length < MIN_PASSWORD
    ? `Use at least ${MIN_PASSWORD} characters.`
    : null;
}

/** The password half of an edit: a new one, none any more, or no change. */
function passwordPatch(
  draft: Draft,
  link: ManagedSharelink
): { password?: string | null } {
  if (!draft.hasPassword) return link.hasPassword ? { password: null } : {};
  return draft.password ? { password: draft.password } : {};
}

/** The version of each track the drafted link would play. */
const playedAudios = (draft: Draft, options: ShareOption[]) =>
  options.flatMap((track) => {
    const chosen =
      draft.shareType === "snapshot"
        ? track.audios.find((audio) => audio.id === draft.versions[track.id])
        : undefined;
    return chosen ?? defaultAudio(track) ?? [];
  });

/** What the switch for the team's comments would let a guest read. */
function teamCommentsHint(count: number, shown: boolean): string {
  if (count === 0) {
    return "Comments made in the app, and who wrote them. There are none yet.";
  }
  const comments = pluralizeCount(count, "team comment");
  return shown
    ? `${comments} will be visible, with the names of who wrote them, and so will new ones.`
    : `${comments} on what this plays, hidden from guests.`;
}

/** The one version a link is being made for, from that version's own menu. */
export type SharedVersion = { trackId: number; trackAudioId: number };

/**
 * Creates a share link, or edits one that exists. The two differ only in what
 * they commit, so the fields, the copy and the version picker are written once.
 */
export function ShareDialog({
  entityType,
  entityId,
  link,
  version,
  open,
  onOpenChange,
}: {
  entityType: NewShareRequest["entityType"];
  entityId: number;
  link?: ManagedSharelink;
  /** Starts a new link as a snapshot of this version. */
  version?: SharedVersion;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const origin = useOrigin();
  const copyText = useCopyText();
  const defaults: ShareDefaults = {
    kind: useSetting("project-sharing.shareKind"),
    expiresDays: useSetting("project-sharing.shareExpiresDays"),
    commentPrivacy: useSetting("project-sharing.shareCommentPrivacy"),
    downloads: useSetting("project-sharing.shareDownloads"),
  };
  const [draft, setDraft] = useState<Draft>(() =>
    draftFrom(link, defaults, version)
  );
  const entityKey = `${entityType}:${entityId}`;
  const [optionsFetch, setOptionsFetch] = useState<
    | { key: string; status: "ready"; options: ShareOptions }
    | { key: string; status: "error"; error: string }
    | null
  >(null);
  const [saving, setSaving] = useState(false);
  // A password is only told off for being short once it has been submitted.
  const [attempted, setAttempted] = useState(false);

  const optionsStatus: "loading" | "ready" | "error" =
    optionsFetch?.key === entityKey ? optionsFetch.status : "loading";
  const ready =
    optionsFetch?.key === entityKey && optionsFetch.status === "ready"
      ? optionsFetch.options
      : null;
  const options: ShareOption[] = ready?.tracks ?? [];
  const optionsError =
    optionsFetch?.key === entityKey && optionsFetch.status === "error"
      ? optionsFetch.error
      : null;

  const patch = useCallback(
    (fields: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...fields })),
    []
  );

  // Opening the dialog, or handing it a different entity/link while open,
  // starts the draft over from that link. Reset during render so a stale
  // draft never paints.
  const [draftSource, setDraftSource] = useState({
    open,
    link,
    entityType,
    entityId,
  });
  if (
    draftSource.open !== open ||
    draftSource.link !== link ||
    draftSource.entityType !== entityType ||
    draftSource.entityId !== entityId
  ) {
    setDraftSource({ open, link, entityType, entityId });
    setAttempted(false);
    if (open) setDraft(draftFrom(link, defaults, version));
  }

  const played = playedAudios(draft, options);
  const teamComments = played.reduce(
    (sum, audio) => sum + audio.teamComments,
    0
  );
  const only =
    entityType === "track" && draft.shareType === "snapshot" ? played[0] : null;
  const dateProblem = expiryProblem(draft, link);
  const secretProblem = passwordProblem(draft, link);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    void getShareOptions(entityType, entityId)
      .then((result) => {
        if (cancelled) return;
        if (isActionError(result)) {
          setOptionsFetch({
            key: entityKey,
            status: "error",
            error: result.error,
          });
        } else {
          setOptionsFetch({ key: entityKey, status: "ready", options: result });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setOptionsFetch({
          key: entityKey,
          status: "error",
          error: "Could not load audio versions for this snapshot.",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [open, entityType, entityId, entityKey]);

  const commit = async (): Promise<Sharelink | ActionError> => {
    const snapshotOverrides =
      draft.shareType === "snapshot"
        ? {
            title: draft.title.trim(),
            trackAudios: chosenVersions(draft, options, entityType),
          }
        : undefined;

    if (!link) {
      return createSharelink(draft.shareType, {
        entityType,
        entityId,
        expiresAt: expiresAtFrom(draft),
        label: draft.label.trim() || undefined,
        description: draft.description.trim() || undefined,
        password: draft.hasPassword ? draft.password : undefined,
        showTeamComments: draft.showTeamComments,
        privateComments: draft.privateComments,
        downloadsEnabled: draft.downloadsEnabled,
        snapshotOverrides,
      });
    }

    const updated = await updateSharelink(link.token, {
      label: draft.label.trim() || null,
      description: draft.description.trim() || null,
      ...(!keepsExpiry(draft, link) && { expiresAt: expiresAtFrom(draft) }),
      ...passwordPatch(draft, link),
      showTeamComments: draft.showTeamComments,
      privateComments: draft.privateComments,
      downloadsEnabled: draft.downloadsEnabled,
    });

    if (isActionError(updated) || !snapshotOverrides) return updated;

    return updateSharelinkTracks(link.token, snapshotOverrides);
  };

  const save = async () => {
    if (draft.shareType === "snapshot") {
      if (optionsStatus === "loading") return;
      if (optionsStatus === "error") {
        toast.error(
          optionsError ?? "Could not load audio versions for this snapshot."
        );
        return;
      }
      if (options.length === 0) {
        toast.error("This has no audio to freeze into a snapshot yet");
        return;
      }
    }
    const problem = dateProblem ?? secretProblem;
    if (problem !== null) {
      setAttempted(true);
      toast.error(problem);
      return;
    }

    setSaving(true);
    let result: Sharelink | ActionError;
    try {
      result = await commit();
    } catch {
      toast.error(
        link ? "Could not update share link" : "Could not create share link"
      );
      return;
    } finally {
      setSaving(false);
    }

    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }

    if (link) {
      toast.success("Share link updated");
      onOpenChange(false);
      return;
    }

    const url = `${origin}${sharePath(result.token)}`;
    const copied = await copyText(url);
    if (copied) {
      toast.success("Share link created and copied");
    } else {
      toast.success("Share link created", {
        action: {
          label: "Copy link",
          onClick: () => {
            void copyText(url, { success: "Share link copied" });
          },
        },
      });
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex flex-col bg-paper sm:max-w-lg">
        <DialogTitle>{link ? "Edit share link" : "Share"}</DialogTitle>
        <DialogDescription>
          Anyone holding the link can play this {entityType} without an account.
          {ready?.by && ` They see it as by ${ready.by}.`}
        </DialogDescription>
        <LinkReachNote />

        <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1">
          {only && (
            <p className="text-small text-ink">
              Sharing v{only.version}
              {only.fileName && `, ${only.fileName}`}
            </p>
          )}
          {ready && options.length === 0 && (
            <p role="status" className="text-small text-warn">
              This has no audio yet. Guests will see an empty page until you add
              some.
            </p>
          )}
          {!link && (
            <fieldset className="flex flex-col gap-2">
              <legend className={cn(LABEL, "mb-1.5 text-ink-soft")}>
                WHAT THE LINK PLAYS
              </legend>
              {(["connected", "snapshot"] as const).map((shareType) => (
                <label
                  key={shareType}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-md border p-3 motion-ink",
                    draft.shareType === shareType
                      ? "border-ink bg-ink/4"
                      : "border-rule hover:bg-ink/4"
                  )}
                >
                  <input
                    type="radio"
                    name="shareType"
                    className="mt-1 accent-[var(--ink)]"
                    checked={draft.shareType === shareType}
                    onChange={() => patch({ shareType })}
                  />
                  <span className="min-w-0">
                    <span className="block text-body text-ink">
                      {SHARE_TYPE_LABELS[shareType]}
                    </span>
                    <span className="block text-micro text-ink-soft">
                      {SHARE_TYPE_DESCRIPTIONS[shareType]}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          {draft.shareType === "snapshot" && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="share-title">Title guests see</Label>
                <Input
                  id="share-title"
                  value={draft.title}
                  placeholder="Leave blank to use the current title"
                  onChange={(e) => patch({ title: e.target.value })}
                />
              </div>
              {optionsStatus === "loading" ? (
                <p className="text-small text-ink-soft">
                  Loading audio versions…
                </p>
              ) : optionsStatus === "error" ? (
                <p role="alert" className="text-small text-danger">
                  {optionsError}
                </p>
              ) : (
                <ShareVersionPicker
                  options={options}
                  chosen={draft.versions}
                  onChange={(trackId, audioId) =>
                    patch({
                      versions: { ...draft.versions, [trackId]: audioId },
                    })
                  }
                  titles={
                    entityType === "collection" ? draft.titles : undefined
                  }
                  onTitleChange={(trackId, title) =>
                    patch({ titles: { ...draft.titles, [trackId]: title } })
                  }
                />
              )}
            </>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="share-label">Who it is for</Label>
            <Input
              id="share-label"
              value={draft.label}
              maxLength={200}
              placeholder="Sent to…"
              aria-describedby="share-label-hint"
              onChange={(e) => patch({ label: e.target.value })}
            />
            <span id="share-label-hint" className="text-micro text-ink-soft">
              Only your team sees this, to tell links apart.
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="share-description">Note for whoever opens it</Label>
            <Textarea
              id="share-description"
              rows={2}
              value={draft.description}
              placeholder="What you want them to listen for"
              onChange={(e) => patch({ description: e.target.value })}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="share-expires">Stops working</Label>
            <div className="flex items-center gap-3">
              <Switch
                id="share-expires"
                checked={draft.expires}
                onCheckedChange={(expires) => patch({ expires })}
              />
              <span className="text-small text-ink-soft">
                {draft.expires ? "On" : "Never"}
              </span>
              {draft.expires && (
                <Input
                  type="date"
                  aria-label="Expiry date"
                  min={expiryIn(0)}
                  aria-invalid={dateProblem !== null || undefined}
                  aria-describedby={
                    dateProblem === null ? undefined : "share-expiry-problem"
                  }
                  className="w-auto"
                  value={draft.expiresOn}
                  onChange={(e) => patch({ expiresOn: e.target.value })}
                />
              )}
            </div>
            {dateProblem !== null && (
              <FieldError id="share-expiry-problem">{dateProblem}</FieldError>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <ShareToggle
              id="share-has-password"
              label="Ask for a password"
              hint={
                link?.hasPassword
                  ? "Changing it, or turning it off and on, locks out everyone who used the old one."
                  : "Guests type it once to open the link. Send it to them separately."
              }
              checked={draft.hasPassword}
              onCheckedChange={(hasPassword) => patch({ hasPassword })}
            />
            {draft.hasPassword && (
              <Input
                type="text"
                aria-label="Link password"
                autoComplete="off"
                spellCheck={false}
                maxLength={128}
                value={draft.password}
                placeholder={
                  link?.hasPassword
                    ? "Leave blank to keep the current password"
                    : `At least ${MIN_PASSWORD} characters`
                }
                aria-invalid={
                  (attempted && secretProblem !== null) || undefined
                }
                aria-describedby={
                  attempted && secretProblem !== null
                    ? "share-password-problem"
                    : undefined
                }
                onChange={(e) => patch({ password: e.target.value })}
              />
            )}
            {attempted && secretProblem !== null && (
              <FieldError id="share-password-problem">
                {secretProblem}
              </FieldError>
            )}
          </div>

          <ShareToggle
            id="share-team-comments"
            label="Show the team's comments"
            hint={teamCommentsHint(teamComments, draft.showTeamComments)}
            checked={draft.showTeamComments}
            onCheckedChange={(showTeamComments) => patch({ showTeamComments })}
          />
          <ShareToggle
            id="share-private-comments"
            label="Keep guest comments private"
            hint="Guests don't see each other's comments, only their own and the replies to them."
            checked={draft.privateComments}
            onCheckedChange={(privateComments) => patch({ privateComments })}
          />
          <ShareToggle
            id="share-downloads"
            label="Allow downloads"
            hint={
              entityType === "collection"
                ? "Adds a download beside each track, and one for all of them."
                : "Adds a download to the share page."
            }
            checked={draft.downloadsEnabled}
            onCheckedChange={(downloadsEnabled) => patch({ downloadsEnabled })}
          />
        </div>

        <DialogFooter showCloseButton>
          <Button
            onClick={save}
            disabled={
              saving ||
              (draft.shareType === "snapshot" && optionsStatus === "loading")
            }
          >
            {saving ? "Saving…" : link ? "Save changes" : "Create link"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShareToggle({
  id,
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="min-w-0">
        <Label htmlFor={id}>{label}</Label>
        <span className="mt-0.5 block text-micro text-ink-soft">{hint}</span>
      </span>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}
