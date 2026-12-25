"use client";

import { FormLayout, FormRow } from "@/components/forms/components/FormLayout";
import { ProfileHeatmap } from "@/components/work-heatmap/ProfileHeatmap";
import type { ConnectedApps } from "@workspace/api/api";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import type { PasswordRule } from "@workspace/ui/lib/password-rule";
import type { ReactNode } from "react";
import { ChangeEmailSection } from "./ChangeEmailSection";
import { ChangePasswordSection } from "./ChangePasswordSection";
import { ConnectedAppsSection } from "./ConnectedAppsSection";
import { DeleteAccountSection } from "./DeleteAccountSection";
import { ProfileSection } from "./ProfileSection";
import { SignedInDevicesSection } from "./SignedInDevicesSection";
import type { AccountUser } from "./types";

/** One part of the page, which the hub's search and a `#<id>` link open at. */
function AccountPart({ id, children }: { id: string; children: ReactNode }) {
  return (
    <FormRow
      as="section"
      id={id}
      data-setting-row=""
      className="scroll-mt-24 py-7 motion-ink first:pt-0 data-target:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)]"
    >
      {children}
    </FormRow>
  );
}

/** The Account page: who you are, how you sign in, and what is signed in as you. */
export function AccountSections({
  user,
  hasSaves,
  emailEnabled,
  passwordRule,
  selfDeletion,
  apps,
}: {
  user: AccountUser;
  /** Whether the year-long save grid has anything on it; it is left out if not. */
  hasSaves: boolean;
  /** Whether the instance can send mail, which decides the change-email and
   *  account-deletion path the sections offer. */
  emailEnabled: boolean;
  /** The instance's rule a new password is held to. */
  passwordRule: PasswordRule;
  /** Whether the instance lets an account holder delete their own account;
   *  the section is left out if not. */
  selfDeletion: boolean;
  /** The apps let into the account; null when they could not be read. */
  apps: ConnectedApps | null;
}) {
  return (
    <FormLayout>
      <AccountPart id="account-profile">
        <ProfileSection user={user} />
      </AccountPart>
      <AccountPart id="account-email">
        <ChangeEmailSection user={user} emailEnabled={emailEnabled} />
      </AccountPart>
      <AccountPart id="account-password">
        <ChangePasswordSection passwordRule={passwordRule} />
      </AccountPart>
      <AccountPart id="account-devices">
        <SignedInDevicesSection />
      </AccountPart>
      {apps && (apps.enabled || apps.apps.length > 0) && (
        <AccountPart id="account-apps">
          <ConnectedAppsSection initial={apps.apps} />
        </AccountPart>
      )}
      {hasSaves && (
        <AccountPart id="account-activity">
          <SectionHead>ACTIVITY</SectionHead>
          <ProfileHeatmap />
        </AccountPart>
      )}
      {selfDeletion && (
        <AccountPart id="account-delete">
          <DeleteAccountSection emailEnabled={emailEnabled} />
        </AccountPart>
      )}
    </FormLayout>
  );
}
