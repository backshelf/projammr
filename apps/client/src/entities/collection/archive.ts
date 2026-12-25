"use client";

import { archiveCommands } from "@/entities/archive";
import { requestCollectionsArchived } from "@/entities/collection/api";

/** Archive and Unarchive for collections; their tracks stay as they are. */
export const { archive: archiveCollections, unarchive: unarchiveCollections } =
  archiveCommands("collection", requestCollectionsArchived);
