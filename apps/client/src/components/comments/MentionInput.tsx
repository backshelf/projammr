"use client";

import {
  type Mentionable,
  useCommentBackend,
} from "@/components/comments/comment-backend";
import { ComposeInput } from "@/components/comments/compose-ui";
import {
  insertMention,
  matchMentions,
  mentionQueryAt,
  type MentionQuery,
} from "@/components/comments/mention-query";
import { useCurrentProjectId } from "@/components/layout/CurrentProjectProvider";
import { cn } from "@workspace/ui/lib/utils";
import {
  type ComponentProps,
  type KeyboardEvent,
  type Ref,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

const MAX_SHOWN = 6;

/**
 * The text field of a composer. Typing `@` offers the project's members under
 * it: arrows choose, Enter or Tab takes one, Escape puts the list away. Where
 * the backend names nobody (a share page) it is a plain field.
 */
export function MentionInput({
  value,
  onValueChange,
  onKeyDown,
  ref,
  ...props
}: Omit<ComponentProps<typeof ComposeInput>, "value" | "onChange" | "ref"> & {
  value: string;
  onValueChange: (value: string) => void;
  ref?: Ref<HTMLTextAreaElement>;
}) {
  const { mentionable } = useCommentBackend();
  const projectId = useCurrentProjectId();
  const listId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => fieldRef.current!, []);

  const [people, setPeople] = useState<Mentionable[] | null>(null);
  const askedRef = useRef(false);
  const [query, setQuery] = useState<MentionQuery | null>(null);
  const [active, setActive] = useState(0);
  // Where the caret goes once the name is in the field.
  const caretRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (caretRef.current === null) return;
    fieldRef.current?.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = null;
  }, [value]);

  const matches =
    query && people
      ? matchMentions(people, query.text).slice(0, MAX_SHOWN)
      : [];
  const open = matches.length > 0;
  const chosen = matches[Math.min(active, matches.length - 1)];

  const look = (content: string, caret: number) => {
    if (!mentionable || projectId === null) return;
    const next = mentionQueryAt(content, caret);
    if (next?.at !== query?.at || next?.text !== query?.text) setActive(0);
    setQuery(next);
    if (!next || askedRef.current) return;
    askedRef.current = true;
    mentionable(projectId).then(setPeople, () => {
      askedRef.current = false;
    });
  };

  const take = (person: Mentionable) => {
    if (!query) return;
    const next = insertMention(value, query, person.name);
    caretRef.current = next.caret;
    setQuery(null);
    onValueChange(next.content);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    if (open && plain && !event.nativeEvent.isComposing) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) {
        event.preventDefault();
        setActive((active + step + matches.length) % matches.length);
        return;
      }
      if (
        (event.key === "Enter" || event.key === "Tab") &&
        !event.shiftKey &&
        chosen
      ) {
        event.preventDefault();
        take(chosen);
        return;
      }
      if (event.key === "Escape") {
        // The list closes, not the panel the composer is in: overlays listen on
        // the document, where React's own listener runs first.
        event.preventDefault();
        event.nativeEvent.stopImmediatePropagation();
        setQuery(null);
        return;
      }
    }
    onKeyDown?.(event);
  };

  return (
    <div className="relative">
      <ComposeInput
        {...props}
        {...(mentionable && {
          "aria-autocomplete": "list" as const,
          "aria-controls": open ? listId : undefined,
          "aria-activedescendant":
            open && chosen ? `${listId}-${chosen.id}` : undefined,
        })}
        ref={fieldRef}
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
          look(event.target.value, event.target.selectionStart);
        }}
        onSelect={(event) => {
          if (query) {
            look(value, event.currentTarget.selectionStart);
          }
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => setQuery(null)}
      />
      <span role="status" className="sr-only">
        {open &&
          `${matches.length} ${matches.length === 1 ? "person" : "people"} to mention. Arrow keys to choose, Enter to take.`}
      </span>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="People to mention"
          className="mt-1 max-h-48 overflow-y-auto border-t border-rule pt-1"
        >
          {matches.map((person) => (
            <li
              key={person.id}
              id={`${listId}-${person.id}`}
              role="option"
              aria-selected={person === chosen}
              // The field keeps its focus, and with it the caret.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => take(person)}
              className={cn(
                "cursor-pointer truncate rounded-sm px-2 py-1 text-small text-ink-soft hover:text-ink coarse:py-2.5",
                person === chosen && "bg-paper-sunk text-ink"
              )}
            >
              {person.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
