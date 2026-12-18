//! The restore screen: what the hub says of the commit a `projammr://dit/checkout/<id>` link names, and running the
//! restore the person asks for with "Restore and open".
//!
//! `dit_core::remote::restore` has no way to stop part way (its progress callback only listens), so a restore that
//! has begun cannot be cancelled: closing the screen then means the new branch is still written and Live is not
//! asked to open it.

use dit_core::remote::{Progress, Remote};
use serde::Deserialize;

use super::*;
use crate::restore as rules;
use crate::snapshot::RestoreState;

/// What a link names that the account cannot read, or that is not there.
const NOT_YOURS: &str = "That link isn't one of yours.";
/// What a commit without a `ditSetId` says.
const NO_SET: &str = "That commit has no dit set to restore.";

/// A restore that is running: the commit, and whether the screen was closed meanwhile.
pub(super) struct Restoring {
    closed: Arc<AtomicBool>,
}

/// The hub's commit (`GET /dit/v1/commits/:id`), as far as the screen reads it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitView {
    hash: String,
    message: String,
    dit_set_id: Option<String>,
    repo_id: i64,
    #[serde(default)]
    repo_name: String,
    #[serde(default)]
    daw: Option<String>,
    #[serde(default)]
    project_id: i64,
    session_name: String,
}

/// Resolves the DAW module for a clone-on-restore operation using the hub's DAW identifier when provided,
/// refusing unknown DAW ids rather than silently cloning as another DAW.
fn resolve_clone_daw(
    registry: &Registry,
    daw_id: Option<&str>,
) -> Result<&'static dyn dit_core::Daw, String> {
    if let Some(id) = daw_id.map(str::trim).filter(|id| !id.is_empty()) {
        return registry
            .by_id(id)
            .ok_or_else(|| format!("dit doesn't support {id} projects yet."));
    }
    match registry.all() {
        [only] => Ok(*only),
        [] => Err("No DAW module is available.".to_string()),
        _ => Err("This commit didn't say which DAW it belongs to.".to_string()),
    }
}

/// Folds the result of looking up a commit on the hub (and checking local tracked repos) into [`PendingRestore`].
/// When the commit's repo isn't tracked locally, marks `needs_clone = true` instead of failing so the screen can
/// prompt for a destination folder and run `dit_core::remote::restore_into`.
fn apply_commit_lookup(
    pending: &mut PendingRestore,
    found: Result<(CommitView, Option<rules::Home>), String>,
) {
    match found {
        Ok((view, home)) => {
            pending.message = Some(view.message);
            pending.set = Some(view.session_name.clone());
            pending.branch = Some(rules::default_branch(&view.hash));
            let repo_name = if view.repo_name.trim().is_empty() {
                view.session_name
            } else {
                view.repo_name
            };
            pending.clone_folder_name = Some(rules::clone_folder_name(&repo_name));
            pending.repo_name = Some(repo_name);
            pending.daw = view
                .daw
                .map(|daw| daw.trim().to_string())
                .filter(|daw| !daw.is_empty());
            pending.project_id = (view.project_id > 0).then_some(view.project_id);
            if home.is_none() {
                if view.dit_set_id.is_none() {
                    pending.problem = Some(NO_SET.to_string());
                } else {
                    pending.needs_clone = true;
                }
            } else {
                pending.needs_clone = false;
            }
        }
        Err(problem) => pending.problem = Some(problem),
    }
}

/// Where the restore screen is for a step the core reported: the objects fetched so far, or the file being written.
fn progress_state(progress: Progress, file: &str) -> RestoreState {
    match progress {
        Progress::Fetching { objects } => RestoreState::Fetching { objects },
        Progress::Writing => RestoreState::Writing {
            file: file.to_string(),
        },
    }
}

/// The restore screen for a restore the core refused or could not finish: its own line. A name that was taken (a
/// branch, or the file of one) says so without the name to try, which comes as data for the field to take.
fn failed_state(error: &dit_core::remote::RestoreError) -> RestoreState {
    use dit_core::remote::RestoreError;
    match error {
        RestoreError::BranchFileExists { path, suggestion } => RestoreState::Failed {
            message: format!(
                "{} already exists.",
                path.file_name().map_or_else(
                    || path.display().to_string(),
                    |name| name.to_string_lossy().into_owned()
                )
            ),
            suggestion: Some(suggestion.clone()),
            existing: Some(path.display().to_string()),
            existing_open_in_daw: false,
        },
        RestoreError::BranchExists { name, suggestion } => RestoreState::Failed {
            message: format!("A branch named {name} already exists."),
            suggestion: Some(suggestion.clone()),
            existing: None,
            existing_open_in_daw: false,
        },
        other => RestoreState::Failed {
            message: other.to_string(),
            suggestion: None,
            existing: None,
            existing_open_in_daw: false,
        },
    }
}

