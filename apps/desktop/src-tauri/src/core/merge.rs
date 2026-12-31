//! Branch merge and rebase orchestration for the panel: starts merges/rebases on the open set, records per-track
//! conflict picks, completes or advances paused operations (refusing cleanly when Live holds the target file open),
//! and aborts cleanly.

use std::path::{Path, PathBuf};

use dit_core::{MergeResult, RebaseResult, Registry, Repo, RepoError, TrackPick};
use dit_daemon::queue::Phase;

use super::Core;
use super::backfill::author;
use super::branches::{live_has_set_open, resolve_set_branch};
use super::sync::{is_hub_copy, settle};
use crate::snapshot::{MergeConflictSnapshot, MergeMode, OpenSet};

/// Outcome of starting or continuing a merge/rebase in a repo.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergeActionOutcome {
    pub repo: PathBuf,
    /// True when the branch ref advanced and should be pushed to the hub.
    pub should_push: bool,
    /// Optional one-line notice for the panel (clean merge/fast-forward/up-to-date).
    pub notice: Option<String>,
}

pub(super) fn merge_error(error: RepoError, action: &str) -> String {
    match error {
        RepoError::FileOpenInDaw { path } => {
            let file = path.file_name().map_or_else(
                || path.display().to_string(),
                |name| name.to_string_lossy().into_owned(),
            );
            format!("Close {file} in Ableton Live before {action}.")
        }
        RepoError::UncommittedChanges { branch } => {
            format!("Commit your changes on {branch} before {action}.")
        }
        RepoError::BranchHasNoCommits(branch) => {
            format!("Make a commit on {branch} before {action}.")
        }
        RepoError::BranchNotFound(branch) => format!("Branch \"{branch}\" wasn't found."),
        RepoError::SameBranch(branch) => format!("Choose a branch other than {branch}."),
        RepoError::NoCommonAncestor => "These branches don't share a common commit.".to_string(),
        RepoError::MergeInProgress => "Finish or abort the active merge first.".to_string(),
        RepoError::RebaseInProgress => "Finish or abort the active rebase first.".to_string(),
        RepoError::NoMergeInProgress => "No merge is in progress.".to_string(),
        RepoError::NoRebaseInProgress => "No rebase is in progress.".to_string(),
        RepoError::UnresolvedConflicts { keys } => {
            let count = keys.len();
            format!(
                "Choose a version for the remaining {count} {}.",
                if count == 1 { "conflict" } else { "conflicts" }
            )
        }
        RepoError::CannotRebaseMergeCommit(_) => {
            "Can't rebase a branch that contains a merge commit.".to_string()
        }
        other => other.to_string(),
    }
}

fn is_file_open<'a>(live: bool, open: Option<&'a OpenSet>) -> impl Fn(&Path) -> bool + 'a {
    move |path: &Path| live_has_set_open(live, open, &path.display().to_string())
}

fn describe_merge_result(
    repo: PathBuf,
    target_branch: &str,
    source_branch: &str,
    result: MergeResult,
) -> MergeActionOutcome {
    match result {
        MergeResult::UpToDate { .. } => MergeActionOutcome {
            repo,
            should_push: false,
            notice: Some(format!(
                "{target_branch} is already up to date with {source_branch}."
            )),
        },
        MergeResult::FastForward { .. } => MergeActionOutcome {
            repo,
            should_push: true,
            notice: Some(format!(
                "Fast-forwarded {target_branch} to {source_branch}."
            )),
        },
        MergeResult::Merged { .. } => MergeActionOutcome {
            repo,
            should_push: true,
            notice: Some(format!("Merged {source_branch} into {target_branch}.")),
        },
        MergeResult::Conflicts { .. } => MergeActionOutcome {
            repo,
            should_push: false,
            notice: None,
        },
    }
}

fn describe_rebase_result(
    repo: PathBuf,
    target_branch: &str,
    onto_branch: &str,
    result: RebaseResult,
) -> MergeActionOutcome {
    match result {
        RebaseResult::UpToDate { .. } => MergeActionOutcome {
            repo,
            should_push: false,
            notice: Some(format!(
                "{target_branch} is already up to date with {onto_branch}."
            )),
        },
        RebaseResult::FastForward { .. } => MergeActionOutcome {
            repo,
            should_push: true,
            notice: Some(format!(
                "Fast-forwarded {target_branch} onto {onto_branch}."
            )),
        },
        RebaseResult::Rebased { replayed, .. } => {
            let count = replayed.len();
            MergeActionOutcome {
                repo,
                should_push: true,
                notice: Some(format!(
                    "Rebased {target_branch} onto {onto_branch} ({count} {}).",
                    if count == 1 { "commit" } else { "commits" }
                )),
            }
        }
        RebaseResult::Conflicts { .. } => MergeActionOutcome {
            repo,
            should_push: false,
            notice: None,
        },
    }
}

