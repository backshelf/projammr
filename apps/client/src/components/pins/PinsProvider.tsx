"use client";

import { useCurrentProjectId } from "@/components/layout/CurrentProjectProvider";
import { getPins, setPinned } from "@/entities/project/api";
import { useAfterHydration } from "@/hooks/use-after-hydration";
import { browserApi } from "@/lib/browser-api";
import type { Pin, PinKind } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";

export type PinTarget = { kind: PinKind; id: number; title?: string };

type Pins = {
  /** The current project's pins, oldest first; empty until they are read. */
  pins: readonly Pin[];
  isPinned: (target: PinTarget) => boolean;
  togglePin: (target: PinTarget) => void;
};

const PinsContext = createContext<Pins | null>(null);

const NO_PINS: readonly Pin[] = [];

/** What the server renders with: it reads no pins. */
const UNREAD: Pins = {
  pins: NO_PINS,
  isPinned: () => false,
  togglePin: () => {},
};

const same = (a: Pin, b: { kind: PinKind; id: number }) =>
  a.kind === b.kind && a.id === b.id;

/**
 * The signed-in user's pins in the shell's project, held once for the sidebar,
 * the palette, every row menu and the pages' own pin buttons. A toggle shows at
 * once; the list is read again after the last write lands, so a refused one
 * puts itself back.
 */
export function PinsProvider({ children }: { children: ReactNode }) {
  const projectId = useCurrentProjectId();
  const [state, setState] = useState<{
    projectId: number | null;
    pins: readonly Pin[];
  }>({ projectId: null, pins: NO_PINS });
  /** The read whose answer still counts; anything newer replaces or clears it. */
  const readRef = useRef<object | null>(null);
  const writesRef = useRef(0);

  const load = useCallback(async () => {
    if (projectId === null) return;
    const read = {};
    readRef.current = read;
    const pins = await getPins(browserApi, projectId).catch(() => null);
    if (read !== readRef.current || pins === null || isActionError(pins))
      return;
    setState({ projectId, pins });
  }, [projectId]);

  useEffect(() => {
    void load();
    return () => {
      readRef.current = null;
    };
  }, [load]);

  const pins = state.projectId === projectId ? state.pins : NO_PINS;

  const value = useMemo<Pins>(() => {
    const isPinned = (target: PinTarget) =>
      pins.some((pin) => same(pin, target));

    const togglePin = ({ kind, id, title }: PinTarget) => {
      const pinned = !isPinned({ kind, id });
      const name = title ? `“${title}”` : kind;
      // A read already on its way would put the old list back.
      readRef.current = null;
      writesRef.current++;
      setState({
        projectId,
        pins: pinned
          ? [...pins, { kind, id }]
          : pins.filter((pin) => !same(pin, { kind, id })),
      });
      void setPinned(browserApi, kind, id, pinned)
        .catch(() => ({ error: "Failed to save the pin" }))
        .then((result) => {
          if (isActionError(result)) {
            toast.error(`Could not ${pinned ? "pin" : "unpin"} ${name}`);
          } else {
            toast.success(`${pinned ? "Pinned" : "Unpinned"} ${name}`);
          }
          writesRef.current--;
          if (writesRef.current === 0) void load();
        });
    };

    return { pins, isPinned, togglePin };
  }, [pins, projectId, load]);

  return <PinsContext value={value}>{children}</PinsContext>;
}

/** The current project's pins, or `null` outside the signed-in shell. */
export function usePins(): Pins | null {
  const pins = use(PinsContext);
  return useAfterHydration(pins, pins && UNREAD);
}
