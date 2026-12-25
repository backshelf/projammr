import { AppLink } from "@/components/navigation/AppLink";
import { DIT_SETUP_HREF } from "@/lib/dit";
import { INLINE_LINK } from "@workspace/ui/lib/shell";

/** The way out of an empty state that only dit can fill. */
export function GetDitLink() {
  return (
    <AppLink href={DIT_SETUP_HREF} className={INLINE_LINK}>
      Get dit
    </AppLink>
  );
}
