"use client";

import { Stamp } from "@/components/comments/compose-ui";
import { parseTimecode } from "@/lib/timecode";
import { Clock, X } from "@backshelf/icons";
import { formatTimecode } from "@workspace/ui/lib/format";
import { cn } from "@workspace/ui/lib/utils";
import { type KeyboardEvent, useRef, useState } from "react";

/**
 * The moment a comment is about, as one chip. While the version is loaded in
 * the player a tap takes the player's time; otherwise the time is typed. It
 * changes only here, never by itself.
 */
export function TimeChip({
  positionMs,
  onChange,
  onSettled,
  now,
  durationMs,
}: {
  positionMs: number | null;
  onChange: (positionMs: number | null) => void;
  /** Called when a control of the chip has gone, for the caller to place the focus. */
  onSettled: () => void;
  /** The player's time in this version, or null while it is not loaded. */
  now: () => number | null;
  durationMs?: number | null;
}) {
  const [typing, setTyping] = useState(false);

  if (typing) {
    return (
      <TimeField
        initial={positionMs}
        durationMs={durationMs}
        onDone={(next, leaving) => {
          if (next !== undefined) onChange(next);
          setTyping(false);
          if (!leaving) onSettled();
        }}
      />
    );
  }

  const takeTime = () => {
    const at = now();
    if (at === null) setTyping(true);
    else onChange(at);
  };

  if (positionMs === null) {
    return (
      <Stamp onClick={takeTime} title="Say which moment this is about">
        <Clock aria-hidden />
        Add a time
      </Stamp>
    );
  }

  const time = formatTimecode(positionMs);
  return (
    <span className="inline-flex items-center gap-1 coarse:gap-4">
      <Stamp
        onClick={takeTime}
        aria-label={`At ${time}. Change the time`}
        title="Change the time"
      >
        <Clock aria-hidden />
        At {time}
      </Stamp>
      <button
        type="button"
        aria-label="Remove the time"
        onClick={() => {
          onChange(null);
          onSettled();
        }}
        className={cn(
          "relative cursor-pointer rounded-sm border-none bg-transparent p-0.5 text-ink-faint hover:text-ink focus-visible:focus-ring",
          "coarse:after:absolute coarse:after:-inset-3.5 coarse:after:content-['']"
        )}
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  );
}

/**
 * A time typed as `m:ss`. Answers once: `undefined` when it is left without
 * one, and `leaving` when the focus has already gone elsewhere.
 */
function TimeField({
  initial,
  durationMs,
  onDone,
}: {
  initial: number | null;
  durationMs?: number | null;
  onDone: (positionMs: number | undefined, leaving: boolean) => void;
}) {
  const answeredRef = useRef(false);
  const answer = (positionMs: number | undefined, leaving = false) => {
    if (answeredRef.current) return;
    answeredRef.current = true;
    onDone(positionMs, leaving);
  };
  const [text, setText] = useState(() =>
    initial === null ? "" : formatTimecode(initial)
  );
  const [refused, setRefused] = useState(false);

  const read = (): number | undefined => {
    const seconds = parseTimecode(text);
    if (seconds === null) return undefined;
    const ms = seconds * 1000;
    return durationMs != null && ms > durationMs ? undefined : ms;
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      const at = read();
      if (at === undefined && text.trim() !== "") setRefused(true);
      else answer(at);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.nativeEvent.stopImmediatePropagation();
      answer(undefined);
    }
  };

  return (
    <span className="inline-flex items-center gap-2 text-micro text-ink-soft">
      <input
        autoFocus
        inputMode="text"
        aria-label="Time, as minutes and seconds"
        aria-invalid={refused}
        placeholder="1:16"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setRefused(false);
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => answer(read(), true)}
        className="w-16 rounded-sm border border-rule-strong bg-transparent px-1.5 py-0.5 text-lead text-ink tabular-nums placeholder:text-ink-faint focus-visible:focus-ring aria-invalid:border-danger md:text-small coarse:min-h-11"
      />
      <span role="status">
        {refused &&
          (durationMs != null
            ? `Type a time up to ${formatTimecode(durationMs)}`
            : "Type a time like 1:16")}
      </span>
    </span>
  );
}
