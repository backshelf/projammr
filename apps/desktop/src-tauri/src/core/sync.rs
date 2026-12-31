//! The other computer's commits: what the hub holds of the open set's branch that this computer lacks, and bringing
//! it here. A branch only the hub has moved is pulled; one both computers have committed to has this computer's
//! commits replayed on top of the hub's, which is the one shape the hub takes a push of. The hub's side of that
//! replay is held in a temporary `from-<machine>` branch with no file, so the merge screen can finish it like any
//! rebase.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::thread;
use std::time::{Duration, Instant};

use dit_cli::RemoteSource;
use dit_core::remote::{
    HttpRemote, HubSetCommit, Instance, PullOptions, PullOutcome, PullReport, RemoteBackend,
    SiblingReason, SyncProgress, fetch_from, list_set_commits, pull_from,
};
use dit_core::{ObjectId, RebaseResult, Registry, Repo, RepoError};

use super::Core;
use super::backfill::author;
use super::branches::{live_has_set_open, resolve_set_branch};
use super::merge::merge_error;
use crate::snapshot::{AuthState, SyncStep};

/// How long a check of one branch stands before opening the set or showing the panel asks again.
const CHECK_STANDS: Duration = Duration::from_secs(60);

/// The same, after something that changed the answer: a commit, a push or a refused push.
const CHANGED_STANDS: Duration = Duration::from_secs(5);

/// The start of the temporary branch that holds the hub's side while this computer's commits are replayed on it.
const HUB_COPY: &str = "from-";

/// Why the hub is asked again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    /// The set became the open one, or the panel was shown.
    Looked,
    /// A commit, a push or a refused push.
    Changed,
}

/// Whether a branch last checked `since` ago (never, when `None`) is worth asking the hub about again.
pub fn check_due(since: Option<Duration>, trigger: Trigger) -> bool {
    let stands = match trigger {
        Trigger::Looked => CHECK_STANDS,
        Trigger::Changed => CHANGED_STANDS,
    };
    since.is_none_or(|since| since >= stands)
}

/// What the hub holds of a branch that this computer lacks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Newer {
    pub count: usize,
    /// The machine that made the newest of them, when the hub says and it is not this one.
    pub machine: Option<String>,
    /// This computer has commits the hub lacks as well.
    pub diverged: bool,
}

/// Every commit reachable from `head`, across both parents.
fn ancestors(repo: &Repo, head: Option<ObjectId>) -> HashSet<ObjectId> {
    let mut seen = HashSet::new();
    let mut waiting: Vec<ObjectId> = head.into_iter().collect();
    while let Some(id) = waiting.pop() {
        if seen.insert(id)
            && let Ok(commit) = repo.read_commit(&id)
        {
            waiting.extend(commit.parent.into_iter().chain(commit.merge_parent));
        }
    }
    seen
}

/// Counts the commits of the hub's `rows`, walking back from `hub_head`, that are not among `here` (the local head
/// and its ancestors). `None` when this computer has them all. A list too short to reach back counts what it holds.
pub fn newer(
    rows: &[HubSetCommit],
    hub_head: ObjectId,
    local_head: Option<ObjectId>,
    here: &HashSet<ObjectId>,
    this_machine: &str,
) -> Option<Newer> {
    let row_of = |id: &ObjectId| {
        let hash = id.to_string();
        rows.iter().find(|row| row.hash == hash)
    };
    let mut seen = HashSet::new();
    let mut waiting = vec![hub_head];
    let mut count = 0;
    let mut reached_local_head = false;
    while let Some(id) = waiting.pop() {
        if !seen.insert(id) {
            continue;
        }
        reached_local_head |= Some(id) == local_head;
        if here.contains(&id) {
            continue;
        }
        count += 1;
        if let Some(row) = row_of(&id) {
            waiting.extend(
                [&row.parent_hash, &row.merge_parent_hash]
                    .into_iter()
                    .flatten()
                    .filter_map(|hash| hash.parse::<ObjectId>().ok()),
            );
        }
    }
    (count > 0).then(|| Newer {
        count,
        machine: row_of(&hub_head)
            .and_then(|row| row.machine_name.clone())
            .filter(|machine| !machine.is_empty() && machine != this_machine),
        diverged: local_head.is_some() && !reached_local_head,
    })
}

