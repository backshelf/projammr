"use client";

import { useBarPrompt } from "@/components/command-bar/use-bar-prompt";
import { useActionContext } from "@/components/commands/provider";
import { useShellPolicy } from "@/lib/policies/provider";
import type { CommandBarProps } from "@workspace/ui/components/command-bar/command-bar";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useEffect, useRef } from "react";

type PromptSuggestions = NonNullable<CommandBarProps["prompt"]>["suggestions"];

function suggestionsSignature(suggestions: PromptSuggestions): string {
  return suggestions
    .map((item) => `${item.id}\0${item.label}\0${item.hint ?? ""}`)
    .join("\x1f");
}

/**
 * Loaded lazily only while the `:` command bar prompt is open, keeping
 * `useBarPrompt`, `PREFIX_COMMANDS`, and `action-context` out of the initial
 * `(app)` shell bundle while letting the prompt input open synchronously.
 */
export function ActiveCommandBarPrompt({
  line,
  setLine,
  close,
  onSync,
}: {
  line: string;
  setLine: (value: string) => void;
  close: () => void;
  onSync: (state: {
    suggestions: PromptSuggestions;
    onClose: () => void;
  }) => void;
}) {
  const { paletteAliases } = useShellPolicy();
  const ctx = useActionContext();
  const { suggestions, onClose } = useBarPrompt({
    value: line,
    setValue: setLine,
    close,
    ctx,
    aliases: paletteAliases,
  });

  const runsRef = useLatestRef(
    new Map(suggestions.map((item) => [item.id, item.run]))
  );
  const lastSyncedRef = useRef<{
    signature: string;
    onClose: () => void;
  } | null>(null);

  useEffect(() => {
    const signature = suggestionsSignature(suggestions);
    if (
      lastSyncedRef.current?.signature === signature &&
      lastSyncedRef.current.onClose === onClose
    ) {
      return;
    }
    lastSyncedRef.current = { signature, onClose };
    onSync({
      suggestions: suggestions.map((item) => ({
        id: item.id,
        label: item.label,
        hint: item.hint,
        run: () => runsRef.current.get(item.id)?.(),
      })),
      onClose,
    });
  }, [onSync, suggestions, onClose, runsRef]);

  return null;
}
