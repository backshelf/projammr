/**
 * The Projammr mark ("Registration P" — R3) as portable shape data, shared
 * between the interactive `Logo` component, the generated PWA icon routes
 * (`app/icon.tsx`, `app/apple-icon.tsx`) which render with Satori, and the
 * marketing site's `/favicon.svg`.
 */
export type LogoShape =
  | {
      tag: "rect";
      attrs: { x: number; y: number; width: number; height: number };
    }
  | {
      tag: "path";
      attrs: { d: string; fillRule?: "evenodd" | "nonzero" };
    };

export const LOGO: { viewBox: string; shapes: LogoShape[] } = {
  viewBox: "0 0 240 240",
  shapes: [
    {
      tag: "path",
      attrs: {
        d: "M36 28 H152 L196 72 V106 L152 150 H82 V212 H36 V28 Z M82 72 V108 H136 L152 92 V88 L136 72 H82 Z",
        fillRule: "evenodd",
      },
    },
    {
      tag: "path",
      attrs: {
        d: "M180 162 H204 V212 H150 V188 H180 V162 Z",
      },
    },
  ],
};

/** A React key for a shape: no two shapes in the mark share a position or path. */
export function logoShapeKey(shape: LogoShape): string {
  return shape.tag === "rect"
    ? `rect:${shape.attrs.x},${shape.attrs.y}`
    : `path:${shape.attrs.d}`;
}
