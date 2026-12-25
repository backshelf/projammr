import "server-only";

import { INVENTORY_MAP_COOKIE } from "@/components/inventory/inventory-map-cookie";
import { cookies } from "next/headers";

/** Whether this browser last left the inventory pages' map unfolded. */
export const inventoryMapOpen = async (): Promise<boolean> =>
  (await cookies()).get(INVENTORY_MAP_COOKIE)?.value === "1";
