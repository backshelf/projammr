import type {
  BlockNoteEditor,
  BlockSchema,
  InlineContentSchema,
  StyleSchema,
} from "@blocknote/core";
import { SuggestionMenu } from "@blocknote/core/extensions";

/** Opens the rhyme or synonym menu at the caret, as typing its prefix does. */
export function openLookup<
  B extends BlockSchema,
  I extends InlineContentSchema,
  S extends StyleSchema,
>(editor: BlockNoteEditor<B, I, S>, prefix: string) {
  editor.focus();
  editor.getExtension(SuggestionMenu)?.openSuggestionMenu(prefix, {
    deleteTriggerCharacter: true,
    ignoreQueryLength: true,
  });
}
