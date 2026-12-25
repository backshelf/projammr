import { cn } from "@workspace/ui/lib/utils";

/** The heading's class string, shared with the inline title editor so an
 *  editable title is set exactly like a fixed one. Apart from `Masthead` so the share
 *  masthead does not import the whole of it for one string. */
export const mastheadTitle = (compact: boolean) =>
  cn(
    "mb-2 font-heading tracking-[-0.015em] text-balance wrap-break-word",
    compact
      ? "max-w-[24ch] text-title phone:max-w-none phone:text-section"
      : "max-w-[18ch] text-display phone:max-w-none phone:text-subtitle",
    "leading-[1.06]"
  );
