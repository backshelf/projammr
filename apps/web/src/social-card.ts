import { SITE } from "./site";

/** What a link to any page shows where it is pasted: the picture
 * `scripts/social-card.ts` takes of the landing page's first viewport. */
export const SOCIAL_CARD: Record<string, string>[] = [
  { property: "og:image", content: `${SITE.url}/social-card.png` },
  { property: "og:image:width", content: "1200" },
  { property: "og:image:height", content: "630" },
  {
    property: "og:image:alt",
    content:
      "Projammr: A home for unfinished music, beside what changed between two saves of an Ableton Live set.",
  },
  { name: "twitter:card", content: "summary_large_image" },
];
