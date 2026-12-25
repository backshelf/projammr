import { MUTATION_PREFIX_COMMANDS } from "@/components/command-palette/prefix/mutations";
import {
  NAVIGATE_PREFIX_COMMANDS,
  THEME_PREFIX_COMMAND,
  WORKSPACE_PREFIX_COMMANDS,
} from "@/components/command-palette/prefix/navigation";
import {
  PLAY_TRACK_PREFIX_COMMANDS,
  PLAYER_CONTROL_PREFIX_COMMANDS,
} from "@/components/command-palette/prefix/playback";
import type {
  PrefixCommand,
  PrefixRow,
} from "@/components/command-palette/prefix/types";
import type { ActionContext } from "@/components/commands/types";
import { labAuditionOn } from "@/lib/dsp/lab-auditions";
import { scoreMultiField, startsWord } from "@/lib/search-scoring";

export type { PrefixCommand, PrefixRow };
export { labAuditionOn };
export { resultHref } from "@/components/command-palette/result-href";
export { matchPrefixCommand } from "@/components/command-palette/prefix-match";

/**
 * Commands ranked by relevance across label and group: exact label > label
 * prefix > word-start > group+label match > substring, with a command's other
 * words below its own. Ties preserve input order.
 */
export function matchActions<
  T extends { group: string; label: string; palette?: { keywords?: string } },
>(commands: readonly T[], query: string): T[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) return [...commands];

  const scored: { command: T; score: number; index: number }[] = [];
  for (let index = 0; index < commands.length; index++) {
    const command = commands[index]!;
    const { score } = scoreMultiField(
      [
        { text: command.label, weight: 1.0, strong: true },
        {
          text: `${command.group} ${command.label}`,
          weight: 0.75,
          strong: true,
        },
        {
          text: command.palette?.keywords,
          weight: 0.5,
          options: { wordPrefixForShort: true },
        },
      ],
      trimmed
    );
    if (score > 0) scored.push({ command, score, index });
  }
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map(({ command }) => command);
}

/** Below this a query is still the start of anything, and promotes nothing. */
const PROMOTE_MIN_LENGTH = 3;

/**
 * The commands that belong above the search results: the query is one's whole
 * name ("tracks", "new track"), or starts a word of it while no title in the
 * project does (`titled`). Two at most, best first, from commands already
 * ranked by {@link matchActions}.
 */
export function promotedActions<T extends { group: string; label: string }>(
  ranked: readonly T[],
  query: string,
  titled: boolean
): T[] {
  const typed = query.trim().toLowerCase();
  return ranked
    .filter(({ group, label }) => {
      const name = label.toLowerCase();
      const full = `${group} ${label}`.toLowerCase();
      if (typed === name || typed === full) return true;
      return (
        !titled && typed.length >= PROMOTE_MIN_LENGTH && startsWord(full, typed)
      );
    })
    .slice(0, 2);
}

/** What the empty palette offers as examples of typed commands, likeliest first. */
const TYPED_EXAMPLES: readonly PrefixCommand["id"][] = [
  "status",
  "seek",
  "volume",
  "play",
  "queue",
  "set-field",
  "go",
  "note",
  "theme",
];

/** Up to five typed commands that work here, for the empty palette's "Type a command". */
export function typedCommandExamples(ctx: ActionContext): PrefixCommand[] {
  return TYPED_EXAMPLES.flatMap(
    (id) =>
      PREFIX_COMMANDS.find(
        (command) => command.id === id && (command.isAvailable?.(ctx) ?? true)
      ) ?? []
  ).slice(0, 5);
}

export const PREFIX_COMMANDS: PrefixCommand[] = [
  ...PLAY_TRACK_PREFIX_COMMANDS,
  ...NAVIGATE_PREFIX_COMMANDS,
  THEME_PREFIX_COMMAND,
  ...PLAYER_CONTROL_PREFIX_COMMANDS,
  ...WORKSPACE_PREFIX_COMMANDS,
  ...MUTATION_PREFIX_COMMANDS,
];

/**
 * Prefix commands whose word could still be what the user is typing —
 * `"pla"` matches `play `, not the other way round. Surfaced alongside plain
 * search results so a command's syntax is discoverable without already
 * knowing it: picking one fills the input with the full prefix rather than
 * running anything, so the user can keep typing the argument.
 */
export function matchPrefixCommandCandidates(
  commands: PrefixCommand[],
  query: string
): PrefixCommand[] {
  const trimmed = query.trim().toLowerCase();
  if (trimmed.length === 0) return [];
  return commands.filter((command) =>
    command.prefix.toLowerCase().startsWith(trimmed)
  );
}