/// What the hub's answer for a commit says to the person.
fn view_problem(error: &RemoteError) -> String {
    match error {
        RemoteError::Refused {
            status: 403 | 404, ..
        } => NOT_YOURS.to_string(),
        other => other.to_string(),
    }
}

impl Core {
    /// A restore link arrived: the restore screen shows, and what the hub says of the commit is read on a thread. A
    /// link for the commit already shown changes nothing, and none is taken while a restore runs.
    pub(super) fn begin_restore(self: &Arc<Self>, commit_id: i64) {
        if self
            .snapshot()
            .pending_restore
            .is_some_and(|pending| pending.commit_id == commit_id)
        {
            return;
        }
        if lock(&self.restoring).is_some() {
            self.with_reducer(|reducer| {
                reducer.notice("A restore is still running. Wait for it to finish.".to_string());
            });
            return;
        }
        *lock(&self.restore_home) = None;
        self.with_reducer(|reducer| {
            reducer.set_pending_restore(Some(PendingRestore::link(commit_id)));
        });
        let core = self.clone();
        thread::spawn(move || core.read_commit(commit_id));
    }

    /// Asks the hub for the commit and says what came of it on the screen. Stores `restore_home` only while
    /// `commit_id` is still the active `pending_restore` so an older lookup finishing late cannot clobber a newer link.
    fn read_commit(&self, commit_id: i64) {
        let found = self.commit_view(commit_id);
        let home = found.as_ref().ok().and_then(|(_, home)| home.clone());
        self.with_reducer(|reducer| {
            reducer.fill_pending_restore(commit_id, |pending| {
                *lock(&self.restore_home) = home.clone().map(|home| (commit_id, home));
                apply_commit_lookup(pending, found);
            });
        });
    }

    /// The hub's commit and where its set is on this computer, or the line saying why not.
    fn commit_view(&self, commit_id: i64) -> Result<(CommitView, Option<rules::Home>), String> {
        let remote = self.remote.open().map_err(|error| error.to_string())?;
        let view: CommitView = remote
            .get(&format!(
                "{}/commits/{commit_id}",
                dit_core::remote::HUB_PREFIX
            ))
            .map_err(|error| view_problem(&error))?;
        let repos = RepoList::load(&self.paths.repos)
            .map(|list| list.repos)
            .unwrap_or_default();
        let home = view.dit_set_id.as_deref().and_then(|set_id| {
            rules::locate(
                &repos,
                &self.registry,
                remote.client().instance(),
                view.repo_id,
                set_id,
            )
        });
        Ok((view, home))
    }

    /// The panel's `restore`: writes the commit as the new branch `name` on a thread and opens the file in the DAW.
    /// When the commit's repo isn't tracked locally (`pending.needs_clone`), clones the hub repo into `destination` via
    /// `dit_core::remote::restore_into`, registers it in `repos.toml` and the daemon, and opens the restore branch.
    pub fn restore(
        self: &Arc<Self>,
        commit_id: i64,
        name: &str,
        destination: Option<&str>,
    ) -> Result<(), String> {
        rules::check_branch_name(name)?;
        let pending = self
            .snapshot()
            .pending_restore
            .filter(|pending| pending.commit_id == commit_id)
            .ok_or("That restore isn't waiting any more.")?;
        if let Some(problem) = pending.problem {
            return Err(problem);
        }
        let clone_target = if pending.needs_clone {
            let parent = destination
                .map(str::trim)
                .filter(|path| !path.is_empty())
                .ok_or("Choose a folder to clone into first.")?;
            let repo_name = pending
                .repo_name
                .as_deref()
                .or(pending.set.as_deref())
                .unwrap_or("Project");
            Some(rules::clone_destination(Path::new(parent), repo_name)?)
        } else {
            None
        };
        let daw = if clone_target.is_some() {
            Some(resolve_clone_daw(&self.registry, pending.daw.as_deref())?)
        } else {
            None
        };
        let remote = self.remote.open().map_err(|error| error.to_string())?;
        let closed = Arc::new(AtomicBool::new(false));
        {
            let mut running = lock(&self.restoring);
            if running.is_some() {
                return Err("A restore is already running.".to_string());
            }
            *running = Some(Restoring {
                closed: closed.clone(),
            });
        }
        let home = lock(&self.restore_home)
            .clone()
            .filter(|(id, _)| *id == commit_id)
            .map(|(_, home)| home);
        let set_name = pending.set;
        self.with_reducer(|reducer| reducer.set_restore(RestoreState::Fetching { objects: 0 }));
        let (core, name) = (self.clone(), name.to_string());
        thread::spawn(move || match (clone_target, daw) {
            (Some(target), Some(daw)) => {
                core.run_clone_restore(
                    &remote,
                    commit_id,
                    &name,
                    &target,
                    daw,
                    set_name.as_deref(),
                    &closed,
                );
            }
            _ => core.run_restore(
                &remote,
                commit_id,
                &name,
                home,
                set_name.as_deref(),
                &closed,
            ),
        });
        Ok(())
    }

