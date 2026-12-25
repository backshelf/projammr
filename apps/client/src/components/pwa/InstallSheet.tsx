"use client";

import { SheetCancelRow } from "@/components/dock/BottomSheet";
import { useInstallSheet } from "@/components/commands/provider";
import { INSTALL_STEPS, installPlatformOf } from "@/lib/install";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@workspace/ui/components/sheet";

/** How to put the app on this device's home screen, which only the browser's
 *  own menu can do. */
export function InstallSheet() {
  const { open, setOpen } = useInstallSheet();

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        side="bottom"
        className="max-h-[80dvh] gap-0 overflow-y-auto py-2"
        showCloseButton={false}
      >
        <div className="flex flex-col gap-3 px-4 pt-3 pb-5">
          <SheetTitle>Install on this device</SheetTitle>
          <SheetDescription>
            It opens full screen with an icon of its own, like any other app.
          </SheetDescription>
          {open && (
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-body text-ink marker:text-ink-soft">
              {INSTALL_STEPS[installPlatformOf(navigator)].map((step) => (
                <li key={step} className="pl-1">
                  {step}
                </li>
              ))}
            </ol>
          )}
        </div>
        <SheetCancelRow />
      </SheetContent>
    </Sheet>
  );
}