/// Asks the hub what it holds of the branch of the set file at `set`. Reads only: the hub's branch tips and, when
/// they differ from what is here, its commit list. `Err` when it cannot be told (not signed in there, offline).
fn look(
    registry: &Registry,
    remote: &dit_core::remote::Remote,
    set: &Path,
    this_machine: &str,
) -> Result<Option<Newer>, String> {
    let repo = Repo::open(set, registry).map_err(message)?;
    let (set_id, branch) = resolve_set_branch(&repo, set)?;
    let Some(binding) = repo.remote_binding().map_err(message)? else {
        return Ok(None);
    };
    if Instance::parse(&binding.instance).map_err(message)? != *remote.client().instance() {
        return Ok(None);
    }
    let hub = HttpRemote::new(remote, binding.repo)
        .inspect()
        .map_err(message)?;
    let Some(hub_head) = hub
        .sets
        .iter()
        .find(|held| held.set_id == set_id)
        .and_then(|held| held.branches.iter().find(|held| held.name == branch))
        .and_then(|held| held.head_commit)
    else {
        return Ok(None);
    };
    let local_head = repo.read_ref(&set_id, &branch).map_err(message)?;
    let here = ancestors(&repo, local_head);
    if here.contains(&hub_head) {
        return Ok(None);
    }
    let rows = list_set_commits(
        remote,
        binding.repo,
        &set_id,
        Some(&branch),
        None,
        Some(500),
    )
    .map_err(message)?;
    Ok(newer(&rows, hub_head, local_head, &here, this_machine))
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn file_name(path: &Path) -> String {
    path.file_name().map_or_else(
        || path.display().to_string(),
        |name| name.to_string_lossy().into_owned(),
    )
}

/// What a pull of one branch did, in the panel's words. `set` is the branch's file.
pub fn pull_sentence(report: &PullReport, set: &Path) -> String {
    let file = file_name(set);
    match report.outcomes.first() {
        Some(PullOutcome::FastForwarded { .. }) => format!("{file} now has the latest version."),
        Some(PullOutcome::Created { .. }) => format!("Added {file} from the hub."),
        Some(PullOutcome::Ahead { .. }) => {
            format!("{file} already has everything on the hub.")
        }
        Some(PullOutcome::SiblingWritten {
            sibling, reason, ..
        }) => {
            let sibling = file_name(sibling);
            match reason {
                SiblingReason::LocalEdits => format!(
                    "{file} has uncommitted work, so it wasn't changed. The newer version is beside it as \
                     {sibling}. Commit your work to combine the two."
                ),
                SiblingReason::Diverged => format!(
                    "{file} has commits the hub doesn't, so it wasn't changed. The hub's version is beside it as \
                     {sibling}."
                ),
                SiblingReason::OpenInDaw => format!(
                    "{file} is open in Live, so it wasn't changed. The newer version is beside it as {sibling}. \
                     Close the set in Live to update it in place."
                ),
                SiblingReason::FileExists => format!(
                    "A file named {file} was already there, so it wasn't changed. The hub's version is beside it \
                     as {sibling}."
                ),
            }
        }
        Some(PullOutcome::UpToDate { .. }) | None => format!("{file} is already up to date."),
    }
}

/// The temporary branch's name for the hub's side, from the machine that committed it.
fn hub_copy_name(machine: Option<&str>) -> String {
    let slug: String = machine
        .unwrap_or_default()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .take(40)
        .collect();
    let slug = slug.trim_matches('-');
    if slug.is_empty() {
        format!("{HUB_COPY}other-computer")
    } else {
        format!("{HUB_COPY}{slug}")
    }
}

/// Whether `branch` is a hub copy [`get_latest`] made: a `from-` branch with neither a file nor a save.
pub(super) fn is_hub_copy(repo: &Repo, set_id: &str, branch: &str) -> bool {
    branch.starts_with(HUB_COPY)
        && repo.log(set_id, branch).is_ok_and(|log| log.is_empty())
        && repo
            .branch_file_path(set_id, branch)
            .is_ok_and(|file| file.is_some_and(|file| !file.exists()))
}

/// Records, after this computer's commits were replayed on the hub's `onto`, that the hub holds `onto` and
/// everything before it, so the next push sends the replayed commits alone.
///
/// `onto`'s save also goes into the branch's log ahead of the replayed ones, as a pull would have put it there.
/// `dit-core` takes a commit's saves to be those logged after its parent's: without that entry the first replayed
/// commit would claim the whole log, whose older saves a cloned repo holds no content for, and the push would fail.
/// `dit-core` offers no call for this, so the log is written as it keeps it: one save id a line.
pub(super) fn settle(
    repo: &Repo,
    set_id: &str,
    branch: &str,
    onto: ObjectId,
) -> Result<(), String> {
    let onto_save = repo.read_commit(&onto).map_err(message)?.save;
    let mut replayed = HashSet::new();
    let mut current = repo.read_ref(set_id, branch).map_err(message)?;
    while let Some(id) = current.filter(|id| *id != onto) {
        let commit = repo.read_commit(&id).map_err(message)?;
        replayed.insert(commit.save);
        current = commit.parent;
    }
    let mut log = repo.log(set_id, branch).map_err(message)?;
    if !log.contains(&onto_save) {
        let at = log
            .iter()
            .position(|save| replayed.contains(save))
            .unwrap_or(log.len());
        log.insert(at, onto_save);
        let text: String = log.iter().map(|save| format!("{save}\n")).collect();
        let path = repo.root().join(".dit/logs").join(set_id).join(branch);
        let scratch = path.with_extension("tmp");
        fs::write(&scratch, text)
            .and_then(|()| fs::rename(&scratch, &path))
            .map_err(message)?;
    }
    if let Some(mut pushed) = repo.pushed(set_id).map_err(message)?
        && let Some(state) = pushed.branches.get_mut(branch)
    {
        state.commit = Some(onto);
        state.lineage = Some(onto);
        state.samples = state.samples.map(|_| onto);
        if !state.saves.contains(&onto_save) {
            state.saves.push(onto_save);
        }
        repo.write_pushed(set_id, &pushed).map_err(message)?;
    }
    Ok(())
}

/// What getting the other computer's commits came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Got {
    pub repo: PathBuf,
    /// What to tell the producer; nothing when the merge screen takes over.
    pub notice: Option<String>,
    /// This computer's commits now follow the hub's and want pushing.
    pub push: bool,
}

