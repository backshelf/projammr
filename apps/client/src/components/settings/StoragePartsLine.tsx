import { AppLink } from "@/components/navigation/AppLink";
import type { StorageParts } from "@workspace/api/api";
import type { Formatters } from "@workspace/ui/lib/formatters";
import { INLINE_LINK } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import type { ReactNode } from "react";

/** The project's repositories, where the line leads to their page. */
type RepositoriesLink = { count: number; href: string };

const PARTS: readonly (readonly [keyof StorageParts, string])[] = [
  ["audioBytes", "Audio"],
  ["attachmentBytes", "Attachments"],
  ["imageBytes", "Images"],
  ["repositoryBytes", "Repositories"],
];

/**
 * What a project's storage is made of, biggest first: "Audio 1.2 GB ·
 * Repositories 640 MB · Images 4 MB". A part that takes nothing is left out,
 * and the line with it once every part is. Given `repositories`, their part
 * counts them and leads to their page.
 */
export function StoragePartsLine({
  parts,
  repositories,
  format,
  className,
}: {
  parts: StorageParts;
  repositories?: RepositoriesLink | null;
  format: Pick<Formatters, "bytes">;
  className?: string;
}) {
  const linked = repositories && repositories.count > 0 ? repositories : null;
  const shown = PARTS.filter(
    ([key]) => parts[key] > 0 || (key === "repositoryBytes" && linked)
  ).sort(([a], [b]) => parts[b] - parts[a]);
  if (shown.length === 0) return null;

  const textOf = (key: keyof StorageParts, label: string): ReactNode => {
    const size = format.bytes(parts[key], 1);
    if (key !== "repositoryBytes" || !linked) return `${label} ${size}`;
    return (
      <AppLink href={linked.href} className={INLINE_LINK}>
        {linked.count === 1 ? "1 repository" : `${linked.count} repositories`}{" "}
        {size}
      </AppLink>
    );
  };

  return (
    <ul
      aria-label="What it is made of"
      className={cn(
        "flex flex-wrap gap-x-2 gap-y-1 text-small text-ink-soft tabular-nums",
        className
      )}
    >
      {shown.map(([key, label], index) => (
        <li key={key} className="flex items-center gap-x-2">
          {index > 0 && (
            <span aria-hidden="true" className="text-ink-faint">
              ·
            </span>
          )}
          {textOf(key, label)}
        </li>
      ))}
    </ul>
  );
}
