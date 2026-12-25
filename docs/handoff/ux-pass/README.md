# UX pass: handoff

Written 2026-12-25, when the owner stopped the work mid-wave to continue it in a cloud session. Everything needed is in
this folder and on the branches named below. Delete the folder in the last commit of the work.

- [gates.md](gates.md): the test suites and gates cost hours. **The owner wants this sorted out. Start here.**
- [remaining.md](remaining.md): the 74 findings nobody has started (batches 9, 11, 14, 15).
- [status.md](status.md): what happened to each finding so far.
- [ideas.md](ideas.md): feature ideas for the final report.

## What the owner asked for

A user-experience pass over the client found 278 things: awkward, hidden, broken or confusing. The owner then said to fix
all of them, "start to finish", using the recommended decisions, and to finish with a report that also suggests features.
On 2026-12-25 they asked to stop everything, push what there was to `master`, and hand the rest over.

Decisions already made:

- Share links hide the team's existing comments unless the sharer turns them on.
- Version numbers never change. Deleting a version leaves a gap.
- Deleted tracks, collections and notes go to a trash.
- An Ableton file is a "set"; a bounce on a track is a "version".
- Notifications are an unread marker and a list of open feedback. No email or push.
- Feature ideas may use AI only where it is an obvious improvement or genuinely imaginative. No generated audio, images
  or video.

## Where it stands

|                    | Findings | State                                             |
| ------------------ | -------- | ------------------------------------------------- |
| On `master`        | 130      | Wave 1 (118) and first run / connecting dit (12). |
| Built, on branches | 73       | Wave 2, below. Not merged.                        |
| Not started        | 74       | Wave 3, in `remaining.md`.                        |
| Needs the owner    | 1        | `daw-13`, below.                                  |

`master` also has the release script's changelog check and a drafted `Unreleased` section.

Checks on what went to `master`: lint, typecheck, enums, knip, the client build and every suite except dsp passed before
the last merge, apart from one server test (`repo-history`) that timed out; see `gates.md`. The release package's tests
passed after it. Look at the CI run for the push before building on it. Wave 1 was tried in a browser; the first-run work
was not. The e2e specs were edited but never run.

### Wave 2 branches

All start from wave 1 and were stopped before their final checks.

| Branch       | What it does                               | State when stopped                                                                                                             |
| ------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `ux-fixes-f` | Members, invites, sharing                  | Has first-run merged in. All suites passed before that merge; nothing full has run since, nor since its last fix (`f1de85d7`). |
| `ux-fixes-e` | Project home, activity, six bits of polish | Has first-run merged in (`062bec7f`). Only the tests nearest the merge ran.                                                    |
| `ux-fixes-a` | Comments, unread, open feedback, mentions  | Finished. Static gates passed but for two unused exports, fixed in the last commit; a clean server run was still owed.         |
| `ux-fixes-c` | Player, queue, compare, Lab                | Finished. Client build and static gates passed; one server test was corrected in the last commit and not rerun.                |
| `ux-fixes-d` | Trash, restore, undo                       | Four commits, no report. Read it against `daw-22` and the decision above before trusting it as complete.                       |

Merge them one at a time: F, E, C, A, then D, whose trash changes what every query reads. For each, merge the integrated work
**into the branch**, resolve there, check, then fast-forward. Merging the other way gave a 13-file conflict in wave 1.
Expect about 21 conflicting files between A and E, 15 between A and C, and 11 between A and F.

- Keep **both** sides' behaviour. Read the other side's commits before choosing.
- **Migrations:** A, D, E and F each have their own. Keep those already integrated, delete the branch's own folder and run
  `bun run generate` in `apps/server` again, then check the SQL holds only that branch's change. A's
  `guest-comments-backfill` is hand-written data SQL and has to be carried over by hand.
