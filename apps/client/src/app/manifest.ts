import type { MetadataRoute } from "next";
import { cachedBrand } from "@/lib/brand";
import { SHARE_TARGET_PATH } from "@/lib/sw-classify";
import { NOTES_HREF, PROJECTS_HREF } from "@/lib/utils";
import { ICONS } from "./icon-ids";

type IconEntry = (typeof ICONS)[number];

type WebShareTarget = {
  action: string;
  method: "GET" | "POST";
  enctype?: "application/x-www-form-urlencoded" | "multipart/form-data";
  params: {
    title?: string;
    text?: string;
    url?: string;
    files?: { name: string; accept: string | string[] }[];
  };
};

type AppManifest = MetadataRoute.Manifest & {
  share_target?: WebShareTarget;
};

const SHORTCUT_ICON = ICONS.find((icon) => icon.id === "small") ?? ICONS[0];

function iconEntry({ id, size, purpose }: IconEntry) {
  return {
    src: `/icon/${id}`,
    sizes: `${size}x${size}`,
    type: "image/png",
    purpose,
  };
}

export default async function manifest(): Promise<AppManifest> {
  const brand = await cachedBrand();

  return {
    id: "/",
    name: brand.name,
    short_name: brand.name,
    description:
      "Project management for music — collections, tracks and Ableton sets.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    // The splash screen is the room the app opens in, before a stylesheet or
    // the theme preference has been read.
    background_color: brand.backgroundColour,
    // The manifest has no media-query equivalent, so this is the one value
    // for both themes; layout.tsx's `viewport.themeColor` is the theme-aware
    // one the browser actually uses once the page has loaded.
    theme_color: brand.themeColour,
    icons: ICONS.map(iconEntry),
    shortcuts: [
      { name: "Projects", url: PROJECTS_HREF },
      { name: "Notes", url: NOTES_HREF },
    ].map((shortcut) => ({
      ...shortcut,
      icons: [iconEntry(SHORTCUT_ICON)],
    })),
    share_target: {
      action: SHARE_TARGET_PATH,
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [
          {
            name: "audio",
            accept: [
              "audio/*",
              ".mp3",
              ".wav",
              ".flac",
              ".m4a",
              ".aac",
              ".ogg",
              ".aiff",
              ".aif",
            ],
          },
        ],
      },
    },
  };
}
