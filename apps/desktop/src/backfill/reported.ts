import { createContext, use } from "react";

/** Provides the window's refusal line (why a command was not taken) to the frame and the readout. */
export const ReportedContext = createContext<string | null>(null);

/** The line for the last refusal, or null while there is none. */
export function useReported(): string | null {
  return use(ReportedContext);
}
