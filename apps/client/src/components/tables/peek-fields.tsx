import type { PeekField } from "@/components/tables/PeekPanel";
import { Formatted } from "@workspace/ui/components/format-provider";

/** Whether a field holds nothing: a `condition && …` that failed counts. */
export const isEmptyField = ({ value }: Pick<PeekField, "value">) =>
  value === null || value === undefined || value === "" || value === false;

/** When the row's set was last saved, the first thing to know about any of the
 *  three kinds: a relative time, the full date on hover. */
export function lastSaveField(
  lastSaveAt: string | null
): PeekField & { id: "lastSave" } {
  return {
    id: "lastSave",
    label: "Last save",
    value: lastSaveAt && (
      <Formatted>
        {(format) => (
          <time title={format.dateTime(lastSaveAt)}>
            {format.relative(lastSaveAt)}
          </time>
        )}
      </Formatted>
    ),
  };
}

/** A release date the panel can set. */
export function releaseDateField(
  releaseDate: string | null
): PeekField & { id: "releaseDate" } {
  return {
    id: "releaseDate",
    label: "Release date",
    value: releaseDate && (
      <Formatted>{(format) => format.date(releaseDate)}</Formatted>
    ),
    span: 2,
    edit: { field: "releaseDate", type: "date", value: releaseDate },
  };
}
