"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { useCopied } from "@/hooks/use-copied";
import { samplesPageHref, type SamplesDefaults } from "@/lib/samples-graph";
import { sampleDownloadHref, sampleState } from "@/lib/sample-state";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { Session } from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { SectionAction } from "@workspace/ui/components/layout/empty-section";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { keyedByContent } from "@workspace/ui/lib/keyed";
import { sampleFileName, sampleFolder } from "@workspace/ui/lib/sample-path";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";

/** How many of the samples Live can find are listed before the rest is folded. */
const FIRST_ROWS = 10;

/**
 * The samples a session's file references: the filename over its folder, and,
 * per sample, how many other sets in the project use it (from each sample's
 * `otherSessions` count). What Live cannot find comes first, all of it, with
 * what to do about it; the rest folds after the first few. A reach links to
 * the sample's row on the samples page, written against the viewer's
 * `defaults` for that page.
 */
export function SessionSamples({
  session,
  defaults,
}: {
  session: Pick<Session, "id" | "projectId" | "samples" | "repoId">;
  defaults: SamplesDefaults;
}) {
  const [all, setAll] = useState(false);
  const { copied, copy } = useCopied();
  const samples = session.samples ?? [];
  const missing = samples.filter((s) => s.status === "missing");
  const found = samples.filter((s) => s.status !== "missing");
  const outside = found.filter((s) => s.kind === "outside").length;
  const shown = [...missing, ...(all ? found : found.slice(0, FIRST_ROWS))];
  const folded = samples.length - shown.length;

  return (
    <section>
      <SectionHead count={samples.length}>SAMPLES</SectionHead>
      {missing.length > 0 && (
        <div className="mb-3 text-small text-pretty">
          <p className="text-ink">
            Live can&apos;t find {pluralizeCount(missing.length, "sample")},
            listed first.
          </p>
          <p className="text-ink-soft">
            In Live, open File › Manage Files › Manage Set and choose Locate to
            point it at them.
          </p>
          <SectionAction
            onClick={() => void copy(missing.map((s) => s.path).join("\n"))}
          >
            {copied ? "Copied" : "Copy list of missing files"}
          </SectionAction>
        </div>
      )}
      {outside > 0 && (
        <p className="mb-3 text-small text-pretty text-ink-soft">
          {pluralizeCount(outside, "sample")} {outside === 1 ? "lives" : "live"}{" "}
          outside the project. Collect All and Save in Live copies{" "}
          {outside === 1 ? "it" : "them"} in.
        </p>
      )}
      <Rows as="ul">
        {keyedByContent(shown, (s) => s.path).map(({ key, item: sample }) => {
          const name = sampleFileName(sample.path);
          const folder = sampleFolder(sample.path);
          const state = sampleState(sample, session.repoId != null);
          const isMissing = state === "missing";
          const download = sampleDownloadHref(session.repoId, sample.object);
          const others = sample.otherSessions;

          return (
            <Row as="li" key={key}>
              <RowMain>
                <RowTitle
                  title={sample.path}
                  className={cn(isMissing && "text-ink-faint line-through")}
                >
                  {isMissing && <span aria-hidden>− </span>}
                  {name}
                </RowTitle>
                {folder && <RowMeta>{folder}</RowMeta>}
              </RowMain>
              {state === "not pushed" && session.repoId != null ? (
                <AppLink
                  href={hrefFromParsedRoute(
                    { kind: "repo", repoId: session.repoId },
                    session.projectId
                  )}
                  className="shrink-0 rounded-sm text-micro text-ink-soft outline-none hover:text-ink hover:underline focus-visible:focus-ring coarse:inline-flex coarse:min-h-11 coarse:items-center"
                >
                  not pushed
                  <span className="sr-only"> (see the repository)</span>
                </AppLink>
              ) : (
                state != null && (
                  <span className="shrink-0 text-micro text-ink-soft">
                    {state}
                  </span>
                )
              )}
              {state === "on the hub" && download && (
                <a
                  href={download}
                  download
                  aria-label={`Download ${name}`}
                  className="shrink-0 rounded-sm text-micro text-ink-soft outline-none hover:text-ink hover:underline focus-visible:focus-ring coarse:inline-flex coarse:min-h-11 coarse:items-center"
                >
                  Download
                </a>
              )}
              {others > 0 && (
                <AppLink
                  href={samplesPageHref(
                    session.projectId,
                    {
                      sample: sample.path,
                      library: sample.kind === "library",
                    },
                    defaults
                  )}
                  className="shrink-0 rounded-sm text-micro text-ink-soft outline-none hover:text-ink hover:underline focus-visible:focus-ring coarse:inline-flex coarse:min-h-11 coarse:items-center"
                >
                  in {others} other {others === 1 ? "set" : "sets"}
                  <span className="sr-only"> using {name}</span>
                </AppLink>
              )}
            </Row>
          );
        })}
      </Rows>
      {folded > 0 && (
        <SectionAction className="mt-2" onClick={() => setAll(true)}>
          Show {folded} more
        </SectionAction>
      )}
    </section>
  );
}