/// Starts merging `source_branch` into the set/branch identified by `set`.
pub fn start_merge_in_repo(
    registry: &Registry,
    set: &Path,
    source_branch: &str,
    commit_author: &str,
    live: bool,
    open: Option<&OpenSet>,
) -> Result<MergeActionOutcome, String> {
    let source = source_branch.trim();
    dit_core::check_branch_name(source).map_err(|e| e.to_string())?;
    let repo = Repo::open(set, registry).map_err(|e| e.to_string())?;
    let (set_id, target_branch) = resolve_set_branch(&repo, set)?;
    let result = repo
        .merge(
            &set_id,
            &target_branch,
            source,
            commit_author,
            is_file_open(live, open),
        )
        .map_err(|e| merge_error(e, "merging"))?;
    Ok(describe_merge_result(
        repo.root().to_path_buf(),
        &target_branch,
        source,
        result,
    ))
}

/// Starts rebasing the set/branch identified by `set` onto `onto_branch`.
pub fn start_rebase_in_repo(
    registry: &Registry,
    set: &Path,
    onto_branch: &str,
    commit_author: &str,
    live: bool,
    open: Option<&OpenSet>,
) -> Result<MergeActionOutcome, String> {
    let onto = onto_branch.trim();
    dit_core::check_branch_name(onto).map_err(|e| e.to_string())?;
    let repo = Repo::open(set, registry).map_err(|e| e.to_string())?;
    let (set_id, target_branch) = resolve_set_branch(&repo, set)?;
    let result = repo
        .rebase(
            &set_id,
            &target_branch,
            onto,
            commit_author,
            is_file_open(live, open),
        )
        .map_err(|e| merge_error(e, "rebasing"))?;
    Ok(describe_rebase_result(
        repo.root().to_path_buf(),
        &target_branch,
        onto,
        result,
    ))
}

/// Persists a user's `ours`/`theirs` pick for `key` in the active merge or rebase state.
pub fn pick_conflict_in_repo(
    registry: &Registry,
    active: &MergeConflictSnapshot,
    key: &str,
    pick: TrackPick,
) -> Result<PathBuf, String> {
    let repo = Repo::open(Path::new(&active.repo), registry).map_err(|e| e.to_string())?;
    match active.mode {
        MergeMode::Merge => {
            repo.merge_pick(key, pick)
                .map_err(|e| merge_error(e, "picking a conflict"))?;
        }
        MergeMode::Rebase => {
            repo.rebase_pick(key, pick)
                .map_err(|e| merge_error(e, "picking a conflict"))?;
        }
    }
    Ok(repo.root().to_path_buf())
}

/// Completes the active merge or advances the active rebase, refusing cleanly if Live holds the target file open.
pub fn continue_merge_in_repo(
    registry: &Registry,
    active: &MergeConflictSnapshot,
    live: bool,
    open: Option<&OpenSet>,
) -> Result<MergeActionOutcome, String> {
    let repo = Repo::open(Path::new(&active.repo), registry).map_err(|e| e.to_string())?;
    let root = repo.root().to_path_buf();
    match active.mode {
        MergeMode::Merge => {
            let result = repo
                .merge_continue(None, is_file_open(live, open))
                .map_err(|e| merge_error(e, "completing the merge"))?;
            Ok(describe_merge_result(
                root,
                &active.target_branch,
                &active.source_branch,
                result,
            ))
        }
        MergeMode::Rebase => {
            let state = repo.rebase_state().map_err(|e| e.to_string())?;
            let result = repo
                .rebase_continue(None, is_file_open(live, open))
                .map_err(|e| merge_error(e, "continuing the rebase"))?;
            // The other computer's commits, replayed under this one's: see `sync::get_latest`.
            if let Some(state) = state
                && matches!(result, RebaseResult::Rebased { .. })
                && is_hub_copy(&repo, &state.set_id, &state.onto_branch)
            {
                settle(
                    &repo,
                    &state.set_id,
                    &state.target_branch,
                    state.onto_commit,
                )?;
                let _ = repo.delete_branch(&state.set_id, &state.onto_branch, false, |_| false);
            }
            Ok(describe_rebase_result(
                root,
                &active.target_branch,
                &active.source_branch,
                result,
            ))
        }
    }
}

