import type { JSX } from "react";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import type { OpenSet, Snapshot } from "../ipc";
import { useCommand } from "../use-command";
import { StatusLines } from "./status-lines";
import { incomingLine } from "./status-model";

/** The other computer's commits of the open set, and the button that brings them here. */
export function IncomingLine({
  snapshot,
  signal,
}: {
  snapshot: Pick<Snapshot, "incoming" | "live">;
  signal: OpenSet["signal"];
}): JSX.Element | null {
  const get = useCommand();
  const line = incomingLine(snapshot, signal);
  if (line === null) return null;
  const step = snapshot.incoming?.step ?? null;
  return (
    <>
      <StatusLines
        lines={[line]}
        action={{
          label: line.button,
          pendingLabel: step === "writing" ? "Writing\u2026" : "Fetching\u2026",
          pending: get.pending || step !== null,
          onClick: () => void get.run(() => call("get_latest")),
        }}
      />
      <ErrorLine error={get.error} />
    </>
  );
}
