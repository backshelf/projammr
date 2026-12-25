"use client";

import { signInCopy } from "@/lib/sign-in-copy";
import type { Instance } from "@workspace/api/api";
import {
  AuthCardRegister,
  AuthCardSignIn,
} from "@workspace/ui/components/forms/auth-card-tabs";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { passwordRecovery } from "./password-recovery";

/**
 * Loaded only when the card renders: its forms carry zod and react-hook-form,
 * and the home route also serves the project list to signed-in readers, who
 * never see it.
 */
const AuthCard = dynamic(() =>
  import("@workspace/ui/components/forms/auth-card").then((mod) => mod.AuthCard)
);

export function AuthWrapper({
  instance,
  next,
}: {
  /** Absent when `GET /api/instance` failed; the card falls back to its
   *  ordinary sign-in-or-register copy rather than blocking on it. */
  instance?: Pick<
    Instance,
    "hasUsers" | "registration" | "emailEnabled" | "passwordMin" | "passwordMax"
  >;
  /** The page being signed in for, which a password reset comes back to. */
  next?: string;
}) {
  const router = useRouter();
  const copy = instance && signInCopy(instance);
  const signIn = (
    <AuthCardSignIn key="signin" recovery={passwordRecovery(instance, next)} />
  );
  const register = copy?.hideRegister ? null : (
    <AuthCardRegister key="register" passwordRule={instance} />
  );

  return (
    <AuthCard
      onSuccess={() => router.refresh()}
      title={copy?.title}
      description={copy?.description}
    >
      {copy?.defaultTab === "register"
        ? [register, signIn]
        : [signIn, register]}
    </AuthCard>
  );
}
