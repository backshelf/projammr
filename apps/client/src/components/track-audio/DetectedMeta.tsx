"use client";

import { InlineEditActions } from "@/components/editing/InlineEditActions";
import {
  detectedKeyFields,
  tempoField,
  type KeyFields,
} from "@/components/track-audio/adopt-detected";
import { patchEntityFields } from "@/entities/mutations";
import { useMutate } from "@/hooks/use-mutate";
import { useProjectRole } from "@/hooks/use-project-role";
import { Pencil } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import { useFormat } from "@workspace/ui/components/format-provider";
import { Input } from "@workspace/ui/components/input";
import { keyParts } from "@workspace/session-diff/musical-key";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { MetadataItem } from "@workspace/ui/components/layout/metadata-item";
import { RailBlock, RailLabel } from "@workspace/ui/components/layout/rail";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";
import {
  ResponsivePicker,
  type ResponsivePickerOption,
} from "@workspace/ui/components/responsive-picker";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import { REVEAL_ON_HOVER } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useMemo, useState } from "react";
import { toast } from "sonner";

const KEY_TONICS = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

const KEY_SCALES = ["Major", "Minor"] as const;

function canonicalKeyValue(
  tonic: string | null,
  scale: string | null
): string | undefined {
  if (!tonic || !scale) return undefined;
  const cleanTonic = tonic.replace("♯", "#");
  const lower = scale.toLowerCase();
  const cleanScale =
    lower === "major" ? "Major" : lower === "minor" ? "Minor" : scale;
  return `${cleanTonic}|${cleanScale}`;
}

/** Below this, the estimator's own answer is close to a coin flip — worth
 *  showing, not worth trusting without a look. For tempo it sits between
 *  unpulsed audio, under 0.08, and a loose groove, over 0.2: the bands
 *  `packages/dsp`'s `tempo.rs` tests hold across seeds. */
const LOW_CONFIDENCE_THRESHOLD = 0.1;

const isLowConfidence = (confidence: number | null) =>
  confidence != null && confidence < LOW_CONFIDENCE_THRESHOLD;

/** A fine pointer gets a hover/focus tooltip; a coarse one, which has no
 *  hover, gets the same copy behind a tap — `LoudnessUnit`'s pattern. */
