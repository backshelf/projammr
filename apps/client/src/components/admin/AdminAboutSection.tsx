"use client";

import {
  updateAvailability,
  type ReleaseCheckStatus,
} from "@/components/admin/update-availability";
import { DocsLink } from "@/components/navigation/DocsLink";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { DOCS, SITE } from "@workspace/ui/lib/site";
import { useEffect, useState } from "react";

const LATEST_RELEASE_URL =
  "https://api.github.com/repos/backshelf/projammr/releases/latest";

type ReleaseCheckResult = {
  status: ReleaseCheckStatus;
  tag: string | null;
};

/** Fetched in the browser, not on the server: an instance behind a firewall
 *  can still show its own version even when it cannot reach GitHub, and the
 *  request only ever fires for an admin looking at this pane. */
function useLatestReleaseTag(enabled: boolean): ReleaseCheckResult {
  const [prevEnabled, setPrevEnabled] = useState(enabled);
  const [result, setResult] = useState<ReleaseCheckResult>(() => ({
    status: enabled ? "loading" : "disabled",
    tag: null,
  }));

  if (prevEnabled !== enabled) {
    setPrevEnabled(enabled);
    setResult({ status: enabled ? "loading" : "disabled", tag: null });
  }

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();

    fetch(LATEST_RELEASE_URL, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("http"))))
      .then((data: { tag_name?: string } | null) => {
        if (controller.signal.aborted) return;
        if (data?.tag_name) {
          setResult({ status: "ready", tag: data.tag_name });
        } else {
          setResult({ status: "error", tag: null });
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setResult({ status: "error", tag: null });
      });

    return () => controller.abort();
  }, [enabled]);

  if (!enabled) return { status: "disabled", tag: null };
  return prevEnabled === enabled ? result : { status: "loading", tag: null };
}

export function AdminAboutSection({
  version,
  updateCheck,
}: {
  version: string;
  updateCheck: boolean;
}) {
  const release = useLatestReleaseTag(updateCheck);
  const availability = updateAvailability(
    updateCheck,
    version,
    release.tag,
    release.status
  );

  return (
    <section>
      <Rows>
        <Row>
          <RowMain>
            <RowTitle>Version</RowTitle>
            <RowMeta>Running on this instance</RowMeta>
          </RowMain>
          <span className="shrink-0 text-small text-ink-soft tabular-nums">
            {version}
          </span>
        </Row>
        {availability.checked && (
          <Row>
            <RowMain>
              <RowTitle>
                {availability.state === "available"
                  ? `${availability.latest} available`
                  : availability.state === "loading"
                    ? "Checking for updates…"
                    : availability.state === "unavailable"
                      ? "Could not check for updates"
                      : "Up to date"}
              </RowTitle>
              {availability.available && (
                <RowMeta>
                  <a
                    href={`${SITE.repository}/releases/tag/${availability.latest}`}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-3 hover:text-ink"
                  >
                    Read the changelog
                  </a>
                </RowMeta>
              )}
            </RowMain>
          </Row>
        )}
        <Row>
          <RowMain>
            <RowTitle>Help and docs</RowTitle>
            <RowMeta>
              <DocsLink href={DOCS.guide}>Read the guide</DocsLink>
            </RowMeta>
          </RowMain>
        </Row>
      </Rows>
    </section>
  );
}
