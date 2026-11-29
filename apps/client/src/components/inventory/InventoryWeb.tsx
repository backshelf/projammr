import { InventoryConstellation } from "@/components/inventory/InventoryConstellation";
import { StockChainStrip } from "@/components/inventory/StockChainStrip";
import type { InventoryWeb as Web } from "@/lib/inventory-web";
import { CollapsibleSection } from "@workspace/ui/components/layout/collapsible-section";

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
};

/**
 * An inventory page's web and the stock-chain strip under it. The layout is
 * the slowest part of the page, so it streams in behind the head in its own
 * Suspense boundary (`InventoryPage` holds the frame for it). When a project
 * has two or fewer sets, the constellation folds closed by default so a single
 * starburst does not push the table below the fold.
 */
export async function InventoryWeb({
  layout,
  label,
  stock,
  toggleHref,
}: InventoryWebProps) {
  const { web, stock: parked } = await layout();
  if (web.nodes.length === 0 && parked.length === 0) return null;

  const setCount = web.nodes.filter((node) => node.shape === "circle").length;
  const compactDefault = setCount <= 2;

  return (
    <div className="flex flex-col gap-3">
      {web.nodes.length > 0 &&
        (compactDefault ? (
          <CollapsibleSection
            label="SET CONSTELLATION"
            count={setCount}
            defaultOpen={false}
          >
            <InventoryConstellation data={web} label={label} />
          </CollapsibleSection>
        ) : (
          <InventoryConstellation data={web} label={label} />
        ))}
      {parked.length > 0 && (
        <StockChainStrip items={parked} shown={stock} toggleHref={toggleHref} />
      )}
    </div>
  );
}