function LowConfidenceMark() {
  const coarse = useCoarsePointer();

  if (coarse) {
    return (
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Low confidence"
            className="inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-ink-faint coarse:min-h-11 coarse:min-w-6"
          >
            <span aria-hidden>?</span>
          </button>
        </PopoverTrigger>
        <PopoverContent>Low confidence</PopoverContent>
      </Popover>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <abbr tabIndex={0} className="text-ink-faint no-underline">
          ?
        </abbr>
      </TooltipTrigger>
      <TooltipContent>Low confidence</TooltipContent>
    </Tooltip>
  );
}

/**
 * One rail cell as a viewer reads it: the track's own value when it has one,
 * otherwise the primary version's detected value in faint ink with a
 * `detected` hint and a `?` under {@link LOW_CONFIDENCE_THRESHOLD}.
 */
function ReadOnlyField({
  label,
  ownValue,
  detectedValue,
  confidence,
  tabular,
}: {
  label: string;
  ownValue: string | null;
  detectedValue: string | null;
  confidence: number | null;
  tabular?: boolean;
}) {
  return (
    <div>
      <RailLabel>{label}</RailLabel>
      {ownValue || !detectedValue ? (
        <MetadataItem>
          {tabular && ownValue ? (
            <span className="tabular-nums">{ownValue}</span>
          ) : (
            ownValue
          )}
        </MetadataItem>
      ) : (
        <p className="flex items-baseline gap-1.5 text-small">
          <span className={cn("text-ink-faint", tabular && "tabular-nums")}>
            {detectedValue}
          </span>
          {isLowConfidence(confidence) && <LowConfidenceMark />}
          <span className="text-micro text-ink-faint">detected</span>
        </p>
      )}
    </div>
  );
}

/**
 * The rail's KEY · BPM block: what a person gave the track, else what its main
 * session says (`deriveTrackMusicMeta`), else what was heard in the primary
 * version. An editor can set either on any track, with a set or without one,
 * or adopt the detected value in one press; both write to the track itself, so
 * the answer stays when the set or the bounce changes.
 */
export function DetectedMeta({
  trackId,
  ownKey,
  ownBpm,
  typed,
  detectedKey,
  keyConfidence,
  detectedBpm,
  bpmConfidence,
}: {
  trackId: number;
  /** The two halves of the track's own key, `keyTonic`/`keyScale`. */
  ownKey: { tonic: string | null; scale: string | null };
  ownBpm: string | null;
  /** Which of the two a person gave the track, so can be cleared again; the
   *  other comes from its main session. */
  typed: { key: boolean; bpm: boolean };
  detectedKey: string | null;
  keyConfidence: number | null;
  detectedBpm: number | null;
  bpmConfidence: number | null;
}) {
  const format = useFormat();
  const canEdit = useProjectRole()?.can?.("editor") ?? false;
  const detected = detectedKey ? keyParts(detectedKey) : null;

  const key = {
    ownValue: format.key(ownKey.tonic, ownKey.scale),
    detectedValue: detected && format.key(detected.tonic, detected.scale),
    confidence: keyConfidence,
  };
  const bpm = {
    ownValue: ownBpm && format.tempo(ownBpm),
    detectedValue: detectedBpm != null ? format.tempo(detectedBpm) : null,
    confidence: bpmConfidence,
  };

  return (
    <RailBlock grid>
      {canEdit ? (
        <>
          <KeyField
            {...key}
            trackId={trackId}
            ownKey={ownKey}
            typed={typed.key}
            adoptable={detectedKey ? detectedKeyFields(detectedKey) : null}
          />
          <BpmField
            {...bpm}
            trackId={trackId}
            ownBpm={ownBpm}
            typed={typed.bpm}
            adoptable={detectedBpm != null ? tempoField(detectedBpm) : null}
          />
        </>
      ) : (
        <>
          <ReadOnlyField label="KEY" {...key} />
          <ReadOnlyField label="BPM" {...bpm} tabular />
        </>
      )}
    </RailBlock>
  );
}

function KeyField({
  trackId,
  ownKey,
  ownValue,
  typed,
  detectedValue,
  confidence,
  adoptable,
}: {
  trackId: number;
  ownKey: { tonic: string | null; scale: string | null };
  ownValue: string | null;
  typed: boolean;
  detectedValue: string | null;
  confidence: number | null;
  /** What `Adopt` writes; null when the detected key names no mode. */
  adoptable: KeyFields | null;
}) {
  const format = useFormat();
  const mutate = useMutate();
  const [saving, setSaving] = useState(false);
  const [adopting, setAdopting] = useState(false);

  const keyOptions = useMemo<ResponsivePickerOption[]>(
    () =>
      KEY_TONICS.flatMap((tonic) =>
        KEY_SCALES.map((scale) => {
          const formatted = format.key(tonic, scale) ?? `${tonic} ${scale}`;
          return {
            value: `${tonic}|${scale}`,
            label: formatted,
            searchText: `${formatted} ${tonic} ${scale}`,
          };
        })
      ),
    [format]
  );

  const currentValue = canonicalKeyValue(ownKey.tonic, ownKey.scale);

  const selectKey = async (encoded: string) => {
    const [rootNote, scale] = encoded.split("|");
    if (!rootNote || !scale) return;
    setSaving(true);
    const result = await mutate(
      patchEntityFields("track", trackId, { rootNote, scale })
    );
    setSaving(false);
    if (isActionError(result)) {
      toast.error(`Couldn't update key: ${result.error}`);
    }
  };

  const clearKey = async () => {
    setSaving(true);
    const result = await mutate(
      patchEntityFields("track", trackId, { rootNote: null, scale: null })
    );
    setSaving(false);
    if (isActionError(result)) {
      toast.error(`Couldn't clear key: ${result.error}`);
    }
  };

  const adopt = async () => {
    if (!adoptable) return;
    setAdopting(true);
    const result = await mutate(patchEntityFields("track", trackId, adoptable));
    setAdopting(false);
    if (isActionError(result)) {
      toast.error(`Couldn't adopt the detected key: ${result.error}`);
    }
  };

  const pickerTrigger = ownValue ? (
    <button
      type="button"
      disabled={saving}
      aria-label={`${ownValue} — Edit key`}
      className={cn(
        "group relative -mx-1 flex w-full items-center justify-between rounded-md px-1 py-0.5 text-left font-mono text-small text-ink-soft motion-ink",
        "hover:bg-ink/4 hover:text-ink focus-visible:bg-ink/4 focus-visible:focus-ring",
        "coarse:min-h-11 coarse:pr-6"
      )}
    >
      <span className="truncate">{ownValue}</span>
      <Pencil
        size={14}
        aria-hidden
        className={cn("shrink-0 text-ink-faint", REVEAL_ON_HOVER)}
      />
    </button>
  ) : detectedValue ? (
    <button
      type="button"
      disabled={saving}
      aria-label="Edit key"
      className="inline-flex size-6 items-center justify-center rounded-sm text-ink-faint hover:text-ink focus-visible:focus-ring coarse:size-11"
    >
      <Pencil size={13} aria-hidden />
    </button>
  ) : (
    <button
      type="button"
      disabled={saving}
      aria-label="Add key — Edit key"
      className={cn(
        "-mx-1 w-full rounded-md px-1 py-0.5 text-left font-mono text-small text-ink-faint italic motion-ink",
        "hover:bg-ink/4 hover:text-ink-soft focus-visible:focus-ring",
        "coarse:min-h-11"
      )}
    >
      Add key
    </button>
  );

  const picker = (
    <ResponsivePicker
      title="Key"
      options={keyOptions}
      value={currentValue}
      onSelect={(val) => void selectKey(val)}
      searchable
      searchPlaceholder="Search key…"
      showClear={typed}
      clearLabel="Clear key"
      onClear={() => void clearKey()}
      trigger={pickerTrigger}
    />
  );

  if (!ownValue && detectedValue) {
    const lowConfidence = isLowConfidence(confidence);
    return (
      <div>
        <RailLabel>KEY</RailLabel>
        <div
          data-adopting={adopting ? "" : undefined}
          className="group/adopt flex flex-wrap items-baseline gap-1.5 text-small"
        >
          <span className="text-ink-faint motion-settle group-data-adopting/adopt:text-ink">
            {detectedValue}
          </span>
          <span className="flex items-baseline gap-1.5 motion-settle group-data-adopting/adopt:opacity-0 coarse:items-center coarse:gap-2.5">
            {lowConfidence && <LowConfidenceMark />}
            <span className="text-micro text-ink-faint">detected</span>
            {adoptable && (
              <button
                type="button"
                disabled={adopting}
                onClick={adopt}
                className="inline-flex cursor-pointer items-center text-micro text-art hover:underline focus-visible:underline disabled:pointer-events-none coarse:min-h-11 coarse:px-1.5"
              >
                Adopt
              </button>
            )}
            {picker}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div>
      <RailLabel>KEY</RailLabel>
      {picker}
    </div>
  );
}

function BpmField({
  trackId,
  ownBpm,
  ownValue,
  typed,
  detectedValue,
  confidence,
  adoptable,
}: {
  trackId: number;
  ownBpm: string | null;
  ownValue: string | null;
  typed: boolean;
  detectedValue: string | null;
  confidence: number | null;
  /** What `Adopt` writes. */
  adoptable: { tempo: string } | null;
}) {
  const isMobile = useIsMobile();
  const mutate = useMutate();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(ownBpm ?? "");
  const [saving, setSaving] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const begin = () => {
    setDraft(ownBpm ?? "");
    setError(null);
    setEditing(true);
  };

  const cancel = () => {
    setDraft(ownBpm ?? "");
    setError(null);
    setEditing(false);
  };

  const save = async () => {
    const trimmed = draft.trim();
    let nextTempo: string | null = null;
    if (trimmed !== "") {
      const num = Number(trimmed);
      if (!Number.isFinite(num) || num <= 0 || num > 999) {
        setError("Enter a valid BPM");
        return;
      }
      nextTempo = tempoField(num).tempo;
    } else if (!typed) {
      // Nothing of the track's own to clear.
      cancel();
      return;
    }

    setSaving(true);
    const result = await mutate(
      patchEntityFields("track", trackId, { tempo: nextTempo })
    );
    setSaving(false);
    if (isActionError(result)) {
      setError(result.error);
      return;
    }
    setEditing(false);
    setError(null);
  };

  const adopt = async () => {
    if (!adoptable) return;
    setAdopting(true);
    const result = await mutate(patchEntityFields("track", trackId, adoptable));
    setAdopting(false);
    if (isActionError(result)) {
      toast.error(`Couldn't adopt the detected BPM: ${result.error}`);
    }
  };

  if (editing) {
    return (
      <div>
        <RailLabel>BPM</RailLabel>
        <div className="flex items-center gap-1">
          <Input
            type="number"
            inputMode="decimal"
            min={1}
            max={999}
            step="any"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void save();
              } else if (e.key === "Escape") {
                cancel();
              }
            }}
            aria-label="BPM"
            aria-invalid={error != null}
            className="w-full tabular-nums md:text-small fine:h-6 coarse:h-11"
            autoFocus={!isMobile}
          />
          <InlineEditActions
            label="BPM"
            onConfirm={() => void save()}
            onCancel={cancel}
            disabled={saving}
          />
        </div>
        {error && (
          <p role="alert" className="mt-1 text-micro text-danger">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (!ownValue && detectedValue) {
    const lowConfidence = isLowConfidence(confidence);
    return (
      <div>
        <RailLabel>BPM</RailLabel>
        <div
          data-adopting={adopting ? "" : undefined}
          className="group/adopt flex flex-wrap items-baseline gap-1.5 text-small"
        >
          <span className="text-ink-faint tabular-nums motion-settle group-data-adopting/adopt:text-ink">
            {detectedValue}
          </span>
          <span className="flex items-baseline gap-1.5 motion-settle group-data-adopting/adopt:opacity-0 coarse:items-center coarse:gap-2.5">
            {lowConfidence && <LowConfidenceMark />}
            <span className="text-micro text-ink-faint">detected</span>
            {adoptable && (
              <button
                type="button"
                disabled={adopting}
                onClick={adopt}
                className="inline-flex cursor-pointer items-center text-micro text-art hover:underline focus-visible:underline disabled:pointer-events-none coarse:min-h-11 coarse:px-1.5"
              >
                Adopt
              </button>
            )}
            <button
              type="button"
              onClick={begin}
              aria-label="Edit BPM"
              className="inline-flex size-6 items-center justify-center rounded-sm text-ink-faint hover:text-ink focus-visible:focus-ring coarse:size-11"
            >
              <Pencil size={13} aria-hidden />
            </button>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div>
      <RailLabel>BPM</RailLabel>
      <button
        type="button"
        onClick={begin}
        aria-label={`${ownValue ?? "Add BPM"} — Edit BPM`}
        className={cn(
          "group relative -mx-1 flex w-full items-center justify-between rounded-md px-1 py-0.5 text-left font-mono text-small motion-ink",
          "hover:bg-ink/4 focus-visible:bg-ink/4 focus-visible:focus-ring",
          "coarse:min-h-11 coarse:pr-6",
          ownValue
            ? "text-ink-soft tabular-nums hover:text-ink"
            : "text-ink-faint italic hover:text-ink-soft"
        )}
      >
        <span className="truncate">{ownValue ?? "Add BPM"}</span>
        <Pencil
          size={14}
          aria-hidden
          className={cn("shrink-0 text-ink-faint", REVEAL_ON_HOVER)}
        />
      </button>
    </div>
  );
}
