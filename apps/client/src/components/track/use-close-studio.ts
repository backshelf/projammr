"use client";

import { useParamWriter } from "@/hooks/use-param-writer";
import { SET_COMMENT_PARAM } from "@/lib/set-comment";
import { useCallback } from "react";

const CLOSED = {
  studio: null,
  session: null,
  branch: null,
  from: null,
  to: null,
  checkpoints: null,
  [SET_COMMENT_PARAM]: null,
};

/** Puts the studio drawer away and stays on the track. */
export function useCloseStudio() {
  const { write } = useParamWriter({ shallow: true });
  return useCallback(() => write(CLOSED), [write]);
}
