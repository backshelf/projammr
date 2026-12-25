import { CenteredPageShell } from "@/components/auth/CenteredPageShell";
import { AppLink } from "@/components/navigation/AppLink";
import { entityModule } from "@/entities";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { TableEntityKind } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";

/** What a viewer who follows a link to a "New" page reads in its place. */
export function ViewerCannotAdd({
  kind,
  projectId,
}: {
  kind: TableEntityKind;
  projectId: number;
}) {
  const { nouns, listRoute } = entityModule(kind);
  return (
    <CenteredPageShell
      inShell
      title={`You can't add ${nouns.plural} here`}
      body="You're a viewer in this project. Ask its owner for editor access."
    >
      <Button asChild>
        <AppLink
          href={hrefFromParsedRoute(
            listRoute ?? { kind: "project" },
            projectId
          )}
        >
          {listRoute ? `All ${nouns.plural}` : "Back to project"}
        </AppLink>
      </Button>
    </CenteredPageShell>
  );
}
