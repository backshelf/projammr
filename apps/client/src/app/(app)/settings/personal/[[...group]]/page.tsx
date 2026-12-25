import {
  entrySegment,
  hubMetadata,
  HubPage,
  isHubNotice,
} from "@/components/settings-hub/HubPage";
import type { Metadata } from "next";

type Props = {
  params: Promise<{ group?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { group } = await params;
  return hubMetadata({ section: "personal", entry: entrySegment(group) });
}

export default async function Page({ params, searchParams }: Props) {
  const [{ group }, query] = await Promise.all([params, searchParams]);

  return (
    <HubPage
      section="personal"
      entry={entrySegment(group)}
      notice={isHubNotice(query.notice) ? query.notice : undefined}
      searchParams={query}
    />
  );
}
