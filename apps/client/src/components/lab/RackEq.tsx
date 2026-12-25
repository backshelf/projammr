"use client";

import {
  activeBandIndices,
  bandReadout,
  freeBandIndex,
} from "@/components/lab/eq-bands";
import { stepQ } from "@/components/lab/eq-curve-geometry";
import {
  EQ_DRAWING_SIZE,
  EqCurveOverlay,
} from "@/components/lab/EqCurveOverlay";
import { RackBand } from "@/components/lab/RackBand";
import { RackModule } from "@/components/lab/RackModule";
import { LiveSpectrumScale } from "@/components/spectrum/LiveSpectrumScale";
import type { SpectrumCurve } from "@/components/spectrum/SpectrumScale";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";
import { spectrumWindow, type Spectrum } from "@workspace/dsp/spectrum";
import {
  useCurrentTrack,
  useLabEq,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import type { LabUpdateOptions } from "@/components/music-player/player-store";
import { trackLabel } from "@/components/music-player/types";
import { useTrackAudioMeasure } from "@/components/track-audio/measures";
import type { EqBand } from "@/lib/dsp/lab-settings";
import { ChevronRight, Plus } from "@backshelf/icons";
import { HeightReveal } from "@workspace/ui/components/height-reveal";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useCallback, useMemo, useState } from "react";

const BAND_ACTION_BUTTON = cn(
  "inline-flex h-7 cursor-pointer items-center justify-center rounded-sm border border-rule-strong",
  "bg-paper px-2 font-mono text-micro whitespace-nowrap text-ink-soft motion-ink",
  "hover:border-ink-faint hover:text-ink coarse:min-h-11 coarse:min-w-11"
);

/**
 * The Lab's parametric EQ: eight biquad slots, drawn as one response curve
 * over the live spectrum with a draggable, numbered handle per active band.
 * The curve is the control; the same values as typed fields fold away under
 * "Bands", listing only the slots in use, with a way to bring another in.
 */
export function RackEq() {
  const current = useCurrentTrack();
  const stored = useTrackAudioMeasure<Spectrum>(
    current?.trackAudio?.id ?? null,
    "spectrum"
  );
  const curves = useMemo<SpectrumCurve[]>(
    () =>
      stored && current
        ? [
            {
              ...stored,
              label: current.trackAudio
                ? `v${current.trackAudio.version}`
                : trackLabel(current),
              emphasis: "selected",
            },
          ]
        : [],
    [stored, current]
  );
  const windowRange = useMemo(
    () => spectrumWindow(curves.map((curve) => curve.db)),
    [curves]
  );
  const { on, bands } = useLabEq();
  const { setEqOn, setEqBand, flushLab } = usePlayerActions();
  const [listOpen, setListOpen] = useState(false);
  const [selectedBandIndex, setSelectedBandIndex] = useState<number | null>(
    null
  );

  const onChangeBand = useCallback(
    (index: number, patch: Partial<EqBand>, options?: LabUpdateOptions) =>
      setEqBand(index, patch, options),
    [setEqBand]
  );

  const active = activeBandIndices(bands);
  const free = freeBandIndex(bands);
  const selectedBand =
    selectedBandIndex != null && bands[selectedBandIndex]?.kind !== "off"
      ? bands[selectedBandIndex]!
      : null;

  return (
    <RackModule label="EQ" on={on} onChange={setEqOn}>
      <div className="relative">
        <LiveSpectrumScale
          owner="any"
          size={EQ_DRAWING_SIZE}
          curves={curves}
          window={windowRange}
          label={
            stored
              ? "Live spectrum with stored average and EQ response"
              : "Live spectrum with the EQ's response"
          }
        />
        <EqCurveOverlay
          bands={bands}
          selectedIndex={selectedBand ? selectedBandIndex : null}
          onSelectBand={setSelectedBandIndex}
          onChangeBand={onChangeBand}
          onCommitBand={flushLab}
        />
      </div>

      {selectedBand && selectedBandIndex != null && (
        <div
          role="group"
          aria-label={`Band ${selectedBandIndex + 1} quick actions`}
          className="hidden flex-wrap items-center justify-between gap-2 rounded-sm border border-rule-strong bg-paper-sunk px-2.5 py-2 coarse:flex"
        >
          <span className="min-w-0 font-mono text-micro text-ink tabular-nums">
            Band {selectedBandIndex + 1} · {bandReadout(selectedBand)}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className={BAND_ACTION_BUTTON}
              onClick={() =>
                setEqBand(selectedBandIndex, {
                  q: stepQ(selectedBand.q, -1, false),
                })
              }
            >
              Q −
              <span className="sr-only">
                {" — decrease band "}
                {selectedBandIndex + 1} Q
              </span>
            </button>
            <button
              type="button"
              className={BAND_ACTION_BUTTON}
              onClick={() =>
                setEqBand(selectedBandIndex, {
                  q: stepQ(selectedBand.q, 1, false),
                })
              }
            >
              Q +
              <span className="sr-only">
                {" — increase band "}
                {selectedBandIndex + 1} Q
              </span>
            </button>
            <button
              type="button"
              aria-label={`Reset band ${selectedBandIndex + 1}`}
              className={BAND_ACTION_BUTTON}
              onClick={() =>
                setEqBand(selectedBandIndex, {
                  gainDb: 0,
                  q: DEFAULT_LAB.rack.eq.bands[selectedBandIndex]!.q,
                })
              }
            >
              Reset
            </button>
            <button
              type="button"
              className={BAND_ACTION_BUTTON}
              onClick={() => {
                setEqBand(selectedBandIndex, { kind: "off" });
                setSelectedBandIndex(null);
              }}
            >
              Off
              <span className="sr-only">
                {" — disable band "}
                {selectedBandIndex + 1}
              </span>
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={listOpen}
          onClick={() => setListOpen((open) => !open)}
          className={cn(
            LABEL,
            "group flex cursor-pointer items-center gap-1 text-ink-soft motion-ink hover:text-ink coarse:min-h-11"
          )}
        >
          <ChevronRight
            aria-hidden
            className="size-3 motion-move group-aria-expanded:rotate-90"
          />
          Bands
          <span className="text-ink-faint tabular-nums">{active.length}</span>
        </button>
        {free != null && (
          <button
            type="button"
            onClick={() => {
              setEqBand(free, { kind: "peaking", gainDb: 0 });
              setSelectedBandIndex(free);
              setListOpen(true);
            }}
            className="flex cursor-pointer items-center gap-1 text-micro text-art hover:underline coarse:min-h-11"
          >
            <Plus aria-hidden className="size-3" />
            Add band
          </button>
        )}
      </div>

      <HeightReveal open={listOpen}>
        <div className="flex flex-col gap-1.5 pb-1">
          {active.length === 0 ? (
            <p className="text-micro text-ink-faint">
              Every band is off, so the EQ passes the sound through.
            </p>
          ) : (
            active.map((index) => (
              <RackBand
                key={index}
                index={index}
                band={bands[index]!}
                onChange={(patch) => setEqBand(index, patch)}
              />
            ))
          )}
        </div>
      </HeightReveal>
    </RackModule>
  );
}
