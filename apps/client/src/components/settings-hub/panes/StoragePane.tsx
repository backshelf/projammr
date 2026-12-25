import { getAdminStorage } from "@/actions/admin";
import { AdminStorageSection } from "@/components/admin/AdminStorageSection";
import { cachedFormatters } from "@/lib/formatters";
import { isActionError } from "@workspace/api/lib/action-result";

/** Storage across the instance, by project and by account. */
export async function StoragePane() {
  const [storage, format] = await Promise.all([
    getAdminStorage(),
    cachedFormatters(),
  ]);
  if (isActionError(storage)) {
    return <p className="text-small text-ink-soft">{storage.error}</p>;
  }
  return <AdminStorageSection storage={storage} format={format} />;
}
