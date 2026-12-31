import { siteHref } from "@/lib/urls";
import { SITE } from "@/site";

export type NavLink = {
  label: string;
  href: string;
  /** Route prefix of the link's section, when its href is an anchor or index. */
  activePrefix?: string;
  external?: boolean;
};

/** The header's links, on marketing pages and in the docs alike. */
export const PRIMARY_NAV: NavLink[] = [
  { label: "Features", href: "/#features", activePrefix: "/features/" },
  { label: "dit", href: "/dit/" },
  { label: "Docs", href: "/docs/" },
  { label: "Pricing", href: "/pricing/" },
];

/** A link's `aria-current`: `page` on the very page it opens, `true` elsewhere
 * in its section, and nothing outside it. */
export function navCurrent(
  pathname: string,
  link: NavLink,
  basePath?: string
): "page" | "true" | undefined {
  if (pathname === siteHref(link.href, basePath)) return "page";
  const prefix = siteHref(link.activePrefix ?? link.href, basePath);
  return pathname.startsWith(prefix) ? "true" : undefined;
}

/** The footer's link groups. */
export const FOOTER_NAV: { heading: string; links: NavLink[] }[] = [
  {
    heading: "Product",
    links: [
      { label: "dit, the desktop app", href: "/dit/" },
      { label: "Listening and review", href: "/features/listening/" },
      { label: "Notebook and lyrics", href: "/features/writing/" },
      { label: "Collaboration", href: "/features/collaboration/" },
      { label: "Pricing", href: "/pricing/" },
    ],
  },
  {
    heading: "Docs",
    links: [
      { label: "Using Projammr", href: "/docs/guide/" },
      { label: "dit", href: "/docs/dit/" },
      { label: "Working together", href: "/docs/collaboration/" },
      { label: "Running an instance", href: "/docs/admin/" },
      { label: "API", href: "/docs/api/" },
      { label: "Self-hosting", href: "/docs/self-hosting/" },
      { label: "Contributing", href: "/docs/contributing/" },
    ],
  },
  {
    heading: "Project",
    links: [
      { label: "Source on GitHub", href: SITE.repository, external: true },
      { label: "How AI is used", href: "/ai/" },
    ],
  },
];
