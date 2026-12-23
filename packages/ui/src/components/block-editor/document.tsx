"use client";

import { useCreateBlockNote, useEditorChange } from "@blocknote/react";
import { EditorFrame } from "./frame";
import { useBlockDocument } from "./use-document";
import { editorDomAttributes, type VariantProps } from "./variants";

/** Prose: BlockNote's default schema, no extensions. */
export default function DocumentEditor({
  value,
  onChange,
  onDocumentDirty,
  editable,
  placeholder,
  ariaLabel,
  theme,
}: VariantProps) {
  const { initialContent, onDocumentChange } = useBlockDocument({
    value,
    onChange,
    onDocumentDirty,
  });

  // ponytail: BlockNote's placeholder API uses key "default", not "none".
  const editor = useCreateBlockNote({
    initialContent,
    domAttributes: editorDomAttributes(ariaLabel),
    placeholders: placeholder ? { default: placeholder } : undefined,
  });

  useEditorChange(onDocumentChange, editor);

  return <EditorFrame editor={editor} editable={editable} theme={theme} />;
}
