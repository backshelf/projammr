"use client";

import {
  useCurrentTrack,
  useHeardLab,
  useIsPlaying,
  useLabTarget,
  usePlayerActions,
  usePlayerPrefs,
  useVolumeControllable,
} from "@/components/music-player/player-hooks";
import { useNowPlaying } from "@/components/music-player/now-playing-context";
import { labAudition, type LabAudition } from "@/lib/dsp/lab-auditions";
import { SPEED_STEP } from "@/lib/dsp/lab-settings";
import { useLabPolicy } from "@/lib/policies/provider";
import type { PlayerSize } from "@/components/music-player/types";
import { GlyphSwap, PlayGlyph } from "@/components/music-player/PlayGlyph";
import {
  Check,
  Shuffle as ShuffleIcon,
  DotsHorizontal,
  SkipBackFilled,
  SkipForwardFilled,
  Repeat as IconRepeat,
  RepeatOff,
  RepeatOnce,
  Volume as IconVolume,
  VolumeOff,
  X,
} from "@backshelf/icons";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";
import { IconButton } from "@workspace/ui/components/icon-button";
import { Slider } from "@workspace/ui/components/slider";
import { MENU_LABEL } from "@workspace/ui/lib/overlay";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";

const repeatLabel = { off: "Off", all: "All", one: "One" } as const;

/** A thumb needs a 44px target; a cursor is served by the smaller mark. */
const buttonSize = (size: PlayerSize) =>
  size === "full" ? ("touch" as const) : ("default" as const);

const repeatIcon = {
  off: RepeatOff,
  all: IconRepeat,
  one: RepeatOnce,
} as const;

/**
 * Move between tracks and start or stop them. A screen with room for them puts
 * shuffle and repeat either side of the three, where the card leaves them in
 * its overflow popover; shuffle pairs its accent colour with a dot and subtle
 * pill ring so active state is legible without relying on colour alone.
 */
export function Transport({ size }: { size: PlayerSize }) {
  const isPlaying = useIsPlaying();
  const { shuffle, repeat } = usePlayerPrefs();
  const { togglePlay, next, prev, toggleShuffle, cycleRepeat } =
    usePlayerActions();

  const RepeatIcon = repeatIcon[repeat];

  return (
    <>
      {size === "full" && (
        <IconButton
          size={"touch"}
          aria-label={"Shuffle"}
          aria-pressed={shuffle}
          data-active={shuffle || undefined}
          className={
            "data-active:bg-art/12 data-active:text-art data-active:ring-1 data-active:ring-art/35"
          }
          onClick={toggleShuffle}
        >
          <ShuffleIcon aria-hidden />
          {shuffle && (
            <span
              aria-hidden
              data-slot={"active-indicator"}
              className={
                "pointer-events-none absolute bottom-1.5 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-current"
              }
            />
          )}
        </IconButton>
      )}

      <IconButton
        size={buttonSize(size)}
        aria-label={"Previous"}
        onClick={prev}
      >
        <SkipBackFilled />
      </IconButton>

      <IconButton
        variant={size === "full" ? "hero" : "play"}
        aria-label={isPlaying ? "Pause" : "Play"}
        onClick={togglePlay}
      >
        <PlayGlyph playing={isPlaying} />
      </IconButton>

      <IconButton size={buttonSize(size)} aria-label={"Next"} onClick={next}>
        <SkipForwardFilled />
      </IconButton>

      {size === "full" && (
        <IconButton
          size={"touch"}
          aria-label={`Repeat: ${repeatLabel[repeat]}`}
          data-active={repeat === "off" ? undefined : true}
          className={"data-active:text-art"}
          onClick={cycleRepeat}
        >
          <GlyphSwap slot={repeat} aria-hidden>
            <RepeatIcon />
          </GlyphSwap>
        </IconButton>
      )}
    </>
  );
}

/** Off when there is nothing to hear, whichever of the mute and the level
 *  silenced it. */
function VolumeIcon() {
  const { volume, muted } = usePlayerPrefs();
  return muted || volume === 0 ? <VolumeOff /> : <IconVolume />;
}

