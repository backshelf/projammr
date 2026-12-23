"use client";

import { Button } from "@workspace/ui/components/button";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

/**
 * Triggers a server-component refresh in place so a failed read can recover
 * without reloading the page or losing surrounding navigation state.
 */
export function RetryButton({
  label = "Try again",
  pendingLabel = "Retrying…",
  size = "sm",
  onRetry,
  className,
}: {
  label?: string;
  pendingLabel?: string;
  size?: "xs" | "sm" | "default";
  onRetry?: () => void;
  className?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const handleClick = () => {
    startTransition(() => {
      if (onRetry) {
        onRetry();
      } else {
        router.refresh();
      }
    });
  };

  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      disabled={pending}
      aria-busy={pending || undefined}
      onClick={handleClick}
      className={className}
    >
      {pending ? pendingLabel : label}
    </Button>
  );
}
