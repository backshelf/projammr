"use client";

import type { TableEntityKind } from "@workspace/api/api";
import dynamic from "next/dynamic";
import type { ComponentType } from "react";

import type { EntityBoardProps } from "./EntityBoard";
import { TableSkeleton } from "./TableSkeleton";

const LazyEntityBoard = dynamic(
  () =>
    import("./EntityBoard").then(
      (m) => m.EntityBoard as ComponentType<EntityBoardProps<TableEntityKind>>
    ),
  {
    ssr: false,
    loading: () => <TableSkeleton />,
  }
);

/**
 * Dynamic boundary around {@link EntityBoard} so list-mode routes do not bundle
 * `BoardView` and `@dnd-kit/core` until a board view actually mounts.
 */
export function DynamicEntityBoard<K extends TableEntityKind>(
  props: EntityBoardProps<K>
) {
  return <LazyEntityBoard {...(props as EntityBoardProps<TableEntityKind>)} />;
}
