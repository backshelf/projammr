"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { ShareLinkList } from "@/components/sharing/ShareLinkList";
import { hasExpired } from "@/lib/share-links";
import type { ManagedSharelink } from "@workspace/api/api";
import { SectionHead } from "@workspace/ui/components/layout/section-head";

/**
 * A project's share links, newest first, the ones that work apart from the
 * ones that do not: what someone comes here for is usually what is still open.
 */
export function ProjectShareLinks({
  projectId,
  links,
}: {
  projectId: number;
  links: ManagedSharelink[];
}) {
  const newest = links.toReversed();
  const works = (link: ManagedSharelink) =>
    link.enabled && !hasExpired(link.expiresAt);
  const groups = [
    { title: "WORKING", links: newest.filter(works) },
    {
      title: "TURNED OFF OR EXPIRED",
      links: newest.filter((link) => !works(link)),
    },
  ].filter((group) => group.links.length > 0);

  if (groups.length === 0) {
    return (
      <p className="max-w-[54ch] text-small text-pretty text-ink-soft">
        No share links yet. Make one from the Sharing section of a track or a
        collection, and it is listed here too.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-11">
      {groups.map((group) => (
        <section key={group.title}>
          <SectionHead count={group.links.length}>{group.title}</SectionHead>
          <ShareLinkList
            links={group.links}
            heading={(link) => (
              <>
                {link.entityType === "track" ? "Track" : "Collection"}:{" "}
                <AppLink
                  href={`/project/${projectId}/${link.entityType}/${link.entityId}`}
                  className="text-ink underline-offset-4 hover:underline"
                >
                  {link.entityTitle}
                </AppLink>
              </>
            )}
          />
        </section>
      ))}
    </div>
  );
}