/** Silence, in the one mark that both reports it and lifts it. Every platform
 *  honours `muted`, so this is the control a surface can always offer. */
export function MuteButton({ size }: { size: PlayerSize }) {
  const { muted } = usePlayerPrefs();
  const { toggleMute } = usePlayerActions();

  return (
    <IconButton
      size={buttonSize(size)}
      aria-label={muted ? "Unmute" : "Mute"}
      onClick={toggleMute}
    >
      <VolumeIcon />
    </IconButton>
  );
}

/** The level. Only worth showing where a write to it lands — see
 *  {@link useVolumeControllable}. */
export function VolumeSlider({ className }: { className?: string }) {
  const { volume, muted } = usePlayerPrefs();
  const { setVolume } = usePlayerActions();

  return (
    <Slider
      aria-label={"Volume"}
      className={className}
      value={[muted ? 0 : volume]}
      onValueChange={([value]) => value !== undefined && setVolume(value)}
      min={0}
      max={1}
      step={0.01}
    />
  );
}

/**
 * A studio fader behind a popover with a live tabular percentage readout, or
 * the bare mute toggle on a platform that owns the volume itself.
 */
function VolumeControl({ size }: { size: PlayerSize }) {
  const volumeControllable = useVolumeControllable();
  const { volume, muted } = usePlayerPrefs();

  if (!volumeControllable) return <MuteButton size={size} />;

  const pct = Math.round((muted ? 0 : volume) * 100);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton size={buttonSize(size)} aria-label={"Volume"}>
          <VolumeIcon />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        align={"start"}
        side={"top"}
        className={"flex w-48 flex-row items-center gap-2.5 px-3 py-2"}
      >
        <MuteButton size={size} />
        <VolumeSlider className={"flex-1"} />
        <span
          className={
            "w-8 shrink-0 text-right font-mono text-micro text-ink-soft tabular-nums select-none"
          }
        >
          {pct}%
        </span>
      </PopoverContent>
    </Popover>
  );
}

/** The playback speed slider inside the overflow popover. */
function SpeedSlider({ className }: { className?: string }) {
  const { speed } = useHeardLab();
  const { setSpeed, setLabBypass, flushLab } = usePlayerActions();
  const { speedRange } = useLabPolicy();

  return (
    <div className={className}>
      <Slider
        aria-label={"Playback speed"}
        value={[speed]}
        onValueChange={([value]) => {
          if (value === undefined) return;
          setLabBypass(false);
          setSpeed(value, { coalesce: true });
        }}
        onValueCommit={flushLab}
        min={speedRange.min}
        max={speedRange.max}
        step={SPEED_STEP}
      />
    </div>
  );
}

const POPOVER_ROW = cn(
  "relative flex min-h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-small text-ink motion-ink select-none",
  "hover:bg-ink/6 focus-visible:bg-ink/6 focus-visible:focus-ring-inset",
  "disabled:pointer-events-none disabled:opacity-50 coarse:min-h-11 [&_svg]:pointer-events-none [&_svg]:shrink-0"
);

/**
 * Studio overflow popover: shuffle and repeat on compact surfaces, playback
 * speed with one-click reset, and quick Lab auditions.
 */