    /// The restore itself, on its own thread: the screen follows its progress and its end.
    fn run_restore(
        &self,
        remote: &Remote,
        commit_id: i64,
        name: &str,
        home: Option<rules::Home>,
        set_name: Option<&str>,
        closed: &AtomicBool,
    ) {
        let repos = RepoList::load(&self.paths.repos)
            .map(|list| list.repos)
            .unwrap_or_default();
        let file = rules::writing_file(home.as_ref(), set_name, name, None);
        let outcome = dit_core::remote::restore(
            &repos,
            &self.registry,
            remote,
            commit_id,
            Some(name),
            &mut |progress| {
                if closed.load(Ordering::SeqCst) {
                    return;
                }
                let state = progress_state(progress, &file);
                self.with_reducer(|reducer| reducer.set_restore(state));
            },
        );
        *lock(&self.restoring) = None;
        let closed = closed.load(Ordering::SeqCst);
        match outcome {
            Ok(restored) => self.restored(&restored, closed),
            Err(error) if closed => {
                self.with_reducer(|reducer| reducer.notice(format!("The restore failed: {error}")));
            }
            Err(error) => self.with_reducer(|reducer| reducer.set_restore(failed_state(&error))),
        }
    }

    /// Clone-on-restore on its own thread: clones the hub repo into `target`, checks out the restore branch,
    /// registers/tracks the cloned repo in `repos.toml` and the daemon, and opens the branch in Live.
    #[allow(clippy::too_many_arguments)]
    fn run_clone_restore(
        self: &Arc<Self>,
        remote: &Remote,
        commit_id: i64,
        name: &str,
        target: &Path,
        daw: &'static dyn dit_core::Daw,
        set_name: Option<&str>,
        closed: &AtomicBool,
    ) {
        let file = rules::writing_file(None, set_name, name, Some(daw));
        let outcome = dit_core::remote::restore_into(
            target,
            daw,
            remote,
            commit_id,
            Some(name),
            &mut |progress| {
                if closed.load(Ordering::SeqCst) {
                    return;
                }
                let state = progress_state(progress, &file);
                self.with_reducer(|reducer| reducer.set_restore(state));
            },
        );
        *lock(&self.restoring) = None;
        let closed = closed.load(Ordering::SeqCst);
        match outcome {
            Ok(restored) => {
                let canonical = restored
                    .repo
                    .canonicalize()
                    .unwrap_or_else(|_| restored.repo.clone());
                let _ = RepoList::update(&self.paths.repos, |list| list.add(&canonical));
                let tracked = canonical.clone();
                let _ = self.tell(move |running| running.send(Input::AddRepo(tracked)));
                self.learn_repo_projects();
                self.restored(&restored, closed);
            }
            Err(error) if closed => {
                self.with_reducer(|reducer| reducer.notice(format!("The restore failed: {error}")));
            }
            Err(error) => self.with_reducer(|reducer| reducer.set_restore(failed_state(&error))),
        }
    }

    /// The branch is written: it is pushed, and the screen says the file is open in the DAW, or why it is not.
    fn restored(&self, restored: &dit_core::remote::Restored, closed: bool) {
        let name = restored
            .file
            .file_name()
            .map_or_else(String::new, |name| name.to_string_lossy().into_owned());
        // The restore recorded the new file's first save itself: the hub is to have it.
        let root = restored.repo.clone();
        let _ = self.tell(move |running| running.push(&root, Phase::Saves));
        self.refresh();
        if closed {
            self.with_reducer(|reducer| {
                reducer.notice(format!("Restored {name}. It wasn't opened."));
            });
            return;
        }
        let note = crate::daw_app::open(&self.registry, &restored.file).err();
        self.with_reducer(|reducer| {
            reducer.set_restore(RestoreState::Opened { file: name, note });
        });
    }