/// Brings the hub's commits on the branch of the set file at `set` here. With nothing of this computer's in the way
/// it is a pull, which never writes over a file that is open or holds uncommitted work. With commits on both sides,
/// this computer's are replayed on the hub's; tracks both changed wait on the merge screen.
pub fn get_latest(
    registry: &Registry,
    remote: &dyn RemoteBackend,
    set: &Path,
    machine: Option<&str>,
    commit_author: &str,
    is_open: impl Fn(&Path) -> bool,
    progress: &mut dyn FnMut(SyncProgress),
) -> Result<Got, String> {
    let repo = Repo::open(set, registry).map_err(message)?;
    let (set_id, branch) = resolve_set_branch(&repo, set)?;
    repo.check_no_operation_in_progress()
        .map_err(|e| merge_error(e, "getting the latest"))?;
    fetch_from(&repo, remote, Some(&set_id), progress).map_err(message)?;
    let root = repo.root().to_path_buf();
    let local_head = repo.read_ref(&set_id, &branch).map_err(message)?;
    let hub_head = repo.read_remote_ref(&set_id, &branch).map_err(message)?;
    let diverged = match (local_head, hub_head) {
        (Some(local), Some(hub)) => {
            !ancestors(&repo, Some(local)).contains(&hub)
                && !ancestors(&repo, Some(hub)).contains(&local)
        }
        _ => false,
    };
    let Some(hub_head) = hub_head.filter(|_| diverged) else {
        let options = PullOptions {
            set: Some(set_id),
            branch: Some(branch),
            date_override: None,
        };
        let report = pull_from(&repo, remote, &options, is_open, progress).map_err(message)?;
        return Ok(Got {
            repo: root,
            notice: Some(pull_sentence(&report, set)),
            push: false,
        });
    };
    let file = file_name(set);
    if is_open(set) {
        return Err(format!(
            "Close {file} in Ableton Live before combining the two."
        ));
    }
    let name = repo
        .free_branch_name(&set_id, &hub_copy_name(machine))
        .map_err(message)?;
    let copy = repo
        .create_branch(&set_id, &name, Some(&hub_head))
        .map_err(message)?;
    let discard = || {
        let _ = repo.delete_branch(&set_id, &name, true, |_| false);
    };
    let result = match repo.rebase(&set_id, &branch, &name, commit_author, &is_open) {
        Ok(result) => result,
        // A merge among this computer's commits cannot be replayed. The hub's side stays as a file of its own.
        Err(RepoError::CannotRebaseMergeCommit(_)) => {
            return Err(format!(
                "This computer's commits include a merge, so the two can't be combined here. The other computer's \
                 version is beside {file} as {}.",
                file_name(&copy)
            ));
        }
        Err(error) => {
            discard();
            return Err(merge_error(error, "combining the two"));
        }
    };
    fs::remove_file(&copy).map_err(message)?;
    if matches!(result, RebaseResult::Conflicts { .. }) {
        return Ok(Got {
            repo: root,
            notice: None,
            push: false,
        });
    }
    settle(&repo, &set_id, &branch, hub_head)?;
    discard();
    Ok(Got {
        repo: root,
        notice: Some(format!(
            "{file} now has both computers' commits. Pushing them."
        )),
        push: true,
    })
}

