import type { PartialBlock } from "@blocknote/core";
import { parseInitialValue } from "@workspace/ui/lib/block-document";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useCallback, useState } from "react";

type UseBlockDocumentOptions = {
  value?: string;
  onChange?: (json: string) => void;
  onDocumentDirty?: (readBlocks: () => PartialBlock[]) => void;
  normalise?: (blocks: PartialBlock[]) => PartialBlock[];
};

/**
 * The document half of an editor variant: the blocks it starts from and the
 * change handler that notifies callers.
 *
 * The blocks are parsed once — a mounted editor owns its document and never
 * re-reads `initialContent`, so re-parsing the incoming string on every
 * keystroke is pure waste. `onDocumentChange` keeps one identity for the life
 * of the editor and reads the caller's callbacks through refs, so
 * `useEditorChange` subscribes once instead of on every render.
 *
 * Callers that pass `onDocumentDirty` receive a lazy block reader and avoid
 * per-keystroke `JSON.stringify`; callers that pass `onChange` still receive
 * serialized JSON on each edit.
 *
 * `normalise` reshapes the parsed blocks into what the variant's schema
 * expects — it runs in the same one-off pass as the parse.
 */
export function useBlockDocument({
  value,
  onChange,
  onDocumentDirty,
  normalise,
}: UseBlockDocumentOptions) {
  const [initialContent] = useState(() => {
    const blocks = parseInitialValue(value);
    return normalise ? normalise(blocks) : blocks;
  });
  const onChangeRef = useLatestRef(onChange);
  const onDocumentDirtyRef = useLatestRef(onDocumentDirty);

  const onDocumentChange = useCallback(
    (editor: { document: unknown }) => {
      onDocumentDirtyRef.current?.(() => editor.document as PartialBlock[]);
      if (onChangeRef.current) {
        onChangeRef.current(JSON.stringify(editor.document));
      }
    },
    [onChangeRef, onDocumentDirtyRef]
  );

  return { initialContent, onDocumentChange };
}