/// Aborts the active merge or rebase cleanly, refusing if Live holds the target file open.
pub fn abort_merge_in_repo(
    registry: &Registry,
    active: &MergeConflictSnapshot,
    live: bool,
    open: Option<&OpenSet>,
) -> Result<PathBuf, String> {
    let repo = Repo::open(Path::new(&active.repo), registry).map_err(|e| e.to_string())?;
    match active.mode {
        MergeMode::Merge => {
            repo.merge_abort(is_file_open(live, open))
                .map_err(|e| merge_error(e, "aborting the merge"))?;
        }
        MergeMode::Rebase => {
            let state = repo.rebase_state().map_err(|e| e.to_string())?;
            repo.rebase_abort(is_file_open(live, open))
                .map_err(|e| merge_error(e, "aborting the rebase"))?;
            if let Some(state) = state
                && is_hub_copy(&repo, &state.set_id, &state.onto_branch)
            {
                let _ = repo.delete_branch(&state.set_id, &state.onto_branch, false, |_| false);
            }
        }
    }
    Ok(repo.root().to_path_buf())
}

impl Core {
    /// Starts merging `branch` into the currently open set's branch.
    pub fn start_merge(&self, branch: &str) -> Result<(), String> {
        let snapshot = self.snapshot();
        let open = snapshot
            .open
            .as_ref()
            .ok_or_else(|| "Open a tracked set before merging.".to_string())?;
        let outcome = start_merge_in_repo(
            &self.registry,
            Path::new(&open.path),
            branch,
            &author(),
            snapshot.live,
            Some(open),
        )?;
        self.apply_merge_outcome(outcome);
        Ok(())
    }

    /// Starts rebasing the currently open set's branch onto `branch`.
    pub fn start_rebase(&self, branch: &str) -> Result<(), String> {
        let snapshot = self.snapshot();
        let open = snapshot
            .open
            .as_ref()
            .ok_or_else(|| "Open a tracked set before rebasing.".to_string())?;
        let outcome = start_rebase_in_repo(
            &self.registry,
            Path::new(&open.path),
            branch,
            &author(),
            snapshot.live,
            Some(open),
        )?;
        self.apply_merge_outcome(outcome);
        Ok(())
    }

    /// Opens a repo's paused conflict in the panel on demand (from the Repos screen).
    pub fn open_merge_conflict(&self, repo: &str) -> Result<(), String> {
        self.with_reducer(|reducer| reducer.select_merge(Path::new(repo)))
    }

    /// Leaves an explicitly opened paused conflict screen without aborting the conflict on disk.
    pub fn close_merge_conflict(&self) -> Result<(), String> {
        self.with_reducer(|reducer| reducer.clear_selected_merge());
        Ok(())
    }

    /// Records a per-track conflict resolution pick (`ours` or `theirs`) in the active merge/rebase.
    pub fn pick_merge_conflict(&self, key: &str, pick: TrackPick) -> Result<(), String> {
        let active = self
            .snapshot()
            .merge
            .ok_or_else(|| "No merge or rebase is in progress.".to_string())?;
        let root = pick_conflict_in_repo(&self.registry, &active, key, pick)?;
        self.with_reducer(|reducer| reducer.refresh_merge(&root));
        Ok(())
    }

    /// Completes the active merge or advances the active rebase; refuses cleanly if Live has the target file open.
    pub fn continue_merge(&self) -> Result<(), String> {
        let snapshot = self.snapshot();
        let active = snapshot
            .merge
            .as_ref()
            .ok_or_else(|| "No merge or rebase is in progress.".to_string())?;
        let outcome = continue_merge_in_repo(
            &self.registry,
            active,
            snapshot.live,
            snapshot.open.as_ref(),
        )?;
        self.apply_merge_outcome(outcome);
        Ok(())
    }

    /// Aborts the active merge or rebase cleanly.
    pub fn abort_merge(&self) -> Result<(), String> {
        let snapshot = self.snapshot();
        let active = snapshot
            .merge
            .as_ref()
            .ok_or_else(|| "No merge or rebase is in progress.".to_string())?;
        let root = abort_merge_in_repo(
            &self.registry,
            active,
            snapshot.live,
            snapshot.open.as_ref(),
        )?;
        self.with_reducer(|reducer| reducer.refresh_merge(&root));
        self.refresh();
        Ok(())
    }

