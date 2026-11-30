"use client";

import type { ComponentProps } from "react";
import dynamic from "next/dynamic";
import type { TrackStudioDrawer } from "./TrackStudioDrawer";

const LazyTrackStudioDrawer = dynamic(
  () => import("./TrackStudioDrawer").then((mod) => mod.TrackStudioDrawer),
  { ssr: false }
);

/**
 * Splits the heavy Studio drawer (session diff/branch graph/samples/dialogs)
 * out of the monolithic `[...route]` entry chunk so track and sibling routes
 * do not parse it synchronously on first paint.
 */
export function TrackStudioDrawerHost(
  props: ComponentProps<typeof TrackStudioDrawer>
) {
  return <LazyTrackStudioDrawer {...props} />;
}
