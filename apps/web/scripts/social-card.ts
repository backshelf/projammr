/**
 * Takes the site's social card, `public/social-card.png`: the landing page's
 * first viewport in the dark theme at the size link previews use, with what a
 * picture cannot answer (the nav and the buttons) left out.
 *
 *   bun run build && bun run preview     # in one terminal
 *   bun run social-card -- [--url http://localhost:4321/projammr/]
 */
import { join } from "node:path";
import { parseArgs } from "node:util";

import { chromium } from "@playwright/test";

import { SITE } from "../src/site";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: `http://localhost:4321${SITE.basePath}/` },
  },
});

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  await page.goto(values.url, { waitUntil: "networkidle" });
  await page.addStyleTag({
    content: `
      html { scrollbar-gutter: auto; overflow: hidden; }
      header nav, header div:has(> [data-theme-toggle]), main a { display: none !important; }
      .site-masthead { --masthead-h: 640px !important; }
      main > section:first-child > div { align-items: start; }
      #hero-title { margin-top: 3.5rem; }
    `,
  });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: join(import.meta.dir, "..", "public", "social-card.png"),
  });
} finally {
  await browser.close();
}