- **Trash:** D does not filter each query. Every connection reads through database views that leave out deleted rows
  (`apps/server/src/db/live-views.ts`), the migrator rebuilds the views, and `withTrash` sees everything. That is a large
  design choice nobody has reviewed yet, so review it first. Then check that raw SQL and the reads added by the other
  branches go through the views: `getRecentWork`, `getLastSave`, `getNewVersions`, `getNewComments`, `getProjectFeed`,
  the home's Tracks list, A's feedback and unread counts, and share links.
- **Connection options:** `master` sets every connection to UTC and D sets the search path, in the same lines of
  `db/index.ts`, `db/migrator.ts` and `test/database.ts`. Both are needed.
- **Guests:** A supplies guest names; E's activity says "A guest" until then. `lib/comment-href.ts` (E) builds comment links.
- Afterwards run `bun install --frozen-lockfile` and `bun run typegen`, or typecheck reports stale types.

Sharing decides who can hear unreleased music, so it was being reviewed by hand. The password, unlock, download and invite
code read well. Still to confirm: whether a guest's response needs `assetPath` and the uploaded filename; whether the
per-link unlock limit lets a stranger lock others out; whether the title of a closed link reaches page metadata; and that
someone removed from a project loses the member bypass.

## Then

1. **Look at wave 2 in a browser**, both themes, desktop and phone. `/device` setup, project home new and busy, an empty
   collection, the localhost share warning, unlocking a share, the share dialog on a phone, role menus, in-app invites,
   removing a member with a track open, comment drafts, unread markers, the now-playing sheet on its side, trash and
   restore. Seed demo data; never use the owner's own instance to write anything.
2. **Wave 3:** 9 settings and account (25), 11 sets, repositories, samples and plugins (32), 14 phone and offline (15), then
   15 naming (2) last, because it touches everything. Include the "Also noticed" bullets.
3. **Docs pass**, then the full gates and the E2E workflow.
4. **Final report:** account for all 278, list what could not be verified (printing lyrics, a real iPhone), and suggest the
   best of `ideas.md`.

## For the owner

- **Back up the database before updating an instance.** This adds several migrations. The migrator's own backup is skipped,
  with a warning, where `pg_dump` is missing. The Docker image has it.
- **`daw-13`:** should a track be able to have several notes attached? It needs a schema change. Recommendation: yes.
- Dates saved while Postgres ran in another time zone stay wrong. Only new ones are right.

### The first dit release

Nothing has been published, so every dit download link is a 404. The code fault that failed the November run
(`20a3113b`) is fixed on `master`. Windows has been built and tested with a throwaway key. Linux packages and the current
code on a Mac have not been built. In order:

1. Read the drafted `Unreleased` section in `CHANGELOG.md`, and add the UX changes.
2. Run the "Projammr Desktop package" workflow on `master` with `release` ticked. It publishes nothing.
3. Search its log for "does not match the public key". Tauri only warns, but installed apps could then never update.
4. Run the "E2E" workflow on `master` with `version` blank. Publishing waits on that suite.
5. Run `bun run release 1.0.1`, then the push command it prints. Do not reuse `1.0.0`: its images are already public.

GitHub retires the `ubuntu-22.04` runner used for the Linux build on 17 April 2027.

## Rules for whoever continues

- `AGENTS.md`, each app's `CLAUDE.md`, `docs/agents/`, and `DESIGN.md` for anything visible.
- Conventional Commits, imperative, lower case. **No attribution trailers**: the owner's local hook rejects them, and a
  cloud session does not have that hook.
- Check that a finding still happens before fixing it. Bugs get a test that fails first.
- Schema changes: `bun run generate`, never a hand-edited migration, in a commit of their own.
- Client tests need `bun test --parallel --timeout=30000 <path>`. Without `--parallel` they fail falsely.
- Run the client's production build before calling anything done. Typecheck misses things it refuses.
- Browser checks use Playwright. Do not use or install `agent-browser`.
- This repository is public. Keep anything seen on the owner's instance out of it.
