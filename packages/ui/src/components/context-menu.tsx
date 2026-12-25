"use client";

import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { Check, ChevronRight } from "@backshelf/icons";
import * as React from "react";

import {
  MENU_ITEM,
  MENU_POPUP,
  MENU_SUB_TRIGGER,
  MENU_TOGGLE_ITEM,
  useSelectableItem,
} from "@workspace/ui/lib/menu";
import { useModalScope } from "@workspace/ui/lib/modal-scope";
import { AnimatePresence, m, POP } from "@workspace/ui/lib/motion";
import {
  composeRender,
  MENU_LABEL,
  OVERLAY_COLLISION_PADDING,
  OVERLAY_MAX_HEIGHT,
  OVERLAY_MAX_WIDTH,
} from "@workspace/ui/lib/overlay";
import {
  OverlayPresenceContext,
  PRESENT,
  useOverlayOpen,
  useOverlayPresence,
} from "@workspace/ui/lib/overlay-presence";
import { cn } from "@workspace/ui/lib/utils";

type AsChild = { asChild?: boolean };

const CONTEXT_MENU_ITEM = cn("group/context-menu-item", MENU_ITEM);

function ContextMenu({
  children,
  open,
  defaultOpen,
  onOpenChange,
  onOpenChangeComplete,
  ...props
}: Omit<ContextMenuPrimitive.Root.Props, "children" | "actionsRef"> & {
  children?: React.ReactNode;
}) {
  const { rootProps, presence } = useOverlayOpen<
    ContextMenuPrimitive.Root.ChangeEventDetails,
    ContextMenuPrimitive.Root.Actions
  >({ open, defaultOpen, onOpenChange, onOpenChangeComplete });
  return (
    <ContextMenuPrimitive.Root {...props} {...rootProps}>
      <OverlayPresenceContext value={presence}>
        {children}
      </OverlayPresenceContext>
    </ContextMenuPrimitive.Root>
  );
}

/**
 * Desktop triggers stay selectable so table rows wrapped in this trigger do not
 * inherit `user-select: none` into cells and inline inputs. Coarse pointers
 * keep `select-none` so long-press opens the menu instead of selecting text.
 */
function ContextMenuTrigger({
  className,
  ...props
}: ContextMenuPrimitive.Trigger.Props & AsChild & { className?: string }) {
  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      className={cn("coarse:select-none", className)}
      {...composeRender(props)}
    />
  );
}

function ContextMenuPortal(props: ContextMenuPrimitive.Portal.Props) {
  return (
    <ContextMenuPrimitive.Portal data-slot="context-menu-portal" {...props} />
  );
}

function ContextMenuContent({
  className,
  side,
  align,
  sideOffset,
  alignOffset,
  collisionPadding = OVERLAY_COLLISION_PADDING,
  modalScope = true,
  ...props
}: Omit<ContextMenuPrimitive.Popup.Props, "className" | "render"> &
  Pick<
    ContextMenuPrimitive.Positioner.Props,
    "side" | "align" | "sideOffset" | "alignOffset" | "collisionPadding"
  > & {
    className?: string;
    /**
     * Set false to skip pushing the modal command scope, for non-modal menus
     * that intentionally leave background shortcuts active beneath them.
     */
    modalScope?: boolean;
  }) {
  const { open, onExitComplete } = useOverlayPresence("ContextMenuContent");
  useModalScope(modalScope && open);
  return (
    <AnimatePresence onExitComplete={onExitComplete}>
      {open && (
        <ContextMenuPortal key="context-menu-portal" keepMounted>
          <ContextMenuPrimitive.Positioner
            side={side}
            align={align}
            sideOffset={sideOffset}
            alignOffset={alignOffset}
            collisionPadding={collisionPadding}
            className="z-50"
          >
            <ContextMenuPrimitive.Popup
              data-slot="context-menu-content"
              render={
                <m.div
                  {...PRESENT}
                  variants={POP}
                  initial="hidden"
                  animate="shown"
                  exit="leaving"
                  style={{ transformOrigin: "var(--transform-origin)" }}
                />
              }
              className={cn(
                MENU_POPUP,
                OVERLAY_MAX_WIDTH,
                OVERLAY_MAX_HEIGHT,
                "min-w-32 overflow-x-hidden overflow-y-auto overscroll-contain",
                className
              )}
              {...props}
            />
          </ContextMenuPrimitive.Positioner>
        </ContextMenuPortal>
      )}
    </AnimatePresence>
  );
}

function ContextMenuGroup(props: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="context-menu-group" {...props} />;
}

/**
 * Base UI's `Menu.GroupLabel` throws outside a `Menu.Group` ancestor; kept as
 * a plain styled heading so a caller can head a menu with a label that has no
 * group around it.
 */
function ContextMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<"div"> & { inset?: boolean }) {
  return (
    <div
      data-slot="context-menu-label"
      data-inset={inset}
      className={cn(MENU_LABEL, "px-2 py-1.5 data-inset:pl-7.5", className)}
      {...props}
    />
  );
}

function ContextMenuItem({
  className,
  onClick,
  onSelect,
  inset,
  variant = "default",
  ...props
}: Omit<MenuPrimitive.Item.Props, "onSelect" | "onClick"> &
  AsChild & {
    onClick?: MenuPrimitive.Item.Props["onClick"];
    onSelect?: (event: Event) => void;
    inset?: boolean;
    variant?: "default" | "destructive";
  }) {
  const handleClick = useSelectableItem(onClick, onSelect);
  return (
    <MenuPrimitive.Item
      data-slot="context-menu-item"
      data-inset={inset}
      data-variant={variant}
      onClick={handleClick}
      className={cn(CONTEXT_MENU_ITEM, className)}
      {...composeRender(props)}
    />
  );
}