    fn apply_merge_outcome(&self, outcome: MergeActionOutcome) {
        let root = outcome.repo.clone();
        self.with_reducer(|reducer| {
            reducer.refresh_merge(&root);
            if let Some(notice) = outcome.notice {
                reducer.notice(notice);
            }
        });
        self.refresh();
        if outcome.should_push {
            let _ = self.tell(move |running| running.push(&root, Phase::Commits));
        }
    }
}

#[cfg(test)]
pub(super) mod tests {
    use std::fs;
    use std::sync::Arc;

    use dit_core::CommitKind;
    use dit_core::remote::UserConfig;
    use dit_daemon::event::{DaemonEvent, OpenSetInfo};

    use super::*;
    use crate::core::{Host as CoreHost, settings_of};
    use crate::readout::{RepoReadout, merge_conflict_snapshot};
    use crate::reducer::Reducer;
    use crate::snapshot::{Signal, Snapshot};

    /// Minimal valid Ableton Live XML with two tracks (AudioTrack Id="1" and MidiTrack Id="2") so 3-way track merges
    /// produce real clean merges and real per-track conflicts with deep diffs.
    pub(in crate::core) fn als_xml(drums_vol: &str, bass_vol: &str, bass_name: &str) -> Vec<u8> {
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Ableton MajorVersion="5" MinorVersion="12.0_12049" SchemaChangeCount="3" Creator="Ableton Live 12.1">
  <LiveSet>
    <NextPointeeId Value="200" />
    <Tracks>
      <AudioTrack Id="1">
        <Name>
          <EffectiveName Value="Drums" />
          <UserName Value="Drums" />
        </Name>
        <Color Value="14" />
        <TrackGroupId Value="-1" />
        <DeviceChain>
          <Mixer>
            <Volume><Manual Value="{drums_vol}" /></Volume>
            <Pan><Manual Value="0" /></Pan>
            <Speaker><Manual Value="true" /></Speaker>
            <Sends />
          </Mixer>
          <DeviceChain><Devices /></DeviceChain>
        </DeviceChain>
      </AudioTrack>
      <MidiTrack Id="2">
        <Name>
          <EffectiveName Value="{bass_name}" />
          <UserName Value="{bass_name}" />
        </Name>
        <Color Value="20" />
        <TrackGroupId Value="-1" />
        <DeviceChain>
          <Mixer>
            <Volume><Manual Value="{bass_vol}" /></Volume>
            <Pan><Manual Value="0" /></Pan>
            <Speaker><Manual Value="true" /></Speaker>
            <Sends />
          </Mixer>
          <DeviceChain><Devices /></DeviceChain>
        </DeviceChain>
      </MidiTrack>
    </Tracks>
    <MainTrack>
      <DeviceChain>
        <Mixer>
          <Tempo><Manual Value="120" /></Tempo>
          <Volume><Manual Value="1" /></Volume>
        </Mixer>
        <DeviceChain><Devices /></DeviceChain>
      </DeviceChain>
    </MainTrack>
  </LiveSet>
</Ableton>"#
        )
        .into_bytes()
    }

    struct MergeFixture {
        _dir: tempfile::TempDir,
        registry: Registry,
        repo: Repo,
        set_id: String,
        main_file: PathBuf,
        alt_file: PathBuf,
    }

    impl MergeFixture {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let registry = dit_daws::registry();
            let daw = registry.all()[0];
            let folder = dir.path().join("Merge Project");
            fs::create_dir(&folder).unwrap();
            let main_file = folder.join("Song.als");
            let base = daw.encode(&als_xml("0.85", "0.85", "Bass")).unwrap();
            fs::write(&main_file, &base).unwrap();

            let repo = Repo::init(&folder, daw).unwrap();
            repo.record_save(&main_file).unwrap();
            let set_id = repo.sets().unwrap().into_keys().next().unwrap();
            repo.commit(&set_id, "main", "base", "me", CommitKind::User)
                .unwrap();

            let alt_file = repo.create_branch(&set_id, "alt-mix", None).unwrap();
            repo.record_save(&alt_file).unwrap();

            let root = repo.root().to_path_buf();
            MergeFixture {
                _dir: dir,
                registry,
                repo,
                set_id,
                main_file: root.join("Song.als"),
                alt_file,
            }
        }

        fn write_and_commit(
            &self,
            branch: &str,
            file: &Path,
            drums_vol: &str,
            bass_vol: &str,
            bass_name: &str,
            message: &str,
        ) {
            let daw = self.registry.all()[0];
            let encoded = daw
                .encode(&als_xml(drums_vol, bass_vol, bass_name))
                .unwrap();
            fs::write(file, &encoded).unwrap();
            self.repo.record_save(file).unwrap();
            self.repo
                .commit(&self.set_id, branch, message, "me", CommitKind::User)
                .unwrap();
        }
    }

    fn open_set(path: &Path, branch: &str, signal: Signal) -> OpenSet {
        OpenSet {
            path: path.display().to_string(),
            name: "Song".to_string(),
            repo: path.parent().map(|p| p.display().to_string()),
            branch: Some(branch.to_string()),
            signal,
            web_path: None,
            track: None,
            untracked: None,
        }
    }

    #[test]
    fn clean_three_way_merge_creates_two_parent_commit_without_conflicts() {
        let fx = MergeFixture::new();
        // Main edits Drums, alt-mix edits Bass -> disjoint tracks merge cleanly.
        fx.write_and_commit("main", &fx.main_file, "0.60", "0.85", "Bass", "drums trim");
        fx.write_and_commit(
            "alt-mix",
            &fx.alt_file,
            "0.85",
            "0.50",
            "Sub Bass",
            "bass trim",
        );

        let outcome =
            start_merge_in_repo(&fx.registry, &fx.main_file, "alt-mix", "me", false, None).unwrap();
        assert!(outcome.should_push);
        assert_eq!(outcome.notice.as_deref(), Some("Merged alt-mix into main."));
        assert_eq!(merge_conflict_snapshot(&fx.repo), None);

        let head = fx.repo.read_ref(&fx.set_id, "main").unwrap().unwrap();
        let commit = fx.repo.read_commit(&head).unwrap();
        assert!(commit.parent.is_some());
        assert!(commit.merge_parent.is_some());
    }

    #[test]
    fn conflicted_merge_pick_continue_and_live_open_guard_work_end_to_end() {
        let fx = MergeFixture::new();
        // Both branches edit Bass differently -> conflict on MidiTrack 2.
        fx.write_and_commit("main", &fx.main_file, "0.85", "0.60", "Bass", "ours bass");
        fx.write_and_commit(
            "alt-mix",
            &fx.alt_file,
            "0.85",
            "0.40",
            "Bass Alt",
            "theirs bass",
        );

        // Starting merge while Live has main open is refused cleanly.
        let open_script = open_set(&fx.main_file, "main", Signal::Script);
        let err = start_merge_in_repo(
            &fx.registry,
            &fx.main_file,
            "alt-mix",
            "me",
            true,
            Some(&open_script),
        )
        .unwrap_err();
        assert_eq!(err, "Close Song.als in Ableton Live before merging.");
        assert_eq!(merge_conflict_snapshot(&fx.repo), None);

        // Once Live closes the set, starting merge pauses on the Bass conflict.
        let started =
            start_merge_in_repo(&fx.registry, &fx.main_file, "alt-mix", "me", false, None).unwrap();
        assert!(!started.should_push);
        assert_eq!(started.notice, None);

        let active = merge_conflict_snapshot(&fx.repo).expect("merge state persisted");
        assert_eq!(active.mode, MergeMode::Merge);
        assert_eq!(active.set, "Song");
        assert_eq!(active.target_branch, "main");
        assert_eq!(active.source_branch, "alt-mix");
        assert_eq!(active.step, None);
        assert_eq!(active.conflicts.len(), 1);
        assert!(active.picks.is_empty());
        let conflict_key = active.conflicts[0].key.clone();

        // Continuing before picking refuses cleanly.
        let unresolved = continue_merge_in_repo(&fx.registry, &active, false, None).unwrap_err();
        assert!(unresolved.contains("remaining 1 conflict"), "{unresolved}");

        // Pick theirs and verify persisted state reflects the pick.
        pick_conflict_in_repo(&fx.registry, &active, &conflict_key, TrackPick::Theirs).unwrap();
        let picked = merge_conflict_snapshot(&fx.repo).unwrap();
        assert_eq!(picked.picks.get(&conflict_key), Some(&TrackPick::Theirs));

        // Continuing while Live has the target file open is refused cleanly.
        let blocked =
            continue_merge_in_repo(&fx.registry, &picked, true, Some(&open_script)).unwrap_err();
        assert_eq!(
            blocked,
            "Close Song.als in Ableton Live before completing the merge."
        );
        assert!(merge_conflict_snapshot(&fx.repo).is_some());

        // Closing Live allows continue_merge to finish the 2-parent merge commit and clear MERGE_STATE.
        let done = continue_merge_in_repo(&fx.registry, &picked, false, None).unwrap();
        assert!(done.should_push);
        assert_eq!(done.notice.as_deref(), Some("Merged alt-mix into main."));
        assert_eq!(merge_conflict_snapshot(&fx.repo), None);

        let head = fx.repo.read_ref(&fx.set_id, "main").unwrap().unwrap();
        let commit = fx.repo.read_commit(&head).unwrap();
        assert!(commit.merge_parent.is_some());
    }

    #[test]
    fn abort_merge_clears_state_without_moving_head() {
        let fx = MergeFixture::new();
        fx.write_and_commit("main", &fx.main_file, "0.85", "0.60", "Bass", "ours bass");
        fx.write_and_commit(
            "alt-mix",
            &fx.alt_file,
            "0.85",
            "0.40",
            "Bass Alt",
            "theirs bass",
        );
        let head_before = fx.repo.read_ref(&fx.set_id, "main").unwrap().unwrap();

        start_merge_in_repo(&fx.registry, &fx.main_file, "alt-mix", "me", false, None).unwrap();
        let active = merge_conflict_snapshot(&fx.repo).unwrap();

        abort_merge_in_repo(&fx.registry, &active, false, None).unwrap();
        assert_eq!(merge_conflict_snapshot(&fx.repo), None);
        assert_eq!(
            fx.repo.read_ref(&fx.set_id, "main").unwrap().unwrap(),
            head_before
        );
    }

    #[test]
    fn multi_commit_rebase_replays_step_by_step_and_supports_abort() {
        let fx = MergeFixture::new();
        // main modifies Bass; alt-mix has 2 commits: commit 1 modifies Bass (conflicts), commit 2 modifies Drums (clean).
        fx.write_and_commit("main", &fx.main_file, "0.85", "0.60", "Bass", "main bass");
        fx.write_and_commit(
            "alt-mix",
            &fx.alt_file,
            "0.85",
            "0.40",
            "Bass Alt",
            "alt bass",
        );
        fx.write_and_commit(
            "alt-mix",
            &fx.alt_file,
            "0.55",
            "0.40",
            "Bass Alt",
            "alt drums",
        );
        let original_alt_head = fx.repo.read_ref(&fx.set_id, "alt-mix").unwrap().unwrap();

        // Start rebase of alt-mix onto main -> pauses at step 1 of 2.
        start_rebase_in_repo(&fx.registry, &fx.alt_file, "main", "me", false, None).unwrap();
        let paused = merge_conflict_snapshot(&fx.repo).expect("rebase paused on commit 1");
        assert_eq!(paused.mode, MergeMode::Rebase);
        assert_eq!(paused.target_branch, "alt-mix");
        assert_eq!(paused.source_branch, "main");
        assert_eq!(
            paused.step,
            Some(crate::snapshot::RebaseStepSnapshot {
                current: 1,
                total: 2,
            })
        );
        assert_eq!(paused.conflicts.len(), 1);

        // Pick theirs (keep alt-mix commit's Bass edit) and continue -> replays commit 1 and commit 2 cleanly.
        let key = paused.conflicts[0].key.clone();
        pick_conflict_in_repo(&fx.registry, &paused, &key, TrackPick::Theirs).unwrap();
        let picked = merge_conflict_snapshot(&fx.repo).unwrap();
        let done = continue_merge_in_repo(&fx.registry, &picked, false, None).unwrap();
        assert!(done.should_push);
        assert_eq!(
            done.notice.as_deref(),
            Some("Rebased alt-mix onto main (2 commits).")
        );
        assert_eq!(merge_conflict_snapshot(&fx.repo), None);

        let rebased_head = fx.repo.read_ref(&fx.set_id, "alt-mix").unwrap().unwrap();
        assert_ne!(rebased_head, original_alt_head);

        // Verify rebase abort restores original head when paused on a conflict.
        fx.write_and_commit(
            "main",
            &fx.main_file,
            "0.30",
            "0.60",
            "Bass",
            "main drums 2",
        );
        let alt_before_abort = fx.repo.read_ref(&fx.set_id, "alt-mix").unwrap().unwrap();
        start_rebase_in_repo(&fx.registry, &fx.alt_file, "main", "me", false, None).unwrap();
        let paused_again = merge_conflict_snapshot(&fx.repo).expect("rebase paused again");
        abort_merge_in_repo(&fx.registry, &paused_again, false, None).unwrap();
        assert_eq!(merge_conflict_snapshot(&fx.repo), None);
        assert_eq!(
            fx.repo.read_ref(&fx.set_id, "alt-mix").unwrap().unwrap(),
            alt_before_abort
        );
    }

    #[test]
    fn reducer_dynamically_tracks_target_open_in_live_and_clears_automatically_on_close() {
        let fx = MergeFixture::new();
        fx.write_and_commit("main", &fx.main_file, "0.85", "0.60", "Bass", "ours bass");
        fx.write_and_commit(
            "alt-mix",
            &fx.alt_file,
            "0.85",
            "0.40",
            "Bass Alt",
            "theirs bass",
        );
        start_merge_in_repo(&fx.registry, &fx.main_file, "alt-mix", "me", false, None).unwrap();

        let readout = Arc::new(RepoReadout::new(fx.registry.clone()));
        let settings = settings_of(&UserConfig::default(), Path::new("/"), &CoreHost::default());
        let mut reducer = Reducer::new(Snapshot::empty(settings), readout);

        // Discover the paused merge via RepoTracked while Live is closed: snapshot.merge stays None
        // (scoped to active repo) while RepoRow exposes paused_conflict for on-demand opening.
        reducer.apply(&DaemonEvent::RepoTracked {
            repo: fx.repo.root().to_path_buf(),
        });
        assert_eq!(reducer.snapshot().merge, None);
        assert!(
            reducer
                .snapshot()
                .repos
                .iter()
                .any(|row| row.path == fx.repo.root().display().to_string()
                    && row.paused_conflict.is_some())
        );

        // Selecting the paused conflict on demand makes snapshot.merge visible with target_open_in_live = false.
        reducer.select_merge(fx.repo.root()).unwrap();
        let merge = reducer.snapshot().merge.as_ref().expect("merge visible");
        assert!(!merge.target_open_in_live);

        // Producer opens the target file in Live -> targetOpenInLive turns true automatically.
        reducer.apply(&DaemonEvent::LiveRunning(true));
        reducer.apply(&DaemonEvent::OpenSet(Some(OpenSetInfo {
            path: fx.main_file.clone(),
            signal: dit_core::Signal::Script,
            repo: Some(fx.repo.root().to_path_buf()),
            set_id: Some(fx.set_id.clone()),
            branch: Some("main".to_string()),
            untracked: None,
        })));
        assert!(
            reducer
                .snapshot()
                .merge
                .as_ref()
                .unwrap()
                .target_open_in_live
        );

        // Opening a different branch file (e.g. alt-mix) does NOT block targetFile (main).
        reducer.apply(&DaemonEvent::OpenSet(Some(OpenSetInfo {
            path: fx.alt_file.clone(),
            signal: dit_core::Signal::Script,
            repo: Some(fx.repo.root().to_path_buf()),
            set_id: Some(fx.set_id.clone()),
            branch: Some("alt-mix".to_string()),
            untracked: None,
        })));
        assert!(
            !reducer
                .snapshot()
                .merge
                .as_ref()
                .unwrap()
                .target_open_in_live
        );

        // Re-opening target file turns it back to true, then closing Live clears it automatically
        // while keeping snapshot.merge active!
        reducer.apply(&DaemonEvent::OpenSet(Some(OpenSetInfo {
            path: fx.main_file.clone(),
            signal: dit_core::Signal::Title,
            repo: Some(fx.repo.root().to_path_buf()),
            set_id: Some(fx.set_id.clone()),
            branch: Some("main".to_string()),
            untracked: None,
        })));
        assert!(
            reducer
                .snapshot()
                .merge
                .as_ref()
                .unwrap()
                .target_open_in_live
        );

        reducer.apply(&DaemonEvent::OpenSet(None));
        let after_close = reducer
            .snapshot()
            .merge
            .as_ref()
            .expect("merge remains active after Live closes set");
        assert!(!after_close.target_open_in_live);
    }
}
