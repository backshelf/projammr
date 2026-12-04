import { parseId } from "@/lib/route-pattern";
import { projectRoutes } from "@/modules/project";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

type Props = {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const { project } = projectRoutes;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const projectId = parseId((await params).projectId);
  if (projectId === null) return {};
  const title = await project.loadTitle?.({ kind: "project", projectId });

  return title ? { title } : {};
}

export default async function ActualProjectPage({
  params,
  searchParams,
}: Props) {
  const projectId = parseId((await params).projectId);
  if (projectId === null) return notFound();

  return project.Page({
    route: { kind: "project", projectId },
    searchParams: await searchParams,
  });
}