function ContextMenuCheckboxItem({
  className,
  onClick,
  onSelect,
  children,
  checked,
  inset,
  closeOnClick = true,
  ...props
}: Omit<MenuPrimitive.CheckboxItem.Props, "onSelect" | "onClick"> & {
  onClick?: MenuPrimitive.CheckboxItem.Props["onClick"];
  onSelect?: (event: Event) => void;
  inset?: boolean;
}) {
  const handleClick = useSelectableItem(onClick, onSelect);
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="context-menu-checkbox-item"
      data-inset={inset}
      onClick={handleClick}
      closeOnClick={closeOnClick}
      className={cn(MENU_TOGGLE_ITEM, className)}
      checked={checked}
      {...props}
    >
      <span className="pointer-events-none absolute right-2 flex items-center justify-center">
        <MenuPrimitive.CheckboxItemIndicator>
          <Check />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  );
}

function ContextMenuRadioGroup(props: MenuPrimitive.RadioGroup.Props) {
  return (
    <MenuPrimitive.RadioGroup data-slot="context-menu-radio-group" {...props} />
  );
}

function ContextMenuRadioItem({
  className,
  onClick,
  onSelect,
  children,
  inset,
  closeOnClick = true,
  ...props
}: Omit<MenuPrimitive.RadioItem.Props, "onSelect" | "onClick"> & {
  onClick?: MenuPrimitive.RadioItem.Props["onClick"];
  onSelect?: (event: Event) => void;
  inset?: boolean;
}) {
  const handleClick = useSelectableItem(onClick, onSelect);
  return (
    <MenuPrimitive.RadioItem
      data-slot="context-menu-radio-item"
      data-inset={inset}
      onClick={handleClick}
      closeOnClick={closeOnClick}
      className={cn(MENU_TOGGLE_ITEM, className)}
      {...props}
    >
      <span className="pointer-events-none absolute right-2 flex items-center justify-center">
        <MenuPrimitive.RadioItemIndicator>
          <Check />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}

function ContextMenuSeparator({
  className,
  ...props
}: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border/50", className)}
      {...props}
    />
  );
}

function ContextMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="context-menu-shortcut"
      className={cn(
        "ml-auto text-micro tracking-widest text-muted-foreground group-data-highlighted/context-menu-item:text-accent-foreground",
        className
      )}
      {...props}
    />
  );
}

/** A submenu is its own presence scope: it opens and exits independently of
 *  the menu that hosts it. */
function ContextMenuSub({
  children,
  open,
  defaultOpen,
  onOpenChange,
  onOpenChangeComplete,
  ...props
}: Omit<MenuPrimitive.SubmenuRoot.Props, "children" | "actionsRef"> & {
  children?: React.ReactNode;
}) {
  const { rootProps, presence } = useOverlayOpen<
    MenuPrimitive.SubmenuRoot.ChangeEventDetails,
    MenuPrimitive.Root.Actions
  >({ open, defaultOpen, onOpenChange, onOpenChangeComplete });
  return (
    <MenuPrimitive.SubmenuRoot {...props} {...rootProps}>
      <OverlayPresenceContext value={presence}>
        {children}
      </OverlayPresenceContext>
    </MenuPrimitive.SubmenuRoot>
  );
}

function ContextMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props &
  AsChild & {
    inset?: boolean;
  }) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="context-menu-sub-trigger"
      data-inset={inset}
      className={cn(MENU_SUB_TRIGGER, className)}
      {...composeRender(props)}
    >
      {children}
      <ChevronRight className="ml-auto" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

function ContextMenuSubContent({
  className,
  side = "inline-end",
  align = "start",
  sideOffset,
  alignOffset,
  collisionPadding = OVERLAY_COLLISION_PADDING,
  ...props
}: Omit<MenuPrimitive.Popup.Props, "className" | "render"> &
  Pick<
    MenuPrimitive.Positioner.Props,
    "side" | "align" | "sideOffset" | "alignOffset" | "collisionPadding"
  > & { className?: string }) {
  const { open, onExitComplete } = useOverlayPresence("ContextMenuSubContent");
  return (
    <AnimatePresence onExitComplete={onExitComplete}>
      {open && (
        <ContextMenuPortal key="context-menu-sub-portal" keepMounted>
          <MenuPrimitive.Positioner
            side={side}
            align={align}
            sideOffset={sideOffset}
            alignOffset={alignOffset}
            collisionPadding={collisionPadding}
            className="z-50"
          >
            <MenuPrimitive.Popup
              data-slot="context-menu-sub-content"
              render={
                <m.div
                  {...PRESENT}
                  variants={POP}
                  initial="hidden"
                  animate="shown"
                  exit="leaving"
                  style={{ transformOrigin: "var(--transform-origin)" }}
                />
              }
              className={cn(
                MENU_POPUP,
                OVERLAY_MAX_WIDTH,
                OVERLAY_MAX_HEIGHT,
                "min-w-32 overflow-x-hidden overflow-y-auto overscroll-contain",
                className
              )}
              {...props}
            />
          </MenuPrimitive.Positioner>
        </ContextMenuPortal>
      )}
    </AnimatePresence>
  );
}

export {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuPortal,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
};
