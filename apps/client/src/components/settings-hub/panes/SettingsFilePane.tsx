import { ExportButton } from "../export/ExportButton";
import { ImportFlow } from "../export/ImportFlow";

/** The user's own settings as a file, out to keep and back in. */
export function SettingsFilePane() {
  return (
    <div className="flex flex-wrap gap-2">
      <ExportButton />
      <ImportFlow />
    </div>
  );
}
