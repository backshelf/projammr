"use client";

import {
  matchPrefixCommand,
  PREFIX_COMMANDS,
  type PrefixCommand,
  type PrefixRow,
} from "@/components/command-palette/action-context";
import {
  prefixCandidates,
  usePrefixCommandResults,
} from "@/components/command-palette/use-prefix-command";
import type { ActionContext } from "@/components/commands/types";
import type { CommandBarSuggestion } from "@workspace/ui/components/command-bar/prompt";
import { useCallback, useMemo, useRef } from "react";

const PREFIX_COMMANDS_BY_ID = new Map<string, PrefixCommand>(
  PREFIX_COMMANDS.map((command) => [command.id, command])
);
const EMPTY_RESULTS: PrefixRow[] = [];
const EMPTY_SUGGESTIONS: CommandBarSuggestion[] = [];

function rowKey(row: PrefixRow): string {
  return row.kind === "search"
    ? `${row.result.type}-${row.result.id}`
    : `local-${row.id}`;
}

function rowSuggestion(
  command: PrefixCommand,
  row: PrefixRow,
  ctx: ActionContext
): CommandBarSuggestion {
  const run = () => void command.run(row, ctx);
  return row.kind === "search"
    ? {
        id: rowKey(row),
        label: row.result.title,
        hint: row.result.subtitle || undefined,
        run,
      }
    : { id: rowKey(row), label: row.title, hint: row.subtitle, run };
}

/**
 * The bar prompt's line as the palette's prefix engine reads it: a complete
 * prefix (or alias) yields that command's rows, a partial one the available
 * commands it could still become. Choosing a row runs the command as the
 * palette does; choosing a command completes the line and keeps the prompt
 * open.
 *
 * The prompt closes after every choice, so the returned `onClose` skips the
 * one a completion causes and otherwise calls `close`.
 */
export function useBarPrompt({
  value,
  setValue,
  close,
  ctx,
  aliases,
}: {
  value: string;
  setValue: (value: string) => void;
  close: () => void;
  ctx: ActionContext;
  aliases: Readonly<Record<string, string>>;
}) {
  const match = useMemo(
    () => matchPrefixCommand(PREFIX_COMMANDS, value, aliases),
    [value, aliases]
  );
  const { activeMatch, candidates } = prefixCandidates(match, value, ctx);
  const activeCommand = activeMatch?.command ?? null;
  const { results } = usePrefixCommandResults(
    activeCommand,
    activeMatch?.remainder ?? "",
    ctx
  );

  const completedRef = useRef(false);
  const candidateKey = candidates.map((command) => command.id).join("\0");
  const activeResults = activeCommand ? results : EMPTY_RESULTS;

  const suggestions = useMemo<CommandBarSuggestion[]>(() => {
    if (activeCommand) {
      if (activeResults.length === 0) return EMPTY_SUGGESTIONS;
      return activeResults.map((row) => rowSuggestion(activeCommand, row, ctx));
    }
    if (!candidateKey) return EMPTY_SUGGESTIONS;
    const matched = candidateKey
      .split("\0")
      .map((id) => PREFIX_COMMANDS_BY_ID.get(id))
      .filter((command): command is PrefixCommand => command !== undefined);
    return matched.map((command) => ({
      id: command.id,
      label: command.prefix.trim(),
      hint: command.description,
      run: () => {
        completedRef.current = true;
        setValue(command.prefix);
      },
    }));
  }, [activeCommand, activeResults, candidateKey, ctx, setValue]);

  const onClose = useCallback(() => {
    if (completedRef.current) {
      completedRef.current = false;
      return;
    }
    close();
  }, [close]);

  return { suggestions, onClose };
}
