import { SidebarNavLink } from "@/components/sidebar/SidebarNavLink";
import { SidebarMenu, SidebarMenuItem } from "@workspace/ui/components/sidebar";
import { cn } from "@workspace/ui/lib/utils";

export type RecentItem = {
  id: number;
  label: string;
  href: string;
  /** Secondary context line shown quietly beneath the title (e.g. linked track on notes). */
  badge?: string | null;
};

/** The link to the whole of what a short list shows the start of. */
export function ShowAllItem({ href, label }: { href: string; label: string }) {
  return (
    <SidebarMenuItem className="pt-0.5">
      <SidebarNavLink
        href={href}
        className="h-6 text-micro text-ink-faint hover:text-ink"
      >
        {label}
      </SidebarNavLink>
    </SidebarMenuItem>
  );
}

/**
 * The sidebar's short list of notes under their section heading: the newest
 * slice followed by the link to the full listing.
 */
export function RecentlyEdited({
  items,
  hrefAll,
  allLabel,
}: {
  items: RecentItem[];
  hrefAll: string;
  allLabel: string;
}) {
  if (items.length === 0) return null;

  return (
    <SidebarMenu>
      {items.map((item) => (
        <SidebarMenuItem key={item.id}>
          <SidebarNavLink
            href={item.href}
            title={item.badge ? `${item.label} · ${item.badge}` : item.label}
            className={cn(item.badge && "h-auto items-start py-1.5")}
          >
            {item.badge ? (
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate leading-snug">{item.label}</span>
                <span className="truncate text-micro leading-tight text-ink-faint">
                  {item.badge}
                </span>
              </span>
            ) : (
              <span className="truncate">{item.label}</span>
            )}
          </SidebarNavLink>
        </SidebarMenuItem>
      ))}
      <ShowAllItem href={hrefAll} label={allLabel} />
    </SidebarMenu>
  );
}
