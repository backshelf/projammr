import { getMyMachines } from "@/actions/machines";
import { isActionError } from "@workspace/api/lib/action-result";
import { MachinesSection } from "../devices/MachinesSection";

/**
 * The Devices section's machines: the caller's list read here for the first
 * render, then kept current in the browser. A list that cannot be read shows
 * as such rather than failing the page.
 */
export async function DevicesPane() {
  const list = await getMyMachines();
  return <MachinesSection initial={isActionError(list) ? null : list} />;
}
