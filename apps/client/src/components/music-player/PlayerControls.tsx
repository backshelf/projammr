"use client";

import {
  useCurrentTrack,
  useIsPlaying,
  useLabAuditions,
  useLabSpeed,
  useLabTarget,
  usePlayerActions,
  usePlayerPrefs,
  useVolumeControllable,
} from "@/components/music-player/player-hooks";
import { useNowPlaying } from "@/components/music-player/now-playing-context";
import { labAudition } from "@/lib/dsp/lab-auditions";
import { SPEED_STEP } from "@/lib/dsp/lab-settings";
import { useLabPolicy } from "@/lib/policies/provider";
import type { PlayerSize } from "@/components/music-player/types";
import { GlyphSwap, PlayGlyph } from "@/components/music-player/PlayGlyph";
import {
  Shuffle as ShuffleIcon,
  DotsHorizontal,
  SkipBackFilled,
  SkipForwardFilled,
  Repeat as IconRepeat,
  RepeatOff,
  RepeatOnce,
  Volume as IconVolume,
  VolumeOff,
} from "@backshelf/icons";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";
import { IconButton } from "@workspace/ui/components/icon-button";
import { Slider } from "@workspace/ui/components/slider";
import { MENU_LABEL } from "@workspace/ui/lib/overlay";
import { cn } from "@workspace/ui/lib/utils";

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
 * its overflow menu; both answer on colour alone, with no background, so the
 * row reads as a set of marks.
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
          className={"data-active:text-art"}
          onClick={toggleShuffle}
        >
          <ShuffleIcon />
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

/**
 * The playback speed, wherever it is housed. The keypress stops here because
 * the menu the card keeps this in would otherwise take the arrow keys the
 * slider needs.
 */
function SpeedSlider({ className }: { className?: string }) {
  const speed = useLabSpeed();
  const { setSpeed, flushLab } = usePlayerActions();
  const { speedRange } = useLabPolicy();

  return (
    <div className={className} onKeyDown={(event) => event.stopPropagation()}>
      <Slider
        aria-label={"Playback speed"}
        value={[speed]}
        onValueChange={([value]) =>
          value !== undefined && setSpeed(value, { coalesce: true })
        }
        onValueCommit={flushLab}
        min={speedRange.min}
        max={speedRange.max}
        step={SPEED_STEP}
      />
    </div>
  );
}

/**
 * Studio overflow menu: shuffle and repeat on compact surfaces, playback speed
 * with one-click reset, and quick Lab auditions.
 */
function OverflowMenu({ size }: { size: PlayerSize }) {
  const { shuffle, repeat } = usePlayerPrefs();
  const speed = useLabSpeed();
  const auditions = useLabAuditions();
  const current = useCurrentTrack();
  const { toggleShuffle, cycleRepeat, setAudition, setSpeed } =
    usePlayerActions();
  const { setOpen, setView } = useNowPlaying();

  const RepeatIcon = repeatIcon[repeat];
  const lufs = current?.trackAudio?.lufs ?? null;
  const mono = labAudition("mono");
  const dim = labAudition("dim");
  const normalise = labAudition("normalise");
  const normaliseTargetLufs = useLabTarget();
  const speedChanged = Math.abs(speed - 1) >= 0.005;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton size={buttonSize(size)} aria-label={"More controls"}>
          <DotsHorizontal />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={"end"} side={"top"} className={"w-52"}>
        {size === "card" && (
          <>
            <DropdownMenuCheckboxItem
              checked={shuffle}
              onCheckedChange={toggleShuffle}
            >
              <ShuffleIcon className={"mr-2 size-3.5"} />
              Shuffle
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem
              onSelect={(e) => {
                e.preventDefault();
                cycleRepeat();
              }}
            >
              <RepeatIcon className={"mr-2 size-3.5"} />
              <span className={"flex-1"}>Repeat</span>
              <span className={"font-mono text-micro text-ink-soft"}>
                {repeatLabel[repeat]}
              </span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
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
                "cursor-pointer font-mono text-micro text-art hover:underline focus-visible:ring-2 focus-visible:ring-art/40 focus-visible:outline-hidden"
              }
            >
              Reset
            </button>
          )}
        </div>
        <SpeedSlider className={"px-2.5 pt-1.5 pb-2"} />
        {size === "card" && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className={MENU_LABEL}>Lab</DropdownMenuLabel>
            <DropdownMenuCheckboxItem
              checked={mono.isOn(auditions)}
              onCheckedChange={(next) => setAudition(mono.set(next))}
            >
              Mono
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={dim.isOn(auditions)}
              onCheckedChange={(next) => setAudition(dim.set(next))}
            >
              Dim
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={normalise.isOn(auditions)}
              disabled={lufs == null}
              onCheckedChange={(next) => setAudition(normalise.set(next))}
            >
              {normalise.labelFor({ normaliseTargetLufs })}
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem
              onSelect={() => {
                setView("lab");
                setOpen(true);
              }}
            >
              Open Lab…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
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
