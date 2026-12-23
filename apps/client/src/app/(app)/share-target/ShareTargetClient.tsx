"use client";

import { linkTrackAudios } from "@/actions/track-audios";
import { createTrack } from "@/actions/tracks";
import { AppLink } from "@/components/navigation/AppLink";
import { uploadAsset } from "@/components/uploads/upload-client";
import { clientGetTrackSummaries } from "@/lib/client-api";
import { createNoteClient } from "@/lib/notes-client";
import { hrefFromParsedRoute, noteHref, PROJECTS_HREF } from "@/lib/utils";
import { Disc, Music, Notebook } from "@backshelf/icons";
import type { NewNote, TrackSummary } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { useFormat } from "@workspace/ui/components/format-provider";
import { Input } from "@workspace/ui/components/input";
import { Textarea } from "@workspace/ui/components/textarea";
import { LABEL, SECTION_TITLE } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  clearSharedPayload,
  readSharedPayload,
  type SharedPayload,
} from "./share-target-store";

export type ShareTargetProject = {
  id: number;
  name: string;
};

type ShareActionMode = "new-track" | "existing-track" | "note";

function titleFromFilename(name: string): string {
  return name.replace(/\.[^/.]+$/, "").trim() || "Untitled track";
}

function buildNoteBody(
  title: string,
  text: string,
  url: string
): NewNote["body"] {
  const lines = [title.trim(), text.trim(), url.trim()]
    .filter(Boolean)
    .flatMap((part) => part.split(/\r?\n/))
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return [{ type: "paragraph", content: [] }];
  }

  return lines.map((line) => ({
    type: "paragraph",
    content: [{ type: "text", text: line, styles: {} }],
  }));
}

