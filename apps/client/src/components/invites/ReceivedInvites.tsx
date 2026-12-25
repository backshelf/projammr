"use client";

import { useAnswerInvite } from "@/components/invites/use-answer-invite";
import type { ReceivedInvite } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  Row,
  RowMain,
  RowMeta,
  Rows,
  RowTitle,
} from "@workspace/ui/components/layout/rows";

/** The invites waiting for the reader, each to accept or decline. */
export function ReceivedInvites({ invites }: { invites: ReceivedInvite[] }) {
  const format = useFormat();
  const { answering, accept, decline } = useAnswerInvite();

  return (
    <Rows>
      {invites.map((invite) => (
        <Row key={invite.id} className="phone:flex-wrap phone:gap-y-2">
          <RowMain className="text-left phone:basis-full">
            <RowTitle>{invite.projectName}</RowTitle>
            <RowMeta>
              {invite.role} · invited by {invite.invitedByName ?? "someone"} ·
              expires {format.date(invite.expiresAt)}
            </RowMeta>
          </RowMain>
          <div className="flex shrink-0 items-center gap-2 phone:w-full phone:justify-end">
            <Button
              size="sm"
              disabled={answering !== null}
              onClick={() => void accept(invite)}
              aria-label={`Accept the invite to ${invite.projectName}`}
              className="phone:min-h-11"
            >
              Accept
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={answering !== null}
              onClick={() => void decline(invite)}
              aria-label={`Decline the invite to ${invite.projectName}`}
              className="text-ink-soft phone:min-h-11"
            >
              Decline
            </Button>
          </div>
        </Row>
      ))}
    </Rows>
  );
}
