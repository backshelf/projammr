import { useId, useState, type JSX } from "react";
import { IconCheck, IconSparkles } from "@tabler/icons-react";
import { Button } from "@workspace/ui/components/button";
import { Kbd } from "@workspace/ui/components/kbd";
import { Spinner } from "@workspace/ui/components/spinner";
import { Textarea } from "@workspace/ui/components/textarea";
import { TogglePill } from "@workspace/ui/components/toggle-pill";

import { call } from "../bridge";
import {
  commitShortcutAria,
  commitShortcutLabel,
  useCommitShortcut,
} from "../commit-shortcut";
import { ErrorLine } from "../error-line";
import { useFocusTarget } from "../focus-target";
import type { Clause, LlmSettings, Platform } from "../ipc";
import { useOptionalPanelActions } from "../panel-actions";
import { usePlatform } from "../platform";
import { describeFailure, useCommand } from "../use-command";
import {
  following,
  isOn,
  toggled,
  typed,
  untouched,
  written,
  type Composer,
} from "./suggestion";

/** Where the box starts: the draft the app holds for this set, else the suggestion whole. */
function startingBox(clauses: readonly Clause[], appDraft: string): Composer {
  return appDraft === "" ? untouched(clauses) : written(appDraft);
}

/**
 * The commit box: the message in a textarea, the suggestion's clauses as chips that drop their words from it and put
 * them back, an optional on-demand AI generate button, the line that says what a commit is for, the refusal when the
 * commit is turned down, and the button (`mod+Enter` does the same). Key it by the set and its head commit: its draft
 * belongs to the app (`set_draft` / `Snapshot.draft`), so screen changes keep what was written and any commit (from
 * the panel or the cli) clears it. Until the person types, the text is the suggestion and follows it as saves arrive;
 * once they have, the text is theirs.
 */
export function CommitBox({
  set,
  clauses,
  appDraft,
  firstCommit,
  llm,
  platform,
}: {
  /** The set file's path, which names the draft and the commit. */
  set: string;
  clauses: readonly Clause[];
  /** The text the app holds for the set; empty when there is no draft. */
  appDraft: string;
  firstCommit: boolean;
  llm: LlmSettings;
  platform?: Platform;
}): JSX.Element {
  const helpId = useId();
  const errorId = useId();
  const focusTarget = useFocusTarget();
  const actions = useOptionalPanelActions();
  const hostPlatform = usePlatform();
  const resolvedPlatform = platform ?? hostPlatform;
  const { run, pending, error } = useCommand();
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [kept, setKept] = useState(() => startingBox(clauses, appDraft));
  const box = following(kept, clauses);

  function change(next: Composer): void {
    setKept(next);
    const persisted = next.edited || next.dropped.length > 0 ? next.text : "";
    void call("set_draft", { set, message: persisted });
  }

  async function commit(): Promise<void> {
    if (pending || generating) return;
    setGenError(null);
    await run(() => call("commit", { set, message: box.text }));
  }

  async function generate(): Promise<void> {
    if (pending || generating) return;
    if (!llm.ready) {
      actions?.go("settings", "ai");
      return;
    }
    setGenerating(true);
    setGenError(null);
    try {
      const message = await call("generate_commit_message", { set });
      change(typed(box, message));
    } catch (reason) {
      setGenError(describeFailure(reason));
    } finally {
      setGenerating(false);
    }
  }

  useCommitShortcut(() => void commit());

  const shownError = error ?? genError;
  const showGenerate = !firstCommit && llm.provider !== "off";
  const describedBy =
    [firstCommit ? helpId : null, shownError === null ? null : errorId]
      .filter((part): part is string => part !== null)
      .join(" ") || undefined;

  return (
    <div className="flex flex-col gap-3">
      <Textarea
        ref={focusTarget}
        aria-label="Commit message"
        aria-describedby={describedBy}
        aria-invalid={shownError !== null || undefined}
        rows={2}
        value={box.text}
        placeholder={firstCommit ? "Initial commit" : "What changed"}
        className="min-h-14 text-small"
        onChange={(event) => change(typed(box, event.target.value))}
      />
      {clauses.length > 0 && (
        <ul aria-label="Suggested message" className="flex flex-wrap gap-1.5">
          {clauses.map((clause) => {
            const pressed = isOn(box, clause);
            return (
              <li key={clause.text} className="max-w-full">
                <TogglePill
                  pressed={pressed}
                  onPressedChange={() => change(toggled(box, clauses, clause))}
                  className="min-h-7 max-w-full text-left data-pressed:bg-art/12 data-pressed:text-art"
                >
                  {pressed && <IconCheck aria-hidden className="size-3.5" />}
                  {clause.text}
                </TogglePill>
              </li>
            );
          })}
        </ul>
      )}
      <ErrorLine error={shownError} id={errorId} />
      {firstCommit && (
        <p id={helpId} className="text-small text-pretty text-ink-soft">
          A commit names the set as it is now, so you can find it later.
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        {showGenerate ? (
          <Button
            variant="outline"
            size="sm"
            disabled={pending || generating}
            onClick={() => void generate()}
          >
            {generating ? (
              <Spinner className="size-3.5" />
            ) : (
              <IconSparkles aria-hidden className="size-3.5" />
            )}
            {generating
              ? "Generating\u2026"
              : llm.ready
                ? "Generate"
                : "Finish AI setup"}
          </Button>
        ) : (
          <span />
        )}
        <Button
          size="lg"
          disabled={pending || generating}
          aria-keyshortcuts={commitShortcutAria(resolvedPlatform)}
          onClick={() => void commit()}
        >
          {pending ? "Committing\u2026" : "Commit"}
          <Kbd variant="bare" aria-hidden className="text-inherit opacity-70">
            {commitShortcutLabel(resolvedPlatform)}
          </Kbd>
        </Button>
      </div>
    </div>
  );
}
