import { getInstance } from "@/actions/instance";
import { AdminAboutSection } from "@/components/admin/AdminAboutSection";
import { isActionError } from "@workspace/api/lib/action-result";

/** The version the instance runs, and whether a newer one is out. */
export async function AboutPane() {
  const instance = await getInstance();
  if (isActionError(instance)) {
    return <p className="text-small text-ink-soft">{instance.error}</p>;
  }
  return (
    <AdminAboutSection
      version={instance.version}
      updateCheck={instance.updateCheck}
    />
  );
}
