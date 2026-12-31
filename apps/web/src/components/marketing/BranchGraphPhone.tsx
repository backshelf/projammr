import {
  BranchGraph,
  type BranchGraphProps,
} from "@workspace/ui/components/session-structure/branch-graph";
import { ViewportProvider } from "@workspace/ui/hooks/use-mobile";

/** The branch graph at the row height it takes on a phone. */
export const BranchGraphPhone = (props: BranchGraphProps) => (
  <ViewportProvider initialTier="mobile">
    <BranchGraph {...props} />
  </ViewportProvider>
);
