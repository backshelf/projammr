"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { DIT_SETUP_HREF } from "@/lib/dit";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";

/**
 * What a `projammr://` link shows when no app answered, and what a control
 * that needs dit shows when none is there to answer. dit answers every link,
 * so the copy names it for every sender.
 */
export function DeepLinkFallbackDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>This needs dit</DialogTitle>
          <DialogDescription>
            dit is the desktop app that watches your Ableton folders. It has to
            be running, and signed in, on the computer that has the set. If it
            is already installed there, open it and try again.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button asChild>
            <AppLink href={DIT_SETUP_HREF} onClick={() => onOpenChange(false)}>
              Get dit
            </AppLink>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
