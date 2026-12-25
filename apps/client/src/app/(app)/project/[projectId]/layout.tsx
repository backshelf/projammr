import { CommandProjectRole } from "@/components/commands/provider";
import { DockProjectRole } from "@/components/dock/DockContext";
import { TopStrip, TopStripFallback } from "@/components/dock/TopStrip";
import { JobsRole } from "@/components/jobs/JobsProvider";
import { SettingsFormatProvider } from "@/components/format/SettingsFormatProvider";
import { cachedProject } from "@/lib/server-data";
import { ProjectProvider } from "@/hooks/use-project-role";
import { viewerFormat } from "@/lib/formatters";
import { loaded } from "@/lib/loaded";
import { PoliciesProvider } from "@/lib/policies/provider";
import { cachedPolicies } from "@/lib/policies/server";
import { parseId } from "@/lib/route-pattern";
import { SettingsProvider } from "@/lib/settings/provider";
import { cachedEffectiveSettings } from "@/lib/settings/server";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";

type Props = {
  params: Promise<{ projectId: string }>;
  children: ReactNode;
};

export default async function ProjectLayout({ params, children }: Props) {
  const projectId = parseId((await params).projectId);
  if (projectId === null) notFound();

  // `projectId` comes from the URL; `proxy.ts` keeps `currentProject` in sync.
  // All reads run in parallel; `loaded` still turns an invisible project into
  // a 404 before anything renders.
  const [projectResult, settings, policies, format] = await Promise.all([
    cachedProject(projectId),
    cachedEffectiveSettings(projectId),
    cachedPolicies(projectId),
    viewerFormat(projectId),
  ]);
  const project = loaded(projectResult);

  return (
    <ProjectProvider
      project={{ id: project.id, name: project.name, role: project.role }}
    >
      <SettingsProvider initial={settings} projectId={project.id}>
        {/* The shell's providers sit above the project's settings; these
            rebuild from the project's store, so a project's format and
            playback conventions reach everything under it. */}
        <PoliciesProvider policies={policies}>
          <SettingsFormatProvider
            prefs={format.prefs}
            zone={format.zone}
            browserLocale={format.browserLocale}
            renderedAt={format.renderedAt}
          >
            <JobsRole projectId={project.id} role={project.role} />
            <DockProjectRole projectId={project.id} role={project.role} />
            <CommandProjectRole projectId={project.id} role={project.role} />
            <div className={"flex h-full min-h-0 flex-col"}>
              <Suspense fallback={<TopStripFallback />}>
                <TopStrip project={project} />
              </Suspense>
              <div className={"min-h-0 flex-1"}>{children}</div>
            </div>
          </SettingsFormatProvider>
        </PoliciesProvider>
      </SettingsProvider>
    </ProjectProvider>
  );
}
