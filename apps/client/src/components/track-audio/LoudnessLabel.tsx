import { AnalysisStatus } from "@/components/track-audio/AnalysisStatus";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import { useFormat } from "@workspace/ui/components/format-provider";
import { LoudnessUnit } from "@workspace/ui/components/loudness/loudness-unit";
import { formatSignedDecimal } from "@workspace/ui/lib/loudness";
import { cn } from "@workspace/ui/lib/utils";

export function LoudnessLabel({
  audio,
  className,
}: {
  audio: TrackAudioWithAsset;
  className?: string;
}) {
  const format = useFormat();
  const { lufs, truePeakDb } = audio;

  if (lufs == null) {
    return (
      <AnalysisStatus
        key={audio.id}
        audio={audio}
        className={cn("shrink-0 text-ink-soft", className)}
      />
    );
  }

  return (
    <span className={cn("shrink-0 tabular-nums", className)}>
      {format.lufs(lufs)} <LoudnessUnit unit="LUFS" />
      {truePeakDb != null && (
        <span className={truePeakDb > 0 ? "text-warn" : undefined}>
          {" · "}
          {formatSignedDecimal(truePeakDb)} dB
          <LoudnessUnit unit="TP" compact />
        </span>
      )}
    </span>
  );
}