    /// The panel's `cancel_restore`. Before "Restore and open" it lets the link go; once the restore runs it cannot be
    /// stopped, so it only closes the screen and keeps the DAW from being asked to open the file.
    pub fn cancel_restore(&self) {
        if let Some(running) = &*lock(&self.restoring) {
            running.closed.store(true, Ordering::SeqCst);
        }
        *lock(&self.restore_home) = None;
        self.with_reducer(|reducer| reducer.set_pending_restore(None));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_cores_progress_is_fetching_then_writing_the_file() {
        assert_eq!(
            progress_state(Progress::Fetching { objects: 0 }, "science @fix.als"),
            RestoreState::Fetching { objects: 0 }
        );
        assert_eq!(
            progress_state(Progress::Fetching { objects: 12 }, "science @fix.als"),
            RestoreState::Fetching { objects: 12 }
        );
        assert_eq!(
            progress_state(Progress::Writing, "science @fix.als"),
            RestoreState::Writing {
                file: "science @fix.als".to_string()
            }
        );
    }

    #[test]
    fn a_restore_that_fails_says_it_in_the_cores_words() {
        use dit_core::remote::RestoreError;
        assert_eq!(
            failed_state(&RestoreError::NotTracked),
            RestoreState::Failed {
                message: "Not tracked by dit on this computer.".to_string(),
                suggestion: None,
                existing: None,
                existing_open_in_daw: false,
            }
        );
        assert_eq!(
            failed_state(&RestoreError::BranchExists {
                name: "fix".to_string(),
                suggestion: "fix-2".to_string(),
            }),
            RestoreState::Failed {
                message: "A branch named fix already exists.".to_string(),
                suggestion: Some("fix-2".to_string()),
                existing: None,
                existing_open_in_daw: false,
            }
        );
    }

    #[test]
    fn a_file_in_the_way_is_data_for_the_screen_not_a_sentence() {
        use dit_core::remote::RestoreError;
        assert_eq!(
            failed_state(&RestoreError::BranchFileExists {
                path: PathBuf::from("/Music/science Project/science @restore-a1b2c3d.als"),
                suggestion: "restore-a1b2c3d-2".to_string(),
            }),
            RestoreState::Failed {
                message: "science @restore-a1b2c3d.als already exists.".to_string(),
                suggestion: Some("restore-a1b2c3d-2".to_string()),
                existing: Some("/Music/science Project/science @restore-a1b2c3d.als".to_string()),
                existing_open_in_daw: false,
            }
        );
    }

    #[test]
    fn a_commit_the_account_cannot_read_is_not_one_of_its_own() {
        let refused = |status| RemoteError::Refused {
            host: "https://hub.test".to_string(),
            status,
            code: None,
            details: None,
            message: "Commit not found".to_string(),
        };
        assert_eq!(view_problem(&refused(404)), "That link isn't one of yours.");
        assert_eq!(view_problem(&refused(403)), "That link isn't one of yours.");
        assert_eq!(view_problem(&refused(500)), "Commit not found");
        assert_eq!(
            view_problem(&RemoteError::Unreachable {
                host: "https://hub.test".to_string(),
                reason: "refused".to_string(),
            }),
            "Can't reach https://hub.test: refused"
        );
    }

    #[test]
    fn the_hubs_commit_is_read_by_the_fields_the_screen_shows() {
        let body = r#"{"id":41,"hash":"a1b2c3d4e5","parentHash":null,"saveHash":"ff","message":"added strings",
            "kind":"user","committedAt":"2026-01-02T03:04:05.000Z","branch":"main","ditSetId":"abc123",
            "repoId":3,"repoName":"science Project","projectId":7,"sessionId":812,"sessionName":"science123"}"#;
        let view: CommitView = serde_json::from_str(body).unwrap();
        assert_eq!(view.message, "added strings");
        assert_eq!(view.session_name, "science123");
        assert_eq!(view.repo_name, "science Project");
        assert_eq!(view.project_id, 7);
        assert_eq!(view.dit_set_id.as_deref(), Some("abc123"));
        assert_eq!(rules::default_branch(&view.hash), "restore-a1b2c3d");
        let none: CommitView = serde_json::from_str(
            r#"{"hash":"a","message":"m","ditSetId":null,"repoId":1,"sessionName":"s"}"#,
        )
        .unwrap();
        assert_eq!(none.dit_set_id, None);
        assert_eq!(none.repo_name, "");
        assert_eq!(none.project_id, 0);
    }

