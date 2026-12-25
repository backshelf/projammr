import { InventoryConstellation } from "@/components/inventory/InventoryConstellation";
import {
  InventoryMap,
  type InventoryMapKey,
} from "@/components/inventory/InventoryMap";
import { StockChainStrip } from "@/components/inventory/StockChainStrip";
import type { InventoryWeb as Web } from "@/lib/inventory-web";

export type InventoryWebProps = {
  /** Lays the web out. Called when the web renders, after the head: the
   *  layout is synchronous work that would otherwise hold the head back. */
  layout: () => Promise<Web>;
  /** What a screen reader hears in place of the drawing: the page's lede. */
  label: string;
  /** Whether the web draws the stock chain (`?stock=1`). */
  stock: boolean;
  /** The same view with `stock` the other way. */
  toggleHref: string;
  /** Whether the fold it sits in starts open: as this browser last left it. */
  open: boolean;
  /** What its marks stand for. */
  mapKey: InventoryMapKey;
};

/**
 * An inventory page's web and the stock-chain strip under it, in a fold. The
 * layout is the slowest part of the page, so it streams in behind the head in
 * its own Suspense boundary (`InventoryPage` holds the place for it). One set
 * shares nothing with another, so it draws no web.
 */
export async function InventoryWeb({
  layout,
  label,
  stock,
  toggleHref,
  open,
  mapKey,
}: InventoryWebProps) {
  const { web, stock: parked } = await layout();
  const sets = web.nodes.filter((node) => node.shape === "circle").length;
  const strip = parked.length > 0 && (
    <StockChainStrip items={parked} shown={stock} toggleHref={toggleHref} />
  );
  if (sets <= 1) return strip || null;

  return (
    <InventoryMap sets={sets} initialOpen={open} mapKey={mapKey}>
      <InventoryConstellation data={web} label={label} />
      {strip}
    </InventoryMap>
  );
}
