"use client";

import { SHORTCUTS_SCOPE } from "@/components/commands/palette";
import {
  useCommands,
  useCommandScope,
  useShortcutsOverlay,
} from "@/components/commands/provider";
import { ComboCaps } from "@/components/hotkeys/combo-caps";
import {
  shortcutGroups,
  type ShortcutLine,
} from "@/components/hotkeys/shortcut-groups";
import { AppLink } from "@/components/navigation/AppLink";
import { settingsHref } from "@/lib/settings/href";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { useIsApplePlatform } from "@workspace/ui/hooks/use-apple-platform";
import { MENU_LABEL } from "@workspace/ui/lib/overlay";
import { cn } from "@workspace/ui/lib/utils";
import { Fragment, type ReactNode, useEffect, useId, useState } from "react";

/** A command run by typing its word in the palette. */
type TypedCommand = { id: string; prefix: string; description: string };

/** One group: a heading and the list it labels. */
function ShortcutSection({
  group,
  children,
}: {
  group: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3 id={headingId} className={MENU_LABEL}>
        {group}
      </h3>
      <ul className="flex flex-col gap-1.5">{children}</ul>
    </section>
  );
}

/**
 * A label and its keys. Modifiers read "plus" and chord steps "then" to a
 * screen reader; a command that cannot run here says so in words as well as
 * in its faded ink.
 */
function ShortcutRow({
  command,
  apple,
}: {
  command: ShortcutLine;
  apple: boolean;
}) {
  return (
    <li
      data-available={command.available}
      className="flex items-center justify-between gap-4"
    >
      <span
        className={cn(
          "min-w-0 text-small",
          command.available ? "text-ink" : "text-ink-faint"
        )}
      >
        {command.label}
        {!command.available && (
          <span className="sr-only"> (not available on this page)</span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {command.combos.map((combo, index) => (
          <Fragment key={combo}>
            {index > 0 && (
              <span className="text-small text-ink-faint">
                <span aria-hidden>–</span>
                <span className="sr-only">to</span>
              </span>
            )}
            <ComboCaps
              combo={combo}
              apple={apple}
              capClassName={
                command.available ? "text-ink-soft" : "text-ink-faint"
              }
            />
          </Fragment>
        ))}
      </span>
    </li>
  );
}

/** The palette's typed commands, loaded with the list: they bring the palette's own code with them. */
function useTypedCommands(): readonly TypedCommand[] {
  const [typed, setTyped] = useState<readonly TypedCommand[]>([]);
  useEffect(() => {
    let live = true;
    import("@/components/command-palette/action-context").then(
      ({ PREFIX_COMMANDS }) => {
        if (live) setTyped(PREFIX_COMMANDS);
      },
      // Offline, or a chunk from a build since replaced: the keys still list.
      () => {}
    );
    return () => {
      live = false;
    };
  }, []);
  return typed;
}

function ShortcutsOverlayBody({
  apple,
  onClose,
}: {
  apple: boolean;
  onClose: () => void;
}) {
  const commands = useCommands();
  const typed = useTypedCommands();
  const [query, setQuery] = useState("");
  const groups = shortcutGroups(commands, query);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const typedRows = typed.filter(({ prefix, description }) => {
    const text = `type a command ${prefix} ${description}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });

  return (
    <>
      <Input
        type="search"
        aria-label="Filter shortcuts"
        placeholder="Filter shortcuts…"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          // The field has focus from the start, where `?` would only be typed.
          if (event.key !== "?") return;
          event.preventDefault();
          onClose();
        }}
      />
      <div
        role="region"
        aria-label="Shortcuts by group"
        tabIndex={0}
        className="-mr-2 flex max-h-[min(60dvh,32rem)] flex-col gap-6 overflow-y-auto overscroll-contain pr-2 outline-none focus-visible:focus-ring"
      >
        {groups.map(([group, lines]) => (
          <ShortcutSection key={group} group={group}>
            {lines.map((line) => (
              <ShortcutRow key={line.id} command={line} apple={apple} />
            ))}
          </ShortcutSection>
        ))}
        {typedRows.length > 0 && (
          <ShortcutSection group="Type a command in the palette">
            {typedRows.map(({ id, prefix, description }) => (
              <li
                key={id}
                className="flex items-baseline justify-between gap-4 text-small"
              >
                <span className="min-w-0 text-ink">{description}</span>
                <span className="shrink-0 font-mono text-ink-soft">
                  {prefix.trim()}…
                </span>
              </li>
            ))}
          </ShortcutSection>
        )}
        {groups.length === 0 && typedRows.length === 0 && (
          <p role="status" className="text-small text-ink-soft">
            No shortcut matches “{query.trim()}”.
          </p>
        )}
      </div>
      <p className="text-small text-ink-soft">
        <AppLink
          href={settingsHref({ section: "personal", group: "keybindings" })}
          onClick={onClose}
          className="text-ink underline decoration-rule underline-offset-4 motion-ink hover:decoration-ink-soft focus-visible:decoration-ink"
        >
          Change these keys in Settings
        </AppLink>
      </p>
    </>
  );
}

/**
 * Every command the keyboard can run, whether or not its surface is on this
 * page, with this page's first; one that cannot run here and now is greyed. While open it holds a
 * modal scope above any dialog's, so the `?` that opened it closes it.
 */
export function ShortcutsOverlay() {
  const { open, setOpen } = useShortcutsOverlay();
  const apple = useIsApplePlatform();

  useCommandScope(SHORTCUTS_SCOPE, undefined, open, {
    modal: true,
    onTop: true,
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Everything the keyboard does, this page&apos;s keys first. Greyed
            keys do nothing on this page right now.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <ShortcutsOverlayBody apple={apple} onClose={() => setOpen(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}