export function ShareTargetClient({
  projects,
  defaultProjectId,
  initialTitle,
  initialText,
  initialUrl,
}: {
  projects: ShareTargetProject[];
  defaultProjectId: number | null;
  initialTitle?: string;
  initialText?: string;
  initialUrl?: string;
}) {
  const router = useRouter();
  const format = useFormat();
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<SharedPayload | null>(null);
  const [mode, setMode] = useState<ShareActionMode>("new-track");
  const [projectId, setProjectId] = useState<number | null>(
    defaultProjectId ?? projects[0]?.id ?? null
  );
  const [trackTitle, setTrackTitle] = useState("");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [tracksState, setTracksState] = useState<{
    projectId: number;
    items: TrackSummary[];
  } | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const uploadedByProjectRef = useRef<{
    projectId: number;
    assetIds: number[];
    createdTrackId: number | null;
  } | null>(null);

  const tracks = tracksState?.projectId === projectId ? tracksState.items : [];
  const loadingTracks =
    mode === "existing-track" &&
    projectId !== null &&
    tracksState?.projectId !== projectId;

  useEffect(() => {
    let active = true;
    void readSharedPayload({
      title: initialTitle,
      text: initialText,
      url: initialUrl,
    }).then((found) => {
      if (!active) return;
      setPayload(found);
      if (found) {
        const hasAudio = found.files.length > 0;
        const firstFile = found.files[0];
        setMode(hasAudio && projects.length > 0 ? "new-track" : "note");
        setTrackTitle(
          found.title || (firstFile ? titleFromFilename(firstFile.name) : "")
        );
        setNoteTitle(found.title);
        setNoteBody(
          [found.text, found.url].filter((part) => part.length > 0).join("\n")
        );
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [initialText, initialTitle, initialUrl, projects.length]);

  useEffect(() => {
    if (mode !== "existing-track" || projectId === null) return;
    let active = true;
    void clientGetTrackSummaries(projectId).then((res) => {
      if (!active) return;
      if (isActionError(res)) {
        toast.error(res.error);
        setTracksState({ projectId, items: [] });
        setSelectedTrackId(null);
        return;
      }
      setTracksState({ projectId, items: res });
      setSelectedTrackId((prev) =>
        prev != null && res.some((t) => t.id === prev)
          ? prev
          : (res[0]?.id ?? null)
      );
    });
    return () => {
      active = false;
    };
  }, [mode, projectId]);

  const handleDiscard = async () => {
    await clearSharedPayload();
    router.push(PROJECTS_HREF);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!payload || submitting) return;

    if (mode === "note") {
      setSubmitting(true);
      try {
        const body = buildNoteBody(noteTitle, noteBody, "");
        const res = await createNoteClient({ body });
        if (!res.data || res.error) {
          toast.error("Could not save note");
          return;
        }
        await clearSharedPayload();
        toast.success("Saved to notes");
        router.push(noteHref(res.data.id));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (projectId === null) {
      toast.error("Choose a project first");
      return;
    }
    if (payload.files.length === 0) {
      toast.error("No audio files were shared");
      return;
    }

    setSubmitting(true);
    setProgress(0);
    try {
      if (mode === "existing-track" && selectedTrackId === null) {
        toast.error("Choose a track first");
        return;
      }

      // Upload assets before creating a new track so a failed upload never
      // leaves an orphan track behind; reuse already-uploaded assets/track on retry.
      const prev =
        uploadedByProjectRef.current?.projectId === projectId
          ? uploadedByProjectRef.current
          : null;
      const uploadedIds = prev ? [...prev.assetIds] : [];
      for (let i = uploadedIds.length; i < payload.files.length; i += 1) {
        const file = payload.files[i]!;
        const uploaded = await uploadAsset(file, projectId, (fraction) => {
          setProgress((i + fraction) / payload.files.length);
        });
        if (isActionError(uploaded)) {
          uploadedByProjectRef.current = {
            projectId,
            assetIds: uploadedIds,
            createdTrackId: prev?.createdTrackId ?? null,
          };
          toast.error(uploaded.error);
          return;
        }
        uploadedIds.push(uploaded.id);
      }

      let targetTrackId = selectedTrackId;
      if (mode === "new-track") {
        targetTrackId = prev?.createdTrackId ?? null;
        if (targetTrackId === null) {
          const title =
            trackTitle.trim() || titleFromFilename(payload.files[0]!.name);
          const created = await createTrack({ projectId, title });
          if (isActionError(created)) {
            uploadedByProjectRef.current = {
              projectId,
              assetIds: uploadedIds,
              createdTrackId: null,
            };
            toast.error(created.error);
            return;
          }
          targetTrackId = created.id;
        }
      }

      if (targetTrackId === null) {
        toast.error("Choose a track first");
        return;
      }

      const linked = await linkTrackAudios(targetTrackId, uploadedIds);
      if (isActionError(linked)) {
        uploadedByProjectRef.current = {
          projectId,
          assetIds: uploadedIds,
          createdTrackId: mode === "new-track" ? targetTrackId : null,
        };
        toast.error(linked.error);
        return;
      }

      uploadedByProjectRef.current = null;
      await clearSharedPayload();
      toast.success(
        mode === "new-track"
          ? "Created track with shared audio"
          : "Added version to track"
      );
      router.push(
        hrefFromParsedRoute(
          { kind: "track", trackId: targetTrackId },
          projectId
        )
      );
    } finally {
      setSubmitting(false);
      setProgress(null);
    }
  };

  if (loading) {
    return (
      <p role="status" className={cn(LABEL, "text-ink-soft")}>
        Reading shared items…
      </p>
    );
  }

  if (!payload) {
    return (
      <div className="flex flex-col items-start gap-4 border-t border-rule pt-6">
        <p className="text-body text-ink-soft">
          Nothing was shared yet. Share an audio file or text snippet from
          another app to import it here.
        </p>
        <Button variant="outline" asChild>
          <AppLink href={PROJECTS_HREF}>Go to projects</AppLink>
        </Button>
      </div>
    );
  }

  const hasAudio = payload.files.length > 0;
  const hasNoteContent = Boolean(payload.title || payload.text || payload.url);
  const canImportAudio = hasAudio && projects.length > 0;

  if (hasAudio && !canImportAudio && !hasNoteContent) {
    return (
      <div className="flex flex-col items-start gap-4 border-t border-rule pt-6">
        <p className="text-body text-ink-soft">
          You do not have an editable project to import this audio into yet.
          Create or join a project as an editor, then share the file again.
        </p>
        <div className="flex items-center gap-3">
          <Button variant="outline" asChild>
            <AppLink href={PROJECTS_HREF}>Go to projects</AppLink>
          </Button>
          <Button type="button" variant="ghost" onClick={handleDiscard}>
            Discard
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-8">
      {hasAudio && (
        <section className="flex flex-col gap-2 border-t border-rule pt-4">
          <h2 className={SECTION_TITLE}>Shared audio</h2>
          <ul className="divide-y divide-rule border-b border-rule">
            {payload.files.map((file) => (
              <li
                key={`${file.name}-${file.size}`}
                className="flex items-center justify-between gap-4 py-2.5"
              >
                <span className="truncate font-mono text-body text-ink">
                  {file.name}
                </span>
                <span className="shrink-0 font-mono text-small text-ink-soft">
                  {format.bytes(file.size)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h2 className={SECTION_TITLE}>Destination</h2>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {canImportAudio && (
            <>
              <button
                type="button"
                role="radio"
                aria-checked={mode === "new-track"}
                onClick={() => setMode("new-track")}
                className={cn(
                  "flex min-h-11 items-center gap-2 rounded-md border px-3 text-small motion-ink",
                  mode === "new-track"
                    ? "border-art bg-paper-sunk text-ink"
                    : "border-rule text-ink-soft"
                )}
              >
                <Music className="size-4 shrink-0" />
                Create new track
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={mode === "existing-track"}
                onClick={() => setMode("existing-track")}
                className={cn(
                  "flex min-h-11 items-center gap-2 rounded-md border px-3 text-small motion-ink",
                  mode === "existing-track"
                    ? "border-art bg-paper-sunk text-ink"
                    : "border-rule text-ink-soft"
                )}
              >
                <Disc className="size-4 shrink-0" />
                Add version to track
              </button>
            </>
          )}
          {(!hasAudio || payload.title || payload.text || payload.url) && (
            <button
              type="button"
              role="radio"
              aria-checked={mode === "note"}
              onClick={() => setMode("note")}
              className={cn(
                "flex min-h-11 items-center gap-2 rounded-md border px-3 text-small motion-ink",
                mode === "note"
                  ? "border-art bg-paper-sunk text-ink"
                  : "border-rule text-ink-soft"
              )}
            >
              <Notebook className="size-4 shrink-0" />
              Save as note
            </button>
          )}
        </div>
      </section>

      {mode !== "note" && (
        <section className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className={cn(LABEL, "text-ink-soft")}>Project</span>
            <select
              value={projectId ?? ""}
              onChange={(event) =>
                setProjectId(Number(event.target.value) || null)
              }
              className="min-h-11 rounded-md border border-rule bg-paper px-3 text-body text-ink outline-none focus-visible:border-art coarse:text-lead"
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>

          {mode === "new-track" ? (
            <label className="flex flex-col gap-1.5">
              <span className={cn(LABEL, "text-ink-soft")}>Track title</span>
              <Input
                value={trackTitle}
                onChange={(event) => setTrackTitle(event.target.value)}
                placeholder="Untitled track"
                required
              />
            </label>
          ) : (
            <label className="flex flex-col gap-1.5">
              <span className={cn(LABEL, "text-ink-soft")}>Track</span>
              {loadingTracks ? (
                <p className="text-small text-ink-soft">Loading tracks…</p>
              ) : tracks.length === 0 ? (
                <p className="text-small text-ink-soft">
                  This project has no tracks yet. Create a new track instead.
                </p>
              ) : (
                <select
                  value={selectedTrackId ?? ""}
                  onChange={(event) =>
                    setSelectedTrackId(Number(event.target.value) || null)
                  }
                  className="min-h-11 rounded-md border border-rule bg-paper px-3 text-body text-ink outline-none focus-visible:border-art coarse:text-lead"
                >
                  {tracks.map((track) => (
                    <option key={track.id} value={track.id}>
                      {track.title}
                    </option>
                  ))}
                </select>
              )}
            </label>
          )}
        </section>
      )}

      {mode === "note" && (
        <section className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className={cn(LABEL, "text-ink-soft")}>Title</span>
            <Input
              value={noteTitle}
              onChange={(event) => setNoteTitle(event.target.value)}
              placeholder="Optional title"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={cn(LABEL, "text-ink-soft")}>Note</span>
            <Textarea
              rows={6}
              value={noteBody}
              onChange={(event) => setNoteBody(event.target.value)}
              placeholder="Shared text or link"
            />
          </label>
        </section>
      )}

      {progress !== null && (
        <div className="flex flex-col gap-1.5" role="status">
          <span className={cn(LABEL, "text-ink-soft")}>
            Uploading · {Math.round(progress * 100)}%
          </span>
          <div className="h-1 w-full overflow-hidden rounded-full bg-paper-sunk">
            <div
              className="h-full bg-art transition-[width] duration-(--dur-quick)"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex items-center gap-3">
        <Button
          type="submit"
          disabled={
            submitting ||
            (mode === "existing-track" && selectedTrackId === null)
          }
        >
          {submitting
            ? "Importing…"
            : mode === "new-track"
              ? "Create track & upload"
              : mode === "existing-track"
                ? "Add version"
                : "Save note"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={handleDiscard}
          disabled={submitting}
        >
          Discard
        </Button>
      </div>
    </form>
  );
}
