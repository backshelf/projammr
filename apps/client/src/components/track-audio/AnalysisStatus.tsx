"use client";

import { analyseTrackAudio } from "@/actions/track-audios";
import { useProjectJobs } from "@/components/jobs/JobsProvider";
import { isActive } from "@/components/jobs/jobs-poll";
import { useTrackedJob } from "@/components/uploads/use-tracked-job";
import { useProjectRole } from "@/hooks/use-project-role";
import { useSetting } from "@/lib/settings/provider";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import { toast } from "sonner";

/**
 * Whether an unmeasured version is on its way to being measured. A project
 * that does not analyse on its own leaves one waiting until somebody asks, and
 * a failed analysis is not tried again, so neither may read as under way.
 * `askedJobId` is the job queued from here, which the project's live map may
 * not have heard of yet.
 */
function useMeasuring(
  audio: TrackAudioWithAsset,
  askedJobId: number | undefined
): boolean {
  const auto = useSetting("project-audio.autoAnalyse");
  const jobs = useProjectJobs().filter(
    (job) =>
      job.kind === "audio_backfill" ||
      (job.kind === "audio_analysis" && job.subjectId === audio.id)
  );
  const { job: asked, hasTrackedJob } = useTrackedJob(askedJobId);

  if (jobs.some(isActive)) return true;
  if (askedJobId !== undefined) {
    return !hasTrackedJob || (asked !== undefined && isActive(asked));
  }
  return auto && !jobs.some((job) => job.status === "failed");
}

/**
 * What stands in for a version's loudness before it is known: "measuring…"
 * while a job is on it, else that it has not been analysed, with a way to
 * start. Key it by the version's id.
 */
export function AnalysisStatus({
  audio,
  className,
}: {
  audio: TrackAudioWithAsset;
  className?: string;
}) {
  const canEdit = useProjectRole()?.can("editor") ?? false;
  const [asking, setAsking] = useState(false);
  const [askedJobId, setAskedJobId] = useState<number>();
  const measuring = useMeasuring(audio, askedJobId);

  const analyse = async () => {
    setAsking(true);
    const result = await analyseTrackAudio(audio.id);
    setAsking(false);
    if (isActionError(result)) {
      toast.error(`Couldn't analyse v${audio.version}: ${result.error}`);
      return;
    }
    setAskedJobId(result.jobId);
  };

  // Analysed, and there was nothing in it loud enough to read.
  if (!audio.analysisOutstanding) {
    return <span className={className}>no loudness reading</span>;
  }
  if (measuring || asking) {
    return <span className={className}>measuring…</span>;
  }
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      Not analysed
      {canEdit && (
        <button
          type="button"
          onClick={() => void analyse()}
          className="cursor-pointer rounded-sm text-art not-italic outline-none hover:underline focus-visible:focus-ring coarse:min-h-11"
        >
          Analyse now
        </button>
      )}
    </span>
  );
}
