"use client";

import { browserApi } from "@/lib/browser-api";
import type { ConnectedApp } from "@workspace/api/api";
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
import { useState } from "react";
import { toast } from "sonner";
import { FieldDescriptionText } from "./section-parts";

const appName = ({ name, clientId }: ConnectedApp) => name ?? clientId;

/** What an app may do, from the scopes it was granted. */
const appAccess = ({ scopes }: ConnectedApp) =>
  scopes.includes("write") ? "Can read and change" : "Can read";

/** The AI assistants and other apps let into the account, and what takes each one out. */
export function ConnectedAppsSection({
  initial,
}: {
  initial: readonly ConnectedApp[];
}) {
  const format = useFormat();
  const [apps, setApps] = useState(initial);
  const [asked, setAsked] = useState<ConnectedApp | null>(null);

  const disconnect = async (app: ConnectedApp) => {
    const { error } = await browserApi
      .DELETE("/api/me/apps/{clientId}", {
        params: { path: { clientId: app.clientId } },
      })
      .catch(() => ({ error: true }));
    if (error) {
      toast.error(`Couldn't disconnect ${appName(app)}`);
      return;
    }
    setApps((prev) => prev.filter(({ clientId }) => clientId !== app.clientId));
    toast.success(`${appName(app)} disconnected`);
  };

  return (
    <>
      <FieldSet>
        <FieldLegend>Connected apps</FieldLegend>
        <FieldDescriptionText>
          {apps.length === 0
            ? "No AI assistant or other app is connected to your account. One asks you here before it gets in."
            : "AI assistants and other apps you let into your account."}
        </FieldDescriptionText>
        {apps.length > 0 && (
          <Rows>
            {apps.map((app) => (
              <Row key={app.clientId}>
                <RowMain>
                  <RowTitle title={appName(app)}>{appName(app)}</RowTitle>
                  <RowMeta>
                    {appAccess(app)} · signed in{" "}
                    {format.relative(app.lastSignInAt)}
                  </RowMeta>
                </RowMain>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Disconnect ${appName(app)}`}
                  onClick={() => setAsked(app)}
                  className="shrink-0 text-ink-soft hover:text-danger"
                >
                  Disconnect
                </Button>
              </Row>
            ))}
          </Rows>
        )}
      </FieldSet>
      <ConfirmDeleteDialog
        open={asked !== null}
        onOpenChange={(open) => {
          if (!open) setAsked(null);
        }}
        title={asked ? `Disconnect ${appName(asked)}?` : "Disconnect app?"}
        description="It loses access at once. To come back it has to ask you again."
        confirmLabel="Disconnect"
        onConfirm={async () => {
          if (!asked) return;
          const app = asked;
          setAsked(null);
          await disconnect(app);
        }}
      />
    </>
  );
}