    #[test]
    fn lookup_marks_untracked_commit_as_needs_clone_with_repo_name_and_project_id() {
        let view = CommitView {
            hash: "a1b2c3d4e5f6".to_string(),
            message: "added strings".to_string(),
            dit_set_id: Some("set123".to_string()),
            repo_id: 3,
            repo_name: "Science Project".to_string(),
            daw: Some("ableton".to_string()),
            project_id: 9,
            session_name: "science123".to_string(),
        };
        let mut pending = PendingRestore::link(41);
        apply_commit_lookup(&mut pending, Ok((view, None)));
        assert!(pending.needs_clone);
        assert_eq!(pending.problem, None);
        assert_eq!(pending.repo_name.as_deref(), Some("Science Project"));
        assert_eq!(
            pending.clone_folder_name.as_deref(),
            Some("Science Project")
        );
        assert_eq!(pending.daw.as_deref(), Some("ableton"));
        assert_eq!(pending.project_id, Some(9));
        assert_eq!(pending.branch.as_deref(), Some("restore-a1b2c3d"));

        // When tracked locally, needs_clone is false.
        let tracked_view = CommitView {
            hash: "a1b2c3d4e5f6".to_string(),
            message: "added strings".to_string(),
            dit_set_id: Some("set123".to_string()),
            repo_id: 3,
            repo_name: "Science Project".to_string(),
            daw: None,
            project_id: 9,
            session_name: "science123".to_string(),
        };
        let mut tracked = PendingRestore::link(41);
        apply_commit_lookup(
            &mut tracked,
            Ok((
                tracked_view,
                Some(rules::Home {
                    repo: PathBuf::from("/Music/Science Project"),
                    main_rel: "science123.als".to_string(),
                }),
            )),
        );
        assert!(!tracked.needs_clone);
        assert_eq!(tracked.problem, None);

        // Missing ditSetId cannot be cloned or restored.
        let no_set_view = CommitView {
            hash: "a1b2c3d4e5f6".to_string(),
            message: "added strings".to_string(),
            dit_set_id: None,
            repo_id: 3,
            repo_name: String::new(),
            daw: None,
            project_id: 0,
            session_name: "science123".to_string(),
        };
        let mut no_set = PendingRestore::link(41);
        apply_commit_lookup(&mut no_set, Ok((no_set_view, None)));
        assert!(!no_set.needs_clone);
        assert_eq!(no_set.problem.as_deref(), Some(NO_SET));
    }

    #[test]
    fn stale_commit_lookup_does_not_overwrite_newer_restore_home() {
        let settings = settings_of(&UserConfig::default(), Path::new("/"), &Host::default());
        let mut reducer = Reducer::new(
            Snapshot::empty(settings),
            Arc::new(RepoReadout::new(dit_daws::registry())),
        );
        let restore_home: Mutex<Option<(i64, rules::Home)>> = Mutex::new(None);

        let home_two = rules::Home {
            repo: PathBuf::from("/Music/Two Project"),
            main_rel: "two.als".to_string(),
        };
        let home_one = rules::Home {
            repo: PathBuf::from("/Music/One Project"),
            main_rel: "one.als".to_string(),
        };

        // Deep link 2 superseded deep link 1; link 2 completes first.
        reducer.set_pending_restore(Some(PendingRestore::link(2)));
        reducer.fill_pending_restore(2, |_pending| {
            *lock(&restore_home) = Some((2, home_two.clone()));
        });
        assert_eq!(*lock(&restore_home), Some((2, home_two.clone())));

        // Stale lookup for link 1 arrives later and must be ignored.
        reducer.fill_pending_restore(1, |_pending| {
            *lock(&restore_home) = Some((1, home_one.clone()));
        });
        assert_eq!(*lock(&restore_home), Some((2, home_two)));
    }

    #[test]
    fn resolve_clone_daw_dispatches_by_id_and_refuses_unknown_daws() {
        let registry = dit_daws::registry();
        assert_eq!(
            resolve_clone_daw(&registry, Some("ableton")).unwrap().id(),
            "ableton"
        );
        assert_eq!(resolve_clone_daw(&registry, None).unwrap().id(), "ableton");
        let err = resolve_clone_daw(&registry, Some("logic-pro"))
            .err()
            .expect("unknown DAW must be refused");
        assert!(err.contains("logic-pro"), "{err}");
    }
}
