import { Check, X } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";

/**
 * Confirm and cancel for an open inline editor. Confirm is ink and cancel is
 * `--danger`; neither invents a hue, so a row of editors reads as one control
 * pair rather than a traffic light. A press leaves focus in the input, since
 * leaving it is itself a save.
 */
export const InlineEditActions = ({
  onConfirm,
  onCancel,
  disabled,
  label,
}: {
  onConfirm: () => void;
  onCancel: () => void;
  disabled?: boolean;
  /** Names the field in the two button labels, e.g. "title" or "ISRC". */
  label: string;
}) => (
  <div
    className={"flex shrink-0 gap-0.5 coarse:gap-2"}
    onMouseDown={(event) => event.preventDefault()}
  >
    <Button
      variant={"ghost"}
      size={"icon-xs"}
      onClick={onConfirm}
      disabled={disabled}
      aria-label={`Save ${label}`}
      className={
        "text-ink-soft hover:text-ink coarse:size-11 coarse:after:inset-0"
      }
    >
      <Check size={14} />
    </Button>
    <Button
      variant={"ghost"}
      size={"icon-xs"}
      onClick={onCancel}
      disabled={disabled}
      aria-label={`Cancel editing ${label}`}
      className={
        "text-danger hover:opacity-80 coarse:size-11 coarse:after:inset-0"
      }
    >
      <X size={14} />
    </Button>
  </div>
);
