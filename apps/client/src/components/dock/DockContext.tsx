"use client";

import type { MemberRole } from "@workspace/api/api";
import type { ArtVars } from "@workspace/ui/lib/art";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

export type DockRoleEntry = {
  projectId: number;
  role: MemberRole;
};

type Owned<T> = { owner: symbol; value: T };

type DockBridgeState = {
  role: DockRoleEntry | null;
  artStyle: CSSProperties | null;
};

type DockBridgeActions = {
  setRole: (owner: symbol, entry: DockRoleEntry | null) => void;
  setArt: (owner: symbol, style: CSSProperties | null) => void;
};

const DockBridgeStateContext = createContext<DockBridgeState | null>(null);
const DockBridgeActionsContext = createContext<DockBridgeActions | null>(null);

/** Extracts only the hue/glow CSS vars from an entity's art vars (never `--art-image`). */
function pickDockArtStyle(vars: ArtVars): CSSProperties | null {
  const style: Record<string, string> = {};
  for (const key of [
    "--art-light",
    "--art-glow-light",
    "--art-dark",
    "--art-glow-dark",
  ] as const) {
    const value = vars[key];
    if (typeof value === "string") style[key] = value;
  }
  return Object.keys(style).length > 0 ? (style as CSSProperties) : null;
}

/**
 * Bridges page-level state (the active project's `role` and the current entity
 * page's `--art-light`/`--art-dark` accent) up to `<Dock>` and `<TabBar>`,
 * which mount as siblings of `<main>` in `(app)/layout.tsx`.
 */
export function DockBridgeProvider({ children }: { children: ReactNode }) {
  const [roleOwned, setRoleOwned] = useState<Owned<DockRoleEntry> | null>(null);
  const [artOwned, setArtOwned] = useState<Owned<CSSProperties> | null>(null);

  const setRole = useCallback((owner: symbol, entry: DockRoleEntry | null) => {
    setRoleOwned((current) => {
      if (entry === null) {
        return current?.owner === owner ? null : current;
      }
      return { owner, value: entry };
    });
  }, []);

  const setArt = useCallback((owner: symbol, style: CSSProperties | null) => {
    setArtOwned((current) => {
      if (style === null) {
        return current?.owner === owner ? null : current;
      }
      return { owner, value: style };
    });
  }, []);

  const actions = useMemo<DockBridgeActions>(
    () => ({ setRole, setArt }),
    [setRole, setArt]
  );

  const state = useMemo<DockBridgeState>(
    () => ({
      role: roleOwned?.value ?? null,
      artStyle: artOwned?.value ?? null,
    }),
    [roleOwned, artOwned]
  );

  return (
    <DockBridgeActionsContext value={actions}>
      <DockBridgeStateContext value={state}>{children}</DockBridgeStateContext>
    </DockBridgeActionsContext>
  );
}

/**
 * Hands the project layout's role up to `DockBridgeProvider` (matching the
 * `JobsRole` pattern), so `TabBar` knows `canEdit` for long-press shortcuts.
 */
export function DockProjectRole({
  projectId,
  role,
}: {
  projectId: number;
  role: MemberRole;
}) {
  const setRole = use(DockBridgeActionsContext)?.setRole;
  const ownerRef = useRef<symbol | null>(null);

  useEffect(() => {
    if (!setRole) return;
    const owner = (ownerRef.current ??= Symbol("dock-role"));
    setRole(owner, { projectId, role });
    return () => setRole(owner, null);
  }, [setRole, projectId, role]);

  return null;
}

/**
 * Syncs an entity page's `--art-light`/`--art-dark` accent up to
 * `DockBridgeProvider` so `TabBar`'s active bar carries the entity artwork hue.
 */
export function useSyncDockArt(vars: ArtVars): void {
  const setArt = use(DockBridgeActionsContext)?.setArt;
  const ownerRef = useRef<symbol | null>(null);
  const artLight = vars["--art-light"];
  const artGlowLight = vars["--art-glow-light"];
  const artDark = vars["--art-dark"];
  const artGlowDark = vars["--art-glow-dark"];

  useEffect(() => {
    if (!setArt) return;
    const owner = (ownerRef.current ??= Symbol("dock-art"));
    const style = pickDockArtStyle({
      "--art-light": artLight,
      "--art-glow-light": artGlowLight,
      "--art-dark": artDark,
      "--art-glow-dark": artGlowDark,
    } as ArtVars);
    setArt(owner, style);
    return () => setArt(owner, null);
  }, [setArt, artLight, artGlowLight, artDark, artGlowDark]);
}

export function useDockProjectRole(): DockRoleEntry | null {
  return use(DockBridgeStateContext)?.role ?? null;
}

export function useDockArt(): CSSProperties | null {
  return use(DockBridgeStateContext)?.artStyle ?? null;
}