impl Core {
    /// Asks the hub, on a thread of its own, whether it has commits of the open set's branch this computer lacks.
    /// Quiet when signed out or offline, and no more often than [`check_due`] allows.
    pub fn check_incoming(self: &std::sync::Arc<Self>, trigger: Trigger) {
        let snapshot = self.snapshot();
        if snapshot.auth.state != AuthState::SignedIn {
            return;
        }
        let Some(open) = snapshot.open.filter(|open| open.repo.is_some()) else {
            return;
        };
        let Some(branch) = open.branch else {
            return;
        };
        {
            let mut checked = super::lock(&self.checked);
            let key = (open.path.clone(), branch.clone());
            if !check_due(checked.get(&key).map(Instant::elapsed), trigger) {
                return;
            }
            checked.insert(key, Instant::now());
        }
        let core = self.clone();
        let machine = snapshot.settings.machine_name;
        thread::spawn(move || {
            let Ok(remote) = core.remote.open() else {
                return;
            };
            if let Ok(found) = look(&core.registry, &remote, Path::new(&open.path), &machine) {
                core.with_reducer(|reducer| reducer.set_incoming(open.path, branch, found));
            }
        });
    }

    /// The panel's `get_latest`: brings the hub's commits of the open set's branch here on a thread of its own, its
    /// progress and then what happened reaching the panel through the snapshot.
    pub fn get_latest(self: &std::sync::Arc<Self>) -> Result<(), String> {
        let snapshot = self.snapshot();
        let open = snapshot.open.ok_or("Open a tracked set first.")?;
        let machine = snapshot.incoming.and_then(|incoming| incoming.machine);
        if self.syncing.swap(true, Ordering::SeqCst) {
            return Ok(());
        }
        let step = |core: &Core, step| {
            core.with_reducer(|reducer| reducer.set_sync_step(step));
        };
        step(self, Some(SyncStep::Fetching));
        let core = self.clone();
        thread::spawn(move || {
            let set = PathBuf::from(&open.path);
            let is_open = |path: &Path| {
                let snapshot = core.snapshot();
                live_has_set_open(
                    snapshot.live,
                    snapshot.open.as_ref(),
                    &path.display().to_string(),
                )
            };
            let done = core.remote.open().map_err(message).and_then(|remote| {
                let repo = Repo::open(&set, &core.registry).map_err(message)?;
                let binding = repo
                    .remote_binding()
                    .map_err(message)?
                    .ok_or("This set hasn't been pushed yet.")?;
                if Instance::parse(&binding.instance).map_err(message)?
                    != *remote.client().instance()
                {
                    return Err("This set pushes to another instance.".to_string());
                }
                get_latest(
                    &core.registry,
                    &HttpRemote::new(&remote, binding.repo),
                    &set,
                    machine.as_deref(),
                    &author(),
                    is_open,
                    &mut |progress| {
                        step(
                            &core,
                            Some(match progress {
                                SyncProgress::Fetching { .. } => SyncStep::Fetching,
                                SyncProgress::Writing => SyncStep::Writing,
                            }),
                        );
                    },
                )
            });
            core.syncing.store(false, Ordering::SeqCst);
            core.with_reducer(|reducer| {
                reducer.set_sync_step(None);
                match &done {
                    Ok(got) => {
                        reducer.refresh_merge(&got.repo);
                        if let Some(notice) = &got.notice {
                            reducer.notice(notice.clone());
                        }
                    }
                    Err(error) => reducer.notice(error.clone()),
                }
            });
            core.refresh();
            super::lock(&core.checked).clear();
            core.check_incoming(Trigger::Changed);
            if let Ok(got) = done
                && got.push
            {
                let _ = core.tell(move |running| running.retry_push(&[got.repo]));
            }
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use dit_core::CommitKind;
    use dit_core::TrackPick;
    use dit_core::remote::{FolderRemote, PushOptions, clone_from, push_to};

    use super::*;
    use crate::core::merge::tests::als_xml;
    use crate::core::merge::{continue_merge_in_repo, pick_conflict_in_repo};
    use crate::readout::merge_conflict_snapshot;

    /// One computer's copy of the project.
    struct Computer {
        repo: Repo,
        set_id: String,
        file: PathBuf,
    }

    impl Computer {
        fn at(folder: &Path, registry: &Registry) -> Computer {
            let repo = Repo::open(folder, registry).unwrap();
            let set_id = repo.sets().unwrap().into_keys().next().unwrap();
            let file = repo.root().join("Song.als");
            Computer { repo, set_id, file }
        }

        fn commit(&self, registry: &Registry, drums: &str, bass: &str) {
            let bytes = registry.all()[0]
                .encode(&als_xml(drums, bass, "Bass"))
                .unwrap();
            fs::write(&self.file, bytes).unwrap();
            self.repo.record_save(&self.file).unwrap();
            self.repo
                .commit(&self.set_id, "main", "edit", "me", CommitKind::User)
                .unwrap();
        }

        fn head(&self) -> ObjectId {
            self.repo.read_ref(&self.set_id, "main").unwrap().unwrap()
        }

        fn push(&self, hub: &FolderRemote) -> bool {
            push_to(&self.repo, hub, &PushOptions::default()).is_ok()
        }

        fn get_latest(
            &self,
            registry: &Registry,
            hub: &FolderRemote,
            open: bool,
        ) -> Result<Got, String> {
            get_latest(
                registry,
                hub,
                &self.file,
                Some("Spen's Book"),
                "me",
                |_| open,
                &mut |_| {},
            )
        }
    }

    /// Two computers on one hub, both with a commit the other lacks, the second one cloned from the hub with history
    /// it holds no content for.
    fn diverged(
        a_edit: (&str, &str),
        b_edit: (&str, &str),
    ) -> (
        tempfile::TempDir,
        Registry,
        Computer,
        Computer,
        FolderRemote,
    ) {
        let dir = tempfile::tempdir().unwrap();
        let registry = dit_daws::registry();
        let daw = registry.all()[0];
        let first = dir.path().join("First Project");
        fs::create_dir(&first).unwrap();
        let file = first.join("Song.als");
        fs::write(&file, daw.encode(&als_xml("0.85", "0.85", "Bass")).unwrap()).unwrap();
        Repo::init(&first, daw).unwrap().record_save(&file).unwrap();
        let a = Computer::at(&first, &registry);
        a.repo
            .commit(&a.set_id, "main", "base", "me", CommitKind::User)
            .unwrap();
        let hub_dir = dir.path().join("hub");
        let hub = FolderRemote::init(&hub_dir, "ableton", None).unwrap();
        a.repo.bind_folder_remote(&hub_dir).unwrap();
        assert!(a.push(&hub));
        a.commit(&registry, "0.80", "0.85");
        assert!(a.push(&hub));

        let second = dir.path().join("Second Project");
        clone_from(&hub, &second, daw, &mut |_| {}).unwrap();
        let b = Computer::at(&second, &registry);
        a.commit(&registry, a_edit.0, a_edit.1);
        assert!(a.push(&hub));
        b.commit(&registry, b_edit.0, b_edit.1);
        assert!(!b.push(&hub), "the hub takes no push over the other commit");
        (dir, registry, a, b, hub)
    }

    /// The hub takes a push whose first parents lead back to the commit it has.
    fn assert_pushed_over(b: &Computer, a: &Computer, hub: &FolderRemote) {
        let head = b.repo.read_commit(&b.head()).unwrap();
        assert_eq!(head.parent, Some(a.head()));
        assert_eq!(head.merge_parent, None);
        assert!(b.push(hub));
        let held = hub.inspect().unwrap().sets.remove(0).branches.remove(0);
        assert_eq!(held.head_commit, Some(b.head()));
        assert_eq!(
            b.repo.branch_files(&b.set_id).unwrap().len(),
            0,
            "the copy of the hub's side is gone"
        );
    }

    fn document(registry: &Registry, computer: &Computer) -> String {
        let save = computer.repo.read_commit(&computer.head()).unwrap().save;
        let save = computer.repo.read_save(&save).unwrap();
        let xml = computer.repo.materialise_xml(&save).unwrap();
        let file = registry.all()[0]
            .decode(&fs::read(&computer.file).unwrap())
            .unwrap();
        assert_eq!(file, xml, "the set file is the head commit");
        String::from_utf8(xml).unwrap()
    }

    #[test]
    fn commits_on_different_tracks_combine_and_push() {
        let (_dir, registry, a, b, hub) = diverged(("0.60", "0.85"), ("0.80", "0.50"));

        let before = fs::read(&b.file).unwrap();
        let refused = b.get_latest(&registry, &hub, true).unwrap_err();
        assert!(refused.contains("Close Song.als"), "{refused}");
        assert_eq!(fs::read(&b.file).unwrap(), before);

        let got = b.get_latest(&registry, &hub, false).unwrap();

        assert!(got.push);
        let xml = document(&registry, &b);
        assert!(xml.contains(r#""0.60""#) && xml.contains(r#""0.50""#));
        assert_pushed_over(&b, &a, &hub);
    }

    #[test]
    fn a_track_both_changed_waits_for_a_choice_and_then_pushes() {
        let (_dir, registry, a, b, hub) = diverged(("0.80", "0.40"), ("0.80", "0.30"));
        let before = fs::read(&b.file).unwrap();

        let got = b.get_latest(&registry, &hub, false).unwrap();

        assert!(!got.push);
        assert_eq!(fs::read(&b.file).unwrap(), before);
        let paused = merge_conflict_snapshot(&b.repo).unwrap();
        assert_eq!(paused.source_branch, "from-spen-s-book");
        // `theirs` in a rebase is this computer's commit.
        let key = paused.conflicts[0].key.clone();
        pick_conflict_in_repo(&registry, &paused, &key, TrackPick::Theirs).unwrap();
        let picked = merge_conflict_snapshot(&b.repo).unwrap();
        assert!(
            continue_merge_in_repo(&registry, &picked, false, None)
                .unwrap()
                .should_push
        );

        assert!(document(&registry, &b).contains(r#""0.30""#));
        assert_pushed_over(&b, &a, &hub);
    }

    #[test]
    fn the_hubs_newer_commits_are_counted_back_to_what_is_here() {
        let id = |n: u8| format!("{n:064x}").parse::<ObjectId>().unwrap();
        let row = |n: u8, parent: u8| {
            serde_json::from_value::<HubSetCommit>(serde_json::json!({
                "id": n, "hash": id(n).to_string(), "parentHash": id(parent).to_string(),
                "branch": "main", "message": "m", "kind": "user", "machineName": "spenbook",
            }))
            .unwrap()
        };
        let rows = [row(4, 3), row(3, 2), row(2, 1)];
        let here = HashSet::from([id(2), id(1)]);

        let behind = newer(&rows, id(4), Some(id(2)), &here, "studio").unwrap();
        assert_eq!(
            (behind.count, behind.machine.as_deref(), behind.diverged),
            (2, Some("spenbook"), false)
        );
        let both = HashSet::from([id(9), id(2), id(1)]);
        assert!(
            newer(&rows, id(4), Some(id(9)), &both, "studio")
                .unwrap()
                .diverged
        );
        assert_eq!(newer(&rows, id(2), Some(id(2)), &here, "studio"), None);
    }

    #[test]
    fn a_check_stands_for_a_while_unless_something_changed() {
        let just = Some(Duration::from_secs(10));
        assert!(check_due(None, Trigger::Looked));
        assert!(!check_due(just, Trigger::Looked));
        assert!(check_due(just, Trigger::Changed));
    }
}
