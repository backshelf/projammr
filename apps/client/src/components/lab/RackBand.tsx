"use client";

import {
  clampEqGainDb,
  clampEqHz,
  clampEqQ,
  EQ_FILTER_ITEMS,
  EQ_GAIN_RANGE,
  EQ_HZ_RANGE,
  EQ_Q_RANGE,
  isPassFilter,
} from "@/components/lab/eq-bands";
import { RACK_VALUE_WIDTH } from "@/components/lab/rack-columns";
import type { EqBand, EqFilter } from "@/lib/dsp/lab-settings";
import { Input } from "@workspace/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

// Lead is the 16px step: below it iOS Safari zooms a focused input.
const FIELD =
  "text-lead md:text-micro fine:h-6 fine:text-micro coarse:h-11 coarse:text-lead";

/** One band, for the keyboard route to the same values the curve's handles
 *  set by drag: filter, frequency, gain and Q as plain fields. Choosing
 *  "Off" frees the slot, and the row leaves the list. */
export function RackBand({
  index,
  band,
  onChange,
  disabled,
}: {
  index: number;
  band: EqBand;
  onChange: (patch: Partial<EqBand>) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <div className="flex flex-1 items-center gap-2 phone:basis-full">
        <span
          className={cn(LABEL, "w-4 shrink-0 text-center text-ink-faint")}
          aria-hidden
        >
          {index + 1}
        </span>
        <Select
          value={band.kind}
          items={EQ_FILTER_ITEMS}
          disabled={disabled}
          onValueChange={(kind) => onChange({ kind: kind as EqFilter })}
        >
          <SelectTrigger
            className={cn("min-w-24 flex-1", FIELD)}
            aria-label={`Band ${index + 1} filter`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EQ_FILTER_ITEMS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex shrink-0 items-center gap-2 phone:grid phone:w-full phone:grid-cols-3">
        <Input
          type="number"
          aria-label={`Band ${index + 1} frequency in hertz`}
          className={cn("w-20 phone:w-full phone:min-w-0", FIELD)}
          value={Math.round(band.hz)}
          min={EQ_HZ_RANGE.min}
          max={EQ_HZ_RANGE.max}
          disabled={disabled}
          onChange={(e) =>
            onChange({ hz: clampEqHz(Number(e.target.value), band.hz) })
          }
        />
        <Input
          type="number"
          aria-label={`Band ${index + 1} gain in decibels`}
          className={cn(RACK_VALUE_WIDTH, "phone:w-full phone:min-w-0", FIELD)}
          value={band.gainDb}
          step={0.5}
          min={EQ_GAIN_RANGE.min}
          max={EQ_GAIN_RANGE.max}
          disabled={disabled || isPassFilter(band.kind)}
          onChange={(e) =>
            onChange({
              gainDb: clampEqGainDb(Number(e.target.value), band.gainDb),
            })
          }
        />
        <Input
          type="number"
          aria-label={`Band ${index + 1} Q`}
          className={cn(RACK_VALUE_WIDTH, "phone:w-full phone:min-w-0", FIELD)}
          value={band.q}
          step={0.1}
          min={EQ_Q_RANGE.min}
          max={EQ_Q_RANGE.max}
          disabled={disabled}
          onChange={(e) =>
            onChange({ q: clampEqQ(Number(e.target.value), band.q) })
          }
        />
      </div>
    </div>
  );
}
