import { attachAssetTo } from "@/actions/assets";
import type { AttachTo } from "@/components/uploads/drop-prompt";
import type { UploadPlan } from "@/components/uploads/use-upload-queue";
import { isActionError } from "@workspace/api/lib/action-result";
import { toast } from "sonner";

/** The plan that attaches an uploaded file to an entity, whose route it refreshes. */
export const attachPlan = (
  attachTo: AttachTo,
  parentId: number,
  onAttached?: () => void
): UploadPlan => ({
  finishingLabel: `ATTACHING TO ${attachTo.toUpperCase()}`,
  finish: async (asset) => {
    const attached = await attachAssetTo(asset.id, attachTo, parentId);
    if (!isActionError(attached)) {
      onAttached?.();
      return undefined;
    }
    toast.error(`Failed to attach: ${attached.error}`);
    return { error: attached.error };
  },
});
