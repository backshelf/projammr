import { DeviceApproval } from "@/components/auth/DeviceApproval";
import { DitDownloads } from "@/components/dit/DitDownloads";
import { InstanceAddress } from "@/components/dit/InstanceAddress";
import { DocsLink } from "@/components/navigation/DocsLink";
import { DOCS } from "@workspace/ui/lib/site";
import type { ReactNode } from "react";

/**
 * From no dit to a tracked Ableton folder, in order. The code box is the way in
 * when dit could not open this page with its code by itself.
 */
export function DitSetup() {
  return (
    <div className="flex w-full max-w-lg flex-col gap-6 text-left">
      <ol className="flex flex-col">
        <Step number={1} title="Install dit">
          <DitDownloads />
        </Step>
        <Step number={2} title="Sign in from dit">
          <p>
            Open dit from the menu bar or the system tray, put this address in
            Instance, and choose Sign in.
          </p>
          <InstanceAddress />
          <p>
            If dit doesn&apos;t trust this address&apos;s certificate,{" "}
            <DocsLink href={DOCS.https}>
              install the certificate on that computer
            </DocsLink>{" "}
            and try again.
          </p>
        </Step>
        <Step number={3} title="Approve it here">
          <p>
            dit opens this page in your browser with its code filled in. If it
            doesn&apos;t, type the code yourself.
          </p>
          <DeviceApproval inline />
        </Step>
        <Step number={4} title="Track your music">
          <p>
            Open a set in Ableton Live and dit offers to track its project
            folder. To add many at once, choose Bring in projects… in dit.
          </p>
        </Step>
      </ol>
      <DocsLink href={DOCS.installDit} className="self-start text-small">
        The full guide to installing dit
      </DocsLink>
    </div>
  );
}

function Step({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-4 border-t border-rule py-5">
      <span
        aria-hidden
        className="w-4 shrink-0 font-mono text-body text-ink-soft tabular-nums"
      >
        {number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3 text-small text-pretty text-ink-soft">
        <h2 className="text-body font-medium text-ink">{title}</h2>
        {children}
      </div>
    </li>
  );
}
