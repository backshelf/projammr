"use client";

import { useBarPrompt } from "@/components/command-bar/use-bar-prompt";
import { useActionContext } from "@/components/commands/provider";
import { useShellPolicy } from "@/lib/policies/provider";
import type { CommandBarProps } from "@workspace/ui/components/command-bar/command-bar";
import { useEffect } from "react";

type PromptSuggestions = NonNullable<CommandBarProps["prompt"]>["suggestions"];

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

  useEffect(() => {
    onSync({ suggestions, onClose });
  }, [onSync, suggestions, onClose]);

  return null;
}
