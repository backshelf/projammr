# Sort out the test suites and gates

The owner asked for this by name: hours of the UX pass went on waiting for gates. Do this **before** more parallel work,
or the next wave will lose the same hours. For comparison, CI runs everything, dsp and Rust included, in about nine
minutes.

## What was measured on 2026-12-25 (Windows, native Postgres)

| Problem                                                            | Evidence                                                                                                                                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One gate run at a time for the whole machine                       | `run-gates.ts` has one slot across all worktrees. With five fixers, runs waited 310 s and 460 s with two or three ahead. When work stopped, five runs were queued. |
| The `test` gate failed after one second on every run in a worktree | `@workspace/dsp#build` could not build there, and Turbo then stopped the client, ui, web and desktop suites. Each fixer ran them again by hand, outside the gate.  |
| One failure costs a whole second run                               | `apps/server`'s `test` is `test:parallel && test:serial`, so any failure in the first half means the second never runs.                                            |
| Old test databases cause false failures                            | See below. This is the likely source of most "flaky" server tests.                                                                                                 |
| `--quick` is not quick on a long branch                            | It selects from the branch's whole difference to `master`, so on a big branch it runs nearly everything.                                                           |
| Nothing checks the production build locally                        | `RegExp.escape` passed typecheck and broke `next build`. The build is only run with `--with-build`.                                                                |

A server run takes 1 to 4.5 minutes and lint 0.5 to 2 minutes, so the time went on waiting and repeating, not on the
tests themselves.

### Old databases

Each worktree reused one database for every run, and the suites leave rows behind.

- `repo-history.test.ts` ("links a commit whose saves list more objects than one statement can bind") kept hitting its
  30 s limit, on unchanged code too. Sampling Postgres showed one `repo_objects` insert running for 13 s and a project
  delete's self-join of `repo_objects` for 9 s. On a newly created database the test passed first time.
- Three storage tests failed because a 10 GB storage cap was still set. Most likely an interrupted run never put that
  setting back.
- Project deletes in unrelated tests were blocked for 30 s in the same way.

The slow self-join may also be slow for a real project with a large history, so look at its query plan as well as the
tests. That has not been checked.

## What to do, best first

1. **Give every server run a new database.** Migrate one template, then `CREATE DATABASE ... TEMPLATE ...` for each run
   and drop it afterwards. Check that it removes the `repo-history` timeout before raising any limit.
2. **Stop dsp from cancelling the other suites.** Use Turbo's `--continue`, and build or cache `pkg/dsp.wasm` when a
   worktree is set up. Report dsp as its own line.
3. **Always run both halves of the server suite** and report them together.
4. **Let CI do the full runs.** `ci.yml` runs on pull requests to `master` and pushes to it, so an integration branch gets
   nothing today. Add a manual trigger or a branch pattern, and run only the tests a change reaches locally.
5. **Split the CI job that decides the total.** `test-build` takes over 8 of the 9 minutes; the other jobs finish in 3.
   The client suite, server suite and builds could be separate jobs.
6. **Allow more than one slot** once runs no longer share a database. Static checks do not need the queue at all.
7. **Then list what is still flaky** and fix or quarantine it by name. Candidates: the stalled-fifo test in
   `media.test.ts`, `jobs.test.ts` ("starts a retried attempt's progress over") and `account-deletion.test.ts`, each of
   which failed under load and passed alone.

`run-gates.ts` and the worktree scripts live in the owner's untracked `.claude/` folder, so a cloud session does not have
them. Either change what is tracked (`package.json`, `apps/server/scripts/run-tests.ts`, `ci.yml`) or ask the owner
whether those scripts should be tracked.
