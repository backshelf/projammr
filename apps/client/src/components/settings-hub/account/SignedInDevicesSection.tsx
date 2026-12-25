"use client";

import { authClient } from "@workspace/api/lib/auth-client";
import { Button } from "@workspace/ui/components/button";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import { FieldLegend, FieldSet } from "@workspace/ui/components/field";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  describeDevice,
  revokeDeviceSession,
  sortByLastActive,
  type DeviceSession,
} from "./devices";
import { FieldDescriptionText } from "./section-parts";

export function SignedInDevicesSection() {
  const { data: currentSession } = authClient.useSession();
  const format = useFormat();
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [confirmSession, setConfirmSession] = useState<DeviceSession | null>(
    null
  );

  useEffect(() => {
    let cancelled = false;
    authClient.listSessions().then(({ data }) => {
      if (!cancelled) setSessions((data ?? []) as DeviceSession[]);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const revoke = async (token: string) => {
    setPendingToken(token);
    const result = await revokeDeviceSession(token, authClient);
    setPendingToken(null);

    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    setSessions((prev) => prev?.filter((s) => s.token !== token) ?? prev);
    toast.success("Device signed out");
  };

  return (
    <div className="flex flex-col gap-4">
      <FieldSet>
        <FieldLegend>Signed-in devices</FieldLegend>
        <FieldDescriptionText>
          Where your account is currently signed in.
        </FieldDescriptionText>
        {sessions && sessions.length > 0 && (
          <Rows>
            {sortByLastActive(sessions).map((session) => {
              const isCurrent = session.id === currentSession?.session.id;
              return (
                <Row key={session.id}>
                  <RowMain>
                    <RowTitle>
                      {describeDevice(session)}
                      {isCurrent && (
                        <span className="text-ink-soft"> (this device)</span>
                      )}
                    </RowTitle>
                    <RowMeta>
                      Last active {format.relative(session.updatedAt)}
                    </RowMeta>
                  </RowMain>
                  {!isCurrent && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmSession(session)}
                      disabled={pendingToken === session.token}
                      className="shrink-0 text-ink-soft hover:text-danger"
                    >
                      Sign out
                    </Button>
                  )}
                </Row>
              );
            })}
          </Rows>
        )}
      </FieldSet>
      <ConfirmDeleteDialog
        open={confirmSession !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmSession(null);
        }}
        title={
          confirmSession
            ? `Sign out ${describeDevice(confirmSession)}?`
            : "Sign out device?"
        }
        description="That device will need to sign in again to access your account."
        confirmLabel="Sign out"
        onConfirm={async () => {
          if (!confirmSession) return;
          const token = confirmSession.token;
          setConfirmSession(null);
          await revoke(token);
        }}
      />
    </div>
  );
}
