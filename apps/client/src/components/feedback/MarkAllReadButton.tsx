"use client";

import { useFeedback } from "@/components/feedback/FeedbackProvider";
import { Button } from "@workspace/ui/components/button";
import { useRouter } from "next/navigation";
import { useState } from "react";

/** Marks every unread comment in the project as read; absent when there is none. */
export function MarkAllReadButton() {
  const { summary, markAllRead } = useFeedback();
  const router = useRouter();
  const [marking, setMarking] = useState(false);
  if (!summary?.unread) return null;

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={marking}
      onClick={async () => {
        setMarking(true);
        await markAllRead();
        setMarking(false);
        router.refresh();
      }}
    >
      Mark all as read
    </Button>
  );
}
