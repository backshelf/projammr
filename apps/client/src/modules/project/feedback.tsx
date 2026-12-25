import { getFeedback } from "@/actions/feedback";
import { FeedbackThreads } from "@/components/feedback/FeedbackThreads";
import { MarkAllReadButton } from "@/components/feedback/MarkAllReadButton";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { AppLink } from "@/components/navigation/AppLink";
import { loaded } from "@/lib/loaded";
import { cachedProject } from "@/lib/server-data";
import { createBreadcrumbs, hrefFromParsedRoute } from "@/lib/utils";
import { searchParam, type RouteSearchParams } from "@/modules/route-module";
import { isActionError } from "@workspace/api/lib/action-result";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";
import { PAGE } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

const PAGE_SIZE = 50;

type Show = "open" | "unread";

const SHOWS: { value: Show; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "unread", label: "Unread" },
];

const NOTHING: Record<Show, string> = {
  open: "Nothing open. Comments are listed here until somebody resolves them.",
  unread: "Nothing unread. You have seen every comment in this project.",
};

const LINK =
  "text-small motion-ink hover:text-ink focus-visible:focus-ring coarse:inline-flex coarse:min-h-11 coarse:items-center";

/** Every comment thread in the project still waiting on someone. */
export default async function FeedbackPage({
  projectId,
  searchParams,
}: {
  projectId: number;
  searchParams: RouteSearchParams;
}) {
  const show: Show =
    searchParam(searchParams.show) === "unread" ? "unread" : "open";
  const page = Math.max(
    1,
    Number.parseInt(searchParam(searchParams.page) ?? "1", 10) || 1
  );

  const [projectResult, feedback] = await Promise.all([
    cachedProject(projectId),
    getFeedback(projectId, {
      show,
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    }),
  ]);

  const project = loaded(projectResult);
  const base = hrefFromParsedRoute({ kind: "feedback" }, projectId);
  const hrefOf = (to: Show, toPage = 1) => {
    const query = new URLSearchParams();
    if (to !== "open") query.set("show", to);
    if (toPage > 1) query.set("page", String(toPage));
    const search = query.toString();
    return search ? `${base}?${search}` : base;
  };
  const pages = isActionError(feedback)
    ? 1
    : Math.max(1, Math.ceil(feedback.total / PAGE_SIZE));

  return (
    <ScrollRoot className={PAGE}>
      <PageHead
        crumbs={
          <Breadcrumbs
            crumbs={[
              ...createBreadcrumbs(project),
              { label: "Feedback", href: base },
            ]}
          />
        }
        title="Feedback"
        lede="Comments on this project’s tracks, collections and sets"
      />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Which comments" className="flex items-center gap-4">
          {SHOWS.map(({ value, label }) => (
            <AppLink
              key={value}
              href={hrefOf(value)}
              aria-current={value === show ? "page" : undefined}
              className={cn(
                LINK,
                value === show
                  ? "text-ink underline decoration-art decoration-2 underline-offset-8"
                  : "text-ink-soft"
              )}
            >
              {label}
              {value === show && !isActionError(feedback) && (
                <span className="ml-1.5 text-micro text-ink-soft tabular-nums">
                  {feedback.total}
                </span>
              )}
            </AppLink>
          ))}
        </nav>
        <MarkAllReadButton />
      </div>
      {isActionError(feedback) ? (
        <p
          role="alert"
          className="border-t border-rule py-4 text-small text-ink-soft"
        >
          {feedback.error}
        </p>
      ) : feedback.threads.length === 0 ? (
        <p className="border-t border-rule py-4 text-body text-ink-soft">
          {feedback.total > 0 ? (
            <AppLink href={hrefOf(show)} className={cn(LINK, "text-ink")}>
              Back to the first page
            </AppLink>
          ) : (
            NOTHING[show]
          )}
        </p>
      ) : (
        <FeedbackThreads
          projectId={projectId}
          threads={feedback.threads}
          canResolve={project.role !== "viewer"}
        />
      )}
      {pages > 1 && page <= pages && (
        <nav
          aria-label="Pages of comments"
          className="mt-5 flex items-center gap-4 border-t border-rule pt-4 text-small text-ink-soft"
        >
          {page > 1 && (
            <AppLink href={hrefOf(show, page - 1)} className={LINK}>
              Previous
            </AppLink>
          )}
          <span className="tabular-nums">
            Page {page} of {pages}
          </span>
          {page < pages && (
            <AppLink href={hrefOf(show, page + 1)} className={LINK}>
              Next
            </AppLink>
          )}
        </nav>
      )}
    </ScrollRoot>
  );
}
