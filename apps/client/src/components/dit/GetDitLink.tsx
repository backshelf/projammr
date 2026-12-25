import { AppLink } from "@/components/navigation/AppLink";
import { DIT_SETUP_HREF } from "@/lib/dit";

/** The way out of an empty state that only dit can fill. */
export function GetDitLink() {
  return (
    <AppLink
      href={DIT_SETUP_HREF}
      className="text-ink underline decoration-rule underline-offset-4 motion-ink hover:decoration-ink-soft focus-visible:decoration-ink coarse:inline-flex coarse:min-h-11 coarse:items-center"
    >
      Get dit
    </AppLink>
  );
}
