"use client";

import {
  BottomSheet,
  SHEET_ROW,
  SheetCancelRow,
} from "@/components/dock/BottomSheet";
import { INSTALL_COMMAND_ID } from "@/components/commands/palette";
import { useCommands, useRunCommand } from "@/components/commands/provider";
import { AppLink } from "@/components/navigation/AppLink";
import { ACCOUNT_HREF, SETTINGS_HREF } from "@/lib/settings/href";
import { signOut } from "@/lib/sign-out";
import { imageUrl } from "@/lib/utils";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@workspace/ui/components/avatar";
import { SheetClose } from "@workspace/ui/components/sheet";
import { LABEL } from "@workspace/ui/lib/shell";
import { DOCS } from "@workspace/ui/lib/site";
import { cn } from "@workspace/ui/lib/utils";
import { UserCircle } from "@backshelf/icons";
import { THEMES } from "@workspace/settings/appearance";
import { useTheme } from "@/components/theme/AppThemeProvider";

export function AccountSheet({
  user,
}: {
  user: { name: string; email: string; image?: string | null };
}) {
  const { theme, setTheme } = useTheme();
  const install = useCommands().find(({ id }) => id === INSTALL_COMMAND_ID);
  const run = useRunCommand();

  return (
    <BottomSheet
      title={"Account"}
      trigger={
        <button
          type={"button"}
          className={"flex size-11 shrink-0 items-center justify-center"}
          aria-label={"Account"}
        >
          <Avatar className={"size-8"}>
            <AvatarImage src={imageUrl(user.image, 64)} alt={""} />
            <AvatarFallback>
              <UserCircle />
            </AvatarFallback>
          </Avatar>
        </button>
      }
    >
      <div className={cn(SHEET_ROW, "gap-3 py-2")}>
        <Avatar className={"size-8"}>
          <AvatarImage src={imageUrl(user.image, 64)} alt={""} />
          <AvatarFallback>
            <UserCircle />
          </AvatarFallback>
        </Avatar>
        <div className={"flex min-w-0 flex-col"}>
          <span className={"truncate"}>{user.name}</span>
          <span className={"truncate text-micro text-ink-soft"}>
            {user.email}
          </span>
        </div>
      </div>
      <SheetClose asChild nativeButton={false}>
        <AppLink href={ACCOUNT_HREF} prefetch="intent" className={SHEET_ROW}>
          Account
        </AppLink>
      </SheetClose>
      <SheetClose asChild nativeButton={false}>
        <AppLink href={SETTINGS_HREF} prefetch="intent" className={SHEET_ROW}>
          Settings
        </AppLink>
      </SheetClose>
      <SheetClose asChild nativeButton={false}>
        <a
          href={DOCS.guide}
          target="_blank"
          rel="noreferrer"
          className={SHEET_ROW}
        >
          Help and docs
          <span className={"sr-only"}> (opens in a new tab)</span>
        </a>
      </SheetClose>
      {install?.available && (
        <SheetClose className={SHEET_ROW} onClick={() => run(install.id)}>
          {install.label}
        </SheetClose>
      )}
      <div className={cn(SHEET_ROW, "justify-between")}>
        <span>Theme</span>
        <span className={"flex items-center gap-2"}>
          {THEMES.map((option) => (
            <button
              key={option}
              type={"button"}
              onClick={() => setTheme(option)}
              aria-pressed={theme === option}
              className={cn(
                LABEL,
                "min-h-11 min-w-11 rounded-sm border border-rule px-3",
                theme === option ? "border-art text-ink" : "text-ink-soft"
              )}
            >
              {option}
            </button>
          ))}
        </span>
      </div>
      <button
        type={"button"}
        onClick={signOut}
        className={cn(SHEET_ROW, "text-destructive")}
      >
        Sign out
      </button>
      <SheetCancelRow />
    </BottomSheet>
  );
}
