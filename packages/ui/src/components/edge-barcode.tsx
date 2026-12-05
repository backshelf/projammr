"use client";

import { useHaptics } from "@workspace/ui/components/haptics";
import { encodeBarcode } from "@workspace/ui/lib/barcode";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useMemo, useRef, useState } from "react";

export interface EdgeBarcodeProps {
  /** Encoded value: real UPC-A / EAN-13 / ISRC, or deterministic catalogue/entity ID. */
  value: string;
  /** Optional descriptor for the accessible label and tooltip (e.g. "UPC", "ISRC", "Catalogue"). */
  kind?: string;
  /** Compact geometry for narrow surfaces like the dit menu bar or phone headers. */
  compact?: boolean;
  /** Show quiet micro-spaced human-readable digits under the bars. */
  showDigits?: boolean;
  /** Called when the user clicks to edit (e.g. when no real UPC/ISRC is set yet). */
  onEdit?: () => void;
  /** Called after copying the code to the clipboard. */
  onCopied?: (value: string) => void;
  className?: string;
}

/**
 * Frameless edge-bleeding corner barcode hanging flush from `top: 0, right: 0`.
 * Pure vertical bars printed straight onto the masthead artwork field in
 * adaptive `--ink` (`shape-rendering: crispEdges`, contiguous runs merged, zero
 * horizontal connecting line, zero border, zero edge margin).
 */
export function EdgeBarcode({
  value,
  kind,
  compact = false,
  showDigits = !compact,
  onEdit,
  onCopied,
  className,
}: EdgeBarcodeProps) {
  const encoded = useMemo(() => encodeBarcode(value), [value]);
  const haptic = useHaptics();
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    },
    []
  );

  const width = compact ? 136 : 236;
  const height = compact ? 28 : 52;
  const unit = width / encoded.totalModules;

  const descriptor = kind
    ? `${kind} (${encoded.symbology})`
    : encoded.symbology;
  const tooltip = onEdit
    ? `${descriptor}: ${encoded.value} — click to edit`
    : `${descriptor}: ${encoded.value} — click to copy`;

  async function handleClick() {
    if (onEdit) {
      onEdit();
      return;
    }
    try {
      await navigator.clipboard.writeText(encoded.value);
      haptic();
      setStatusMessage(`Copied ${encoded.value}`);
      setCopied(true);
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        resetTimerRef.current = null;
      }, 1400);
      onCopied?.(encoded.value);
    } catch {
      setStatusMessage("Copy failed");
    }
  }

  return (
    <div
      data-slot="edge-barcode"
      className={cn(
        "pointer-events-auto absolute top-0 right-0 z-20 flex flex-col items-end select-none",
        className
      )}
    >
      <button
        type="button"
        data-haptic={onEdit ? undefined : "off"}
        onClick={handleClick}
        title={tooltip}
        aria-label={tooltip}
        className={cn(
          "group flex flex-col items-end justify-start bg-transparent p-0 text-right coarse:min-h-11 coarse:min-w-11",
          "text-[color-mix(in_oklab,var(--ink)_78%,transparent)] motion-ink hover:text-ink",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-art"
        )}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width={width}
          height={height}
          fill="currentColor"
          aria-hidden="true"
          shapeRendering="crispEdges"
          className="block"
        >
          {encoded.runs.map((run) => (
            <rect
              key={run.start}
              x={(run.start * unit).toFixed(2)}
              y={0}
              width={(run.len * unit).toFixed(2)}
              height={height}
            />
          ))}
        </svg>
        {(showDigits || copied) && (
          <span
            data-slot="edge-barcode-label"
            className={cn(
              "pointer-events-none mt-1 font-mono text-micro tracking-[0.2em] text-ink/90 tabular-nums motion-reveal [text-shadow:0_0_12px_var(--paper),0_1px_4px_var(--paper)]",
              copied
                ? "opacity-100"
                : "opacity-0 group-focus-visible:opacity-100 fine:group-hover:opacity-100"
            )}
          >
            {copied ? "COPIED" : encoded.display}
          </span>
        )}
      </button>
      {statusMessage && (
        <span aria-live="polite" aria-atomic="true" className="sr-only">
          {statusMessage}
        </span>
      )}
    </div>
  );
}
