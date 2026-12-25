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
        "inline-flex h-4 shrink-0 items-center rounded-xs border px-1",
        "font-mono text-micro/none tabular-nums",
        active ? "art-chip" : "border-rule-strong text-ink-soft",
        className
      )}
    >
      {version == null ? "—" : `v${version}`}
    </span>
  );
}
