import { cn } from "@workspace/ui/lib/utils";

export function VersionBadge({
  version,
  active,
  className,
}: {
  version?: number | null;
  /** Studio accent tint, for where the badge names the version in focus. */
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-4 shrink-0 items-center rounded-xs border border-rule-strong px-1",
        "font-mono text-micro/none text-ink-soft tabular-nums",
        active &&
          "border-[color-mix(in_oklab,var(--art)_45%,transparent)] bg-[color-mix(in_oklab,var(--paper)_72%,var(--art)_22%)] text-art",
        className
      )}
    >
      {version == null ? "—" : `v${version}`}
    </span>
  );
}