function OverflowMenu({ size }: { size: PlayerSize }) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const { shuffle, repeat } = usePlayerPrefs();
  const { speed, auditions } = useHeardLab();
  const current = useCurrentTrack();
  const {
    toggleShuffle,
    cycleRepeat,
    setAudition,
    setLabBypass,
    setSpeed,
    close,
  } = usePlayerActions();
  const toggle = (audition: LabAudition) => {
    setLabBypass(false);
    setAudition(audition.set(!audition.isOn(auditions)));
  };
  const { setOpen, setView } = useNowPlaying();

  const RepeatIcon = repeatIcon[repeat];
  const lufs = current?.trackAudio?.lufs ?? null;
  const mono = labAudition("mono");
  const dim = labAudition("dim");
  const normalise = labAudition("normalise");
  const normaliseTargetLufs = useLabTarget();
  const speedChanged = Math.abs(speed - 1) >= 0.005;

  return (
    <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
      <PopoverTrigger asChild>
        <IconButton size={buttonSize(size)} aria-label={"More controls"}>
          <DotsHorizontal />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align={"end"} side={"top"} className={"w-52 gap-0 p-1"}>
        {size === "card" && (
          <>
            <button
              type={"button"}
              aria-pressed={shuffle}
              onClick={toggleShuffle}
              className={POPOVER_ROW}
            >
              <ShuffleIcon className={"size-3.5"} aria-hidden />
              <span className={"flex-1"}>Shuffle</span>
              {shuffle && <Check className={"size-3.5 text-art"} aria-hidden />}
            </button>
            <button
              type={"button"}
              onClick={cycleRepeat}
              className={POPOVER_ROW}
            >
              <RepeatIcon className={"size-3.5"} aria-hidden />
              <span className={"flex-1"}>Repeat</span>
              <span className={"font-mono text-micro text-ink-soft"}>
                {repeatLabel[repeat]}
              </span>
            </button>
            <div role={"separator"} className={"-mx-1 my-1 h-px bg-rule"} />
          </>
        )}
        <div className={"flex items-center justify-between px-2 pt-1.5 pb-0.5"}>
          <span className={cn(MENU_LABEL, "p-0")}>
            Speed ·{" "}
            <span className={"font-mono tabular-nums"}>
              {speed.toFixed(2)}×
            </span>
          </span>
          {speedChanged && (
            <button
              type={"button"}
              onClick={() => setSpeed(1)}
              className={
                "cursor-pointer font-mono text-micro text-art hover:underline focus-visible:focus-ring"
              }
            >
              Reset
            </button>
          )}
        </div>
        <SpeedSlider className={"px-2.5 pt-1.5 pb-2"} />
        {size === "card" && (
          <>
            <div role={"separator"} className={"-mx-1 my-1 h-px bg-rule"} />
            <div className={cn(MENU_LABEL, "px-2 py-1.5")}>Lab</div>
            <button
              type={"button"}
              aria-pressed={mono.isOn(auditions)}
              onClick={() => toggle(mono)}
              className={POPOVER_ROW}
            >
              <span className={"flex-1"}>Mono</span>
              {mono.isOn(auditions) && (
                <Check className={"size-3.5 text-art"} aria-hidden />
              )}
            </button>
            <button
              type={"button"}
              aria-pressed={dim.isOn(auditions)}
              onClick={() => toggle(dim)}
              className={POPOVER_ROW}
            >
              <span className={"flex-1"}>Dim</span>
              {dim.isOn(auditions) && (
                <Check className={"size-3.5 text-art"} aria-hidden />
              )}
            </button>
            <button
              type={"button"}
              aria-pressed={normalise.isOn(auditions)}
              disabled={lufs == null}
              onClick={() => toggle(normalise)}
              className={POPOVER_ROW}
            >
              <span className={"flex-1"}>
                {normalise.labelFor({ normaliseTargetLufs })}
              </span>
              {normalise.isOn(auditions) && (
                <Check className={"size-3.5 text-art"} aria-hidden />
              )}
            </button>
            <button
              type={"button"}
              onClick={() => {
                setPopoverOpen(false);
                setView("lab");
                setOpen(true);
              }}
              className={POPOVER_ROW}
            >
              Open Lab…
            </button>
          </>
        )}
        <div role={"separator"} className={"-mx-1 my-1 h-px bg-rule"} />
        <button
          type={"button"}
          disabled={!current}
          onClick={() => {
            setPopoverOpen(false);
            setOpen(false);
            close();
          }}
          className={POPOVER_ROW}
        >
          <X className={"size-3.5"} aria-hidden />
          <span className={"flex-1"}>Stop and close player</span>
        </button>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Everything beside the transport: the volume affordance and the overflow
 * menu. A surface with room for them in one run renders the pair; the card
 * splits them around its transport, so each is addressable on its own.
 */
export function SecondaryControls({ size }: { size: PlayerSize }) {
  return (
    <>
      <VolumeControl size={size} />
      <OverflowMenu size={size} />
    </>
  );
}

SecondaryControls.Volume = VolumeControl;
SecondaryControls.Overflow = OverflowMenu;
