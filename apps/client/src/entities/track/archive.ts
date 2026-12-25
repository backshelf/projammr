"use client";

import { archiveCommands } from "@/entities/archive";
import { requestTracksArchived } from "@/entities/track/api";

/** Archive and Unarchive for tracks, whose sessions go and come with them. */
export const { archive: archiveTracks, unarchive: unarchiveTracks } =
  archiveCommands("track", requestTracksArchived);
