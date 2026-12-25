import type { ProjectStorage } from "@workspace/api/api";
import { StoragePartsLine } from "./StoragePartsLine";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { Meter } from "@workspace/ui/components/table";
import type { Formatters } from "@workspace/ui/lib/formatters";

/**
 * What the project's files are taking, read as a piece of studio gear: the
 * figure, and — only where the instance caps a project — the meter it fills.
 * An uncapped instance has nothing to fill, so it gets the figure alone rather
 * than a bar that could never move. What it is made of reads under it, with the
 * project's repositories leading to their page. Sizes are written in the
 * viewer's `format`.
 */
export function SettingsStorage({
  storage,
  repositories,
  format,
}: {
  storage: ProjectStorage;
  /** How many repositories the project has and their page; null where they could not be read. */
  repositories: { count: number; href: string } | null;
  format: Formatters;
}) {
  const { usedBytes, limitBytes, parts } = storage;
  const used = format.bytes(usedBytes, 1);

  return (
    <section>
      <SectionHead
        action={
          <span className="text-small text-ink-soft tabular-nums">
            {limitBytes == null
              ? `${used} used`
              : `${used} of ${format.bytes(limitBytes, 0)}`}
          </span>
        }
      >
        STORAGE
      </SectionHead>
      {limitBytes != null && (
        <Meter
          value={limitBytes === 0 ? 100 : (usedBytes / limitBytes) * 100}
          className="mt-1"
          title={`${used} of ${format.bytes(limitBytes, 0)} used`}
        />
      )}
      <StoragePartsLine
        parts={parts}
        repositories={repositories}
        format={format}
        className="mt-1"
      />
    </section>
  );
}
