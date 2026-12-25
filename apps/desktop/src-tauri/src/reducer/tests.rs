use std::sync::Mutex;

use dit_core::{CommitKind, ObjectId, ObjectKind, Signal};
use dit_daemon::event::Origin;
use dit_daemon::queue::{Phase, PushEvent};
use dit_projammr::daemon::renders::RenderState;

use super::*;
use crate::snapshot::{
    AdoptOffer, AdoptProjectsState, AdoptingState, AuthState, HubProject, MergeMode, Permissions,
    PushPhase, PushProgress, PushState, ScriptState,
};

/// A repo that answers with whatever the test last set: the set's readout, the repo's facts, the folder's.
#[derive(Default)]
struct Fake(
    Mutex<SetReadout>,
    Mutex<RepoFacts>,
    Mutex<FolderFacts>,
    /// How long each audio file plays, and how many times a length was asked for.
    Mutex<(HashMap<PathBuf, u64>, usize)>,
    /// Paused merge/rebase states keyed by repo path.
    Mutex<HashMap<PathBuf, MergeConflictSnapshot>>,
);

impl Readout for Fake {
    fn track_colour(&self, _: Option<&str>, index: i64) -> Option<String> {
        (index == 3).then(|| "#ff94a6".to_string())
    }

    fn read(&self, _: &Path, _: &str, _: &str) -> Option<SetReadout> {
        Some(self.0.lock().unwrap().clone())
    }

    fn repo(&self, _: &Path) -> RepoFacts {
        self.1.lock().unwrap().clone()
    }

    fn folder(&self, _: &Path) -> FolderFacts {
        self.2.lock().unwrap().clone()
    }

    fn duration_ms(&self, file: &Path) -> Option<u64> {
        let mut lengths = self.3.lock().unwrap();
        lengths.1 += 1;
        lengths.0.get(file).copied()
    }

    fn merge_state(&self, repo: &Path) -> Option<MergeConflictSnapshot> {
        self.4.lock().unwrap().get(repo).cloned()
    }
}

fn settings() -> Settings {
    Settings {
        shortcut: None,
        shortcut_error: None,
        max_upload_mb: 0,
        watch_roots: Vec::new(),
        excluded: Vec::new(),
        autostart: false,
        machine_name: "Studio".to_string(),
        cli_installed: None,
        built_in_excluded: Vec::new(),
        rejected_files: Vec::new(),
        never_here_folders: Vec::new(),
        home: "/Users/me".to_string(),
        app_version: "1.0.0".to_string(),
        llm: crate::snapshot::LlmSettings::default(),
    }
}

fn save(id: &str, push: SavePush) -> SaveRow {
    SaveRow {
        id: id.to_string(),
        at: 1,
        file: "science123.als".to_string(),
        unreadable: false,
        push,
        meta: None,
    }
}

fn reducer_with(fake: &Arc<Fake>) -> Reducer {
    let mut snapshot = Snapshot::empty(settings());
    snapshot.auth.state = AuthState::SignedIn;
    snapshot.live = true;
    snapshot.permissions = Permissions {
        screen_recording: true,
    };
    let mut reducer = Reducer::new(snapshot, fake.clone());
    reducer.set_hub(Some("Studio".to_string()));
    reducer
}

fn repo() -> PathBuf {
    PathBuf::from("/Music/science Project")
}

fn set_path() -> String {
    repo().join("science123.als").display().to_string()
}

fn open_info() -> OpenSetInfo {
    OpenSetInfo {
        path: repo().join("science123.als"),
        signal: Signal::Script,
        repo: Some(repo()),
        set_id: Some("a1b2c3d4".to_string()),
        branch: Some("main".to_string()),
        untracked: None,
    }
}

fn recorded() -> DaemonEvent {
    recorded_in(repo())
}

fn recorded_in(repo: PathBuf) -> DaemonEvent {
    DaemonEvent::SaveRecorded {
        repo,
        set_id: "a1b2c3d4".to_string(),
        branch: "main".to_string(),
        file: "science123.als".to_string(),
        save: ObjectId::of(ObjectKind::Save, b"x"),
        at: 1,
        unreadable: false,
        origin: Origin::Watch,
    }
}

fn push(event: PushEvent) -> DaemonEvent {
    DaemonEvent::Push(event)
}

#[test]
fn opening_a_set_reads_its_repo_and_names_it_in_the_bar() {
    let fake = Arc::new(Fake::default());
    *fake.0.lock().unwrap() = SetReadout {
        saves: vec![save("b", SavePush::Pending), save("a", SavePush::Pushed)],
        last_commit: Some(head("added strings", SavePush::Pushed)),
        time_since_commit: Some(8040),
        ..SetReadout::default()
    };
    let mut reducer = reducer_with(&fake);

    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));

    let snapshot = reducer.snapshot();
    assert_eq!(snapshot.bar_title, "science123 \u{25cf} 2");
    assert_eq!(
        snapshot.open,
        Some(OpenSet {
            path: set_path(),
            name: "science123".to_string(),
            repo: Some("/Music/science Project".to_string()),
            branch: Some("main".to_string()),
            signal: crate::snapshot::Signal::Script,
            web_path: None,
            track: None,
            untracked: None,
        })
    );
    assert_eq!(
        snapshot.last_commit.as_ref().unwrap().message,
        "added strings"
    );
    assert_eq!(snapshot.time_since_commit, Some(8040));

    reducer.apply(&DaemonEvent::OpenSet(None));
    assert_eq!(reducer.snapshot().bar_title, "");
    assert!(reducer.snapshot().saves.is_empty());
    assert_eq!(reducer.snapshot().last_commit, None);
}

#[test]
fn a_set_in_no_repo_is_named_but_has_nothing_to_read() {
    let fake = Arc::new(Fake::default());
    *fake.0.lock().unwrap() = SetReadout {
        saves: vec![save("b", SavePush::Pending)],
        ..SetReadout::default()
    };
    let mut reducer = reducer_with(&fake);

    reducer.apply(&DaemonEvent::OpenSet(Some(OpenSetInfo {
        repo: None,
        set_id: None,
        branch: None,
        untracked: Some(UntrackedReason::ProjectFolder { folder: repo() }),
        ..open_info()
    })));

    assert_eq!(reducer.snapshot().bar_title, "science123");
    assert!(reducer.snapshot().saves.is_empty());
    assert_eq!(
        reducer
            .snapshot()
            .open
            .as_ref()
            .and_then(|open| open.untracked.as_ref()),
        Some(&UntrackedSet::ProjectFolder {
            folder: "/Music/science Project".to_string(),
            name: "science Project".to_string(),
        })
    );
}

#[test]
fn a_recorded_save_rereads_the_open_set_and_wants_a_push() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    assert_eq!(reducer.snapshot().bar_title, "science123");

    *fake.0.lock().unwrap() = SetReadout {
        saves: vec![save("a", SavePush::Pending)],
        ..SetReadout::default()
    };
    reducer.apply(&recorded());

    let snapshot = reducer.snapshot();
    assert_eq!(snapshot.bar_title, "science123 \u{25cf} 1");
    assert_eq!(snapshot.push.pending, 1);
    assert_eq!(snapshot.push.state, PushPhase::Idle);
}

#[test]
fn a_save_in_another_repo_is_not_read_into_the_open_set() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    *fake.0.lock().unwrap() = SetReadout {
        saves: vec![save("a", SavePush::Pending)],
        ..SetReadout::default()
    };

    reducer.apply(&recorded_in(PathBuf::from("/Music/other")));

    assert!(reducer.snapshot().saves.is_empty());
    assert_eq!(
        reducer.snapshot().repos[0].path,
        "/Music/other",
        "the repo with the newest save heads the list"
    );
}

#[test]
fn the_push_follows_the_queues_events_and_marks_the_open_sets_saves() {
    let fake = Arc::new(Fake::default());
    *fake.0.lock().unwrap() = SetReadout {
        saves: vec![save("b", SavePush::Pending), save("a", SavePush::Pushed)],
        ..SetReadout::default()
    };
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    reducer.apply(&recorded());

    reducer.apply(&push(PushEvent::Started {
        repo: repo(),
        phase: Phase::Saves,
    }));
    let snapshot = reducer.snapshot();
    assert_eq!(snapshot.push.state, PushPhase::Pushing);
    assert_eq!(
        snapshot.bar_title, "science123 \u{25cf} 2",
        "the arc shows the push, not a glyph in the title"
    );
    assert_eq!(
        snapshot.push.progress,
        Some(PushProgress { done: 0, total: 1 })
    );
    assert!(snapshot.label().ends_with(", pushing"));
    assert_eq!(snapshot.saves[0].push, SavePush::Pushing);
    assert_eq!(snapshot.saves[1].push, SavePush::Pushed);

    reducer.apply(&push(PushEvent::Waiting {
        repo: repo(),
        message: "The hub is unreachable.".to_string(),
        retry_in_ms: 5000,
    }));
    let snapshot = reducer.snapshot();
    assert_eq!(snapshot.push.state, PushPhase::Waiting);
    assert_eq!(
        snapshot.push.message.as_deref(),
        Some("The hub is unreachable.")
    );
    assert_eq!(snapshot.connection, Connection::Offline);
    assert_eq!(snapshot.saves[0].push, SavePush::Pending);

    reducer.apply(&push(PushEvent::Failed {
        repo: repo(),
        message: "Over the storage limit.".to_string(),
        storage_limit: true,
    }));
    assert_eq!(reducer.snapshot().push.state, PushPhase::Failed);
    assert_eq!(reducer.snapshot().connection, Connection::Refused);

    *fake.0.lock().unwrap() = SetReadout {
        saves: vec![save("b", SavePush::Pushed), save("a", SavePush::Pushed)],
        ..SetReadout::default()
    };
    reducer.apply(&push(PushEvent::Pushed {
        repo: repo(),
        report: Default::default(),
    }));
    let snapshot = reducer.snapshot();
    assert_eq!(
        snapshot.push,
        PushState {
            state: PushPhase::Idle,
            pending: 0,
            message: None,
            progress: None,
        }
    );
    assert_eq!(snapshot.connection, Connection::Online);
    assert!(
        snapshot
            .saves
            .iter()
            .all(|row| row.push == SavePush::Pushed)
    );
}

#[test]
fn without_a_hub_nothing_is_pending_and_the_connection_says_so() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.set_hub(None);

    reducer.apply(&recorded());
    reducer.apply(&push(PushEvent::Started {
        repo: repo(),
        phase: Phase::Saves,
    }));

    let snapshot = reducer.snapshot();
    assert_eq!(snapshot.connection, Connection::NoHub);
    assert_eq!(snapshot.push.pending, 0);
    assert_eq!(snapshot.push.state, PushPhase::Idle);
    assert_eq!(snapshot.machine.name, None);
}

#[test]
fn a_refused_sign_in_revokes_and_stops_waiting_on_the_hub() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.set_auth(Auth {
        state: AuthState::SignedIn,
        host: Some("https://projammr.example".to_string()),
        pending: None,
    });
    reducer.apply(&recorded());

    reducer.apply(&DaemonEvent::SignedOut {
        host: "projammr.example".to_string(),
    });

    let snapshot = reducer.snapshot();
    assert_eq!(snapshot.auth.state, AuthState::Revoked);
    assert_eq!(
        snapshot.auth.host.as_deref(),
        Some("https://projammr.example")
    );
    assert_eq!(snapshot.connection, Connection::Refused);
    assert_eq!(snapshot.push.pending, 0);
    assert_eq!(
        snapshot.bar_title, "",
        "a revoked machine shows the icon alone"
    );
}

#[test]
fn a_refused_machine_name_is_a_notice_and_unnames_the_machine() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);

    reducer.apply_projammr(&ProjammrEvent::MachineRefused {
        message: "Another of your machines is called Studio.".to_string(),
    });

    assert_eq!(reducer.snapshot().machine.name, None);
    assert_eq!(
        reducer.snapshot().machine.refused.as_deref(),
        Some("Studio")
    );
    assert_eq!(reducer.snapshot().connection, Connection::Refused);

    reducer.set_hub(Some("Studio 2".to_string()));
    assert_eq!(reducer.snapshot().machine.refused, None, "named again");
    assert_eq!(
        reducer.snapshot().notices,
        ["Another of your machines is called Studio."]
    );
}

#[test]
fn notices_repeat_once_and_the_newest_are_kept() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    for n in 0..7 {
        reducer.notice(format!("n{n}"));
    }
    reducer.notice("n6".to_string());

    assert_eq!(reducer.snapshot().notices, ["n2", "n3", "n4", "n5", "n6"]);
}

#[test]
fn repos_come_in_as_tracked_and_leave_the_unreachable_state_when_found() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);

    reducer.apply(&DaemonEvent::RepoUnreachable {
        repo: PathBuf::from("/Volumes/Gone/other Project"),
        message: "No such file or directory".to_string(),
    });
    reducer.apply(&DaemonEvent::RepoTracked { repo: repo() });
    reducer.apply(&DaemonEvent::RepoBusy { repo: repo() });

    let rows = &reducer.snapshot().repos;
    assert_eq!(rows[0].name, "other Project");
    assert_eq!(
        rows[0].unreachable.as_deref(),
        Some("No such file or directory")
    );
    assert_eq!(rows[1].name, "science Project");
    assert!(rows[1].busy);

    reducer.apply(&DaemonEvent::RepoTracked {
        repo: PathBuf::from("/Volumes/Gone/other Project"),
    });
    assert_eq!(reducer.snapshot().repos[0].unreachable, None);
    assert_eq!(reducer.snapshot().repos.len(), 2);

    reducer.apply(&recorded());
    assert_eq!(reducer.snapshot().repos[0].name, "science Project");
    assert!(
        !reducer.snapshot().repos[0].busy,
        "a save recorded says the lock is free"
    );
}

#[test]
fn an_adopt_offer_stands_until_its_folder_is_tracked_or_the_set_moves_away() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    *fake.2.lock().unwrap() = FolderFacts {
        sets: (1..=8).map(|n| format!("set {n}")).collect(),
        synced_by: Some("Dropbox".to_string()),
    };
    let offer = DaemonEvent::AdoptOffer {
        folder: PathBuf::from("/Music/new Project"),
        set: PathBuf::from("/Music/new Project/new.als"),
    };

    reducer.apply(&offer);
    assert_eq!(
        reducer.snapshot().adopt_offer,
        Some(AdoptOffer {
            folder: "/Music/new Project".to_string(),
            set: "/Music/new Project/new.als".to_string(),
            name: "new Project".to_string(),
            set_count: 8,
            synced_by: Some("Dropbox".to_string()),
            projects: Vec::new(),
            project_id: None,
            projects_state: AdoptProjectsState::Loading,
            projects_error: None,
        })
    );
    reducer.apply(&DaemonEvent::RepoTracked {
        repo: PathBuf::from("/Music/new Project"),
    });
    assert_eq!(reducer.snapshot().adopt_offer, None);

    reducer.apply(&offer);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    assert_eq!(reducer.snapshot().adopt_offer, None, "another set is open");

    reducer.apply(&offer);
    reducer.clear_adopt_offer(Path::new("/Music/new Project"));
    assert_eq!(reducer.snapshot().adopt_offer, None);
}

fn project(id: i64, name: &str) -> HubProject {
    HubProject {
        id,
        name: name.to_string(),
    }
}

#[test]
fn the_projects_of_the_account_join_the_offer_and_the_last_one_chosen_stands_while_it_exists() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    let folder = Path::new("/Music/new Project");
    reducer.apply(&DaemonEvent::AdoptOffer {
        folder: folder.to_path_buf(),
        set: folder.join("new.als"),
    });

    reducer.set_offer_projects(folder, vec![project(4, "Album"), project(7, "EP")], Some(7));
    let offer = reducer.snapshot().adopt_offer.clone().unwrap();
    assert_eq!(offer.projects, [project(4, "Album"), project(7, "EP")]);
    assert_eq!(offer.project_id, Some(7));
    assert_eq!(offer.projects_state, AdoptProjectsState::Ready);
    assert_eq!(offer.projects_error, None);

    reducer.set_offer_projects(folder, vec![project(4, "Album")], Some(7));
    assert_eq!(
        reducer.snapshot().adopt_offer.as_ref().unwrap().project_id,
        None,
        "the project last chosen is gone"
    );

    reducer.set_offer_projects(
        Path::new("/Music/another Project"),
        vec![project(9, "Other")],
        Some(9),
    );
    assert_eq!(
        reducer.snapshot().adopt_offer.as_ref().unwrap().projects,
        [project(4, "Album")],
        "an offer for another folder is not this one's"
    );

    reducer.clear_adopt_offer(folder);
    reducer.set_offer_projects(folder, vec![project(4, "Album")], None);
    assert_eq!(reducer.snapshot().adopt_offer, None);
}

#[test]
fn adopt_offer_tracks_project_load_failures_and_resets_to_loading_on_refresh() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    let folder = Path::new("/Music/new Project");
    reducer.apply(&DaemonEvent::AdoptOffer {
        folder: folder.to_path_buf(),
        set: folder.join("new.als"),
    });

    let initial = reducer.snapshot().adopt_offer.clone().unwrap();
    assert_eq!(initial.projects_state, AdoptProjectsState::Loading);
    assert_eq!(initial.projects_error, None);

    // A failure for another folder is ignored.
    reducer.set_offer_projects_failed(
        Path::new("/Music/other Project"),
        "wrong folder".to_string(),
    );
    assert_eq!(
        reducer
            .snapshot()
            .adopt_offer
            .as_ref()
            .unwrap()
            .projects_state,
        AdoptProjectsState::Loading
    );

    // A failure for the active folder records failed state and error message.
    reducer.set_offer_projects_failed(folder, "hub timed out".to_string());
    let failed = reducer.snapshot().adopt_offer.clone().unwrap();
    assert_eq!(failed.projects_state, AdoptProjectsState::Failed);
    assert_eq!(failed.projects_error.as_deref(), Some("hub timed out"));
    assert!(failed.projects.is_empty());
    assert_eq!(failed.project_id, None);

    // Manual refresh resets state back to loading and clears the prior error.
    assert_eq!(reducer.reset_offer_projects(), Some(folder.to_path_buf()));
    let refreshing = reducer.snapshot().adopt_offer.clone().unwrap();
    assert_eq!(refreshing.projects_state, AdoptProjectsState::Loading);
    assert_eq!(refreshing.projects_error, None);

    // Succeeding with zero projects transitions cleanly to ready.
    reducer.set_offer_projects(folder, Vec::new(), None);
    let empty = reducer.snapshot().adopt_offer.clone().unwrap();
    assert_eq!(empty.projects_state, AdoptProjectsState::Ready);
    assert_eq!(empty.projects_error, None);
    assert!(empty.projects.is_empty());

    // Refresh with no active offer returns None.
    reducer.clear_adopt_offer(folder);
    assert_eq!(reducer.reset_offer_projects(), None);
}

#[test]
fn a_repo_row_carries_its_newest_commit_and_activity_and_a_link_once_its_project_is_known() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.set_auth(Auth {
        state: AuthState::SignedIn,
        host: Some("https://projammr.example".to_string()),
        pending: None,
    });
    reducer.apply(&DaemonEvent::RepoTracked { repo: repo() });
    assert_eq!(reducer.snapshot().repos[0].last_commit, None);
    assert_eq!(reducer.snapshot().repos[0].web_path, None);

    *fake.1.lock().unwrap() = RepoFacts {
        last_commit: Some(LastCommit {
            message: "added strings".to_string(),
            at: 5,
        }),
        last_active_at: Some(8),
        hub: Some(HubRepo {
            instance: "https://projammr.example".to_string(),
            repo_id: 3,
        }),
        hub_sets: Vec::new(),
    };
    reducer.apply(&recorded());
    let row = reducer.snapshot().repos[0].clone();
    assert_eq!(row.last_commit.unwrap().message, "added strings");
    assert_eq!(row.last_active_at, Some(8));
    assert_eq!(row.web_path, None, "its project is not known yet");
    assert!(reducer.needs_projects());

    reducer.set_repo_projects(BTreeMap::from([(3, 11)]));
    assert_eq!(
        reducer.snapshot().repos[0].web_path.as_deref(),
        Some("/project/11/repo/3")
    );
    assert!(!reducer.needs_projects());
}

#[test]
fn a_repo_bound_on_another_instance_has_no_link_and_asks_for_no_projects() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.set_auth(Auth {
        state: AuthState::SignedIn,
        host: Some("https://projammr.example".to_string()),
        pending: None,
    });
    *fake.1.lock().unwrap() = RepoFacts {
        hub: Some(HubRepo {
            instance: "https://other.example".to_string(),
            repo_id: 3,
        }),
        ..RepoFacts::default()
    };
    reducer.apply(&DaemonEvent::RepoTracked { repo: repo() });
    reducer.set_repo_projects(BTreeMap::from([(3, 11)]));

    assert_eq!(reducer.snapshot().repos[0].web_path, None);
    assert!(!reducer.needs_projects());
}

#[test]
fn failed_bind_is_recorded_on_repo_row_and_cleared_when_repo_binds() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.set_auth(Auth {
        state: AuthState::SignedIn,
        host: Some("https://projammr.example".to_string()),
        pending: None,
    });
    reducer.apply(&DaemonEvent::RepoTracked { repo: repo() });
    assert!(!reducer.snapshot().repos[0].bound);
    assert_eq!(reducer.snapshot().repos[0].failed_bind, None);

    reducer.record_failed_bind(&repo(), "Summer EP".to_string(), "offline".to_string());
    assert!(!reducer.snapshot().repos[0].bound);
    assert_eq!(
        reducer.snapshot().repos[0].failed_bind,
        Some(crate::snapshot::FailedBind {
            project: "Summer EP".to_string(),
            message: "offline".to_string(),
        })
    );

    *fake.1.lock().unwrap() = RepoFacts {
        hub: Some(HubRepo {
            instance: "https://projammr.example".to_string(),
            repo_id: 9,
        }),
        ..RepoFacts::default()
    };
    reducer.repo_bound(&repo());
    assert!(reducer.snapshot().repos[0].bound);
    assert_eq!(reducer.snapshot().repos[0].failed_bind, None);
}

#[test]
fn remove_repo_and_relocate_repo_update_snapshot_rows() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    let old = PathBuf::from("/Volumes/SSD/Old Project");
    let moved = PathBuf::from("/Volumes/SSD2/Moved Project");

    reducer.apply(&DaemonEvent::RepoUnreachable {
        repo: old.clone(),
        message: "No such file or directory".to_string(),
    });
    assert_eq!(reducer.snapshot().repos.len(), 1);
    assert!(reducer.snapshot().repos[0].unreachable.is_some());

    reducer.relocate_repo(&old, &moved);
    assert_eq!(reducer.snapshot().repos.len(), 1);
    assert_eq!(
        reducer.snapshot().repos[0].path,
        moved.display().to_string()
    );
    assert_eq!(reducer.snapshot().repos[0].name, "Moved Project");
    assert_eq!(reducer.snapshot().repos[0].unreachable, None);

    reducer.remove_repo(&moved);
    assert!(reducer.snapshot().repos.is_empty());
}

#[test]
fn a_restore_link_waits_in_the_snapshot_until_it_is_let_go() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    assert_eq!(reducer.snapshot().pending_restore, None);

    reducer.set_pending_restore(Some(PendingRestore::link(41)));
    assert_eq!(
        reducer.snapshot().pending_restore,
        Some(PendingRestore::link(41))
    );
    reducer.set_pending_restore(None);
    assert_eq!(reducer.snapshot().pending_restore, None);
}

fn live_is_installed_with_its_script_at(path: &str) -> ScriptFacts {
    ScriptFacts {
        live_found: true,
        installed: true,
        path: Some(path.to_string()),
    }
}

#[test]
fn the_script_connects_and_goes_back_to_what_is_installed() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    let folder = "/Music/Ableton/User Library/Remote Scripts/dit";
    reducer.set_script(live_is_installed_with_its_script_at(folder));
    assert_eq!(reducer.snapshot().script.state, ScriptPhase::Installed);

    reducer.apply(&DaemonEvent::Script(ScriptEvent::Connected {
        live: "12.4.6".to_string(),
        script: "1".to_string(),
    }));
    assert_eq!(
        reducer.snapshot().script,
        ScriptState {
            state: ScriptPhase::Connected,
            live: Some("12.4.6".to_string()),
            path: Some(folder.to_string()),
        }
    );

    reducer.apply(&DaemonEvent::Script(ScriptEvent::Disconnected));
    assert_eq!(
        reducer.snapshot().script,
        ScriptState {
            state: ScriptPhase::Installed,
            live: None,
            path: Some(folder.to_string()),
        }
    );

    reducer.set_script(ScriptFacts {
        live_found: true,
        installed: false,
        path: None,
    });
    assert_eq!(
        reducer.snapshot().script,
        ScriptState {
            state: ScriptPhase::NotInstalled,
            live: None,
            path: None,
        }
    );
}

#[test]
fn a_connected_script_stays_connected_when_the_machines_facts_are_read_again() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::Script(ScriptEvent::Connected {
        live: "12.4.6".to_string(),
        script: "1".to_string(),
    }));

    reducer.set_script(live_is_installed_with_its_script_at("/Scripts/dit"));

    assert_eq!(reducer.snapshot().script.state, ScriptPhase::Connected);
    assert_eq!(reducer.snapshot().script.live.as_deref(), Some("12.4.6"));
    assert_eq!(
        reducer.snapshot().script.path.as_deref(),
        Some("/Scripts/dit")
    );
}

#[test]
fn with_no_live_the_script_has_nowhere_to_go() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);

    reducer.set_script(ScriptFacts {
        live_found: false,
        installed: false,
        path: None,
    });

    assert_eq!(
        reducer.snapshot().script,
        ScriptState {
            state: ScriptPhase::LiveNotFound,
            live: None,
            path: None,
        }
    );
    // Live found again, with the script left in place from before.
    reducer.set_script(live_is_installed_with_its_script_at("/Scripts/dit"));
    assert_eq!(reducer.snapshot().script.state, ScriptPhase::Installed);
}

#[test]
fn a_checkpoint_commit_wants_a_push_and_rereads_the_set() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    *fake.0.lock().unwrap() = SetReadout {
        last_commit: Some(head("Checkpoint", SavePush::Pending)),
        ..SetReadout::default()
    };

    reducer.apply(&DaemonEvent::Committed {
        repo: repo(),
        set_id: "a1b2c3d4".to_string(),
        branch: "main".to_string(),
        commit: ObjectId::of(ObjectKind::Commit, b"c"),
        kind: CommitKind::Checkpoint,
        message: "Checkpoint".to_string(),
    });

    assert_eq!(
        reducer.snapshot().last_commit.as_ref().unwrap().message,
        "Checkpoint"
    );
    assert_eq!(reducer.snapshot().push.pending, 1);
}

#[test]
fn the_bar_goes_quiet_when_live_stops() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    assert_eq!(reducer.snapshot().bar_title, "science123");

    reducer.apply(&DaemonEvent::LiveRunning(false));
    assert_eq!(reducer.snapshot().bar_title, "");
    assert!(!reducer.snapshot().live);
}

fn head(message: &str, push: SavePush) -> HeadCommit {
    HeadCommit {
        message: message.to_string(),
        at: 5,
        push,
    }
}

fn meta_with(tracks: &[(&str, &[&str])]) -> SetMeta {
    SetMeta {
        structure: Some(dit_core::SetStructure {
            tracks: tracks
                .iter()
                .map(|(name, devices)| StructureTrack {
                    kind: TrackKind::Midi,
                    name: name.to_string(),
                    devices: devices.iter().map(|device| device.to_string()).collect(),
                    id: None,
                    group_id: None,
                    color: None,
                })
                .collect(),
            clips: None,
            scenes: None,
            plugins: None,
            truncated: None,
        }),
        ..SetMeta::default()
    }
}

#[test]
fn the_readouts_changes_since_the_head_reach_the_snapshot_with_the_head_commits_push_dot() {
    let fake = Arc::new(Fake::default());
    let before = meta_with(&[("Bass", &["Operator"])]);
    let after = meta_with(&[("Bass", &["Operator", "EQ Eight"])]);
    *fake.0.lock().unwrap() = SetReadout {
        saves: vec![SaveRow {
            meta: Some(after.clone()),
            ..save("b", SavePush::Pending)
        }],
        last_commit: Some(head("added strings", SavePush::Pending)),
        head_meta: Some(before.clone()),
        latest_meta: Some(after.clone()),
        clauses: vec![Clause {
            kind: dit_core::ClauseKind::Devices,
            text: "+EQ Eight on Bass".to_string(),
        }],
        tracks_changed: vec!["Bass".to_string()],
        ..SetReadout::default()
    };
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));

    let snapshot = reducer.snapshot();
    assert_eq!(snapshot.head_meta, Some(before));
    assert_eq!(snapshot.latest_meta, Some(after.clone()));
    assert_eq!(snapshot.saves[0].meta, Some(after));
    assert_eq!(snapshot.clauses[0].text, "+EQ Eight on Bass");
    assert_eq!(snapshot.tracks_changed, ["Bass"]);
    assert!(!snapshot.first_commit);
    assert_eq!(
        snapshot.last_commit.as_ref().unwrap().push,
        SavePush::Pending
    );

    // A push in flight marks what waits for it, the commit included.
    reducer.apply(&push(PushEvent::Started {
        repo: repo(),
        phase: Phase::Commits,
    }));
    let snapshot = reducer.snapshot();
    assert_eq!(snapshot.saves[0].push, SavePush::Pushing);
    assert_eq!(
        snapshot.last_commit.as_ref().unwrap().push,
        SavePush::Pushing
    );
}

fn track(id: i64, name: &str, group_id: Option<i64>) -> ScriptTrack {
    ScriptTrack {
        id,
        name: name.to_string(),
        color: Some(3),
        kind: "midi".to_string(),
        group_id,
        devices: vec![dit_daemon::script::ScriptDevice {
            name: "EQ Eight".to_string(),
            kind: "live".to_string(),
            class_name: Some("Eq8".to_string()),
        }],
    }
}

fn script(message: ScriptMessage) -> DaemonEvent {
    DaemonEvent::Script(ScriptEvent::Message(message))
}

#[test]
fn the_scripts_tracks_are_live_tracks_while_the_script_names_the_open_set() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    assert_eq!(reducer.snapshot().live_tracks, None);

    reducer.apply(&script(ScriptMessage::Tracks {
        tracks: vec![track(7, "Bass", Some(3))],
    }));
    let live = reducer.snapshot().live_tracks.clone().unwrap();
    assert_eq!(live.len(), 1);
    assert_eq!(live[0].name, "Bass");
    assert_eq!(live[0].devices, ["EQ Eight"]);
    assert_eq!(live[0].id, Some(7));
    assert_eq!(live[0].group_id, Some(3));
    assert_eq!(live[0].kind, TrackKind::Midi);
    assert_eq!(
        live[0].color.as_deref(),
        Some("#ff94a6"),
        "the palette's colour"
    );

    // The same document said again keeps them; another document, or none, lets them go.
    let said = |path: Option<&str>| {
        script(ScriptMessage::Document {
            path: path.map(str::to_string),
            at: 1,
        })
    };
    reducer.apply(&said(Some("/Music/science Project/science123.als")));
    assert!(reducer.snapshot().live_tracks.is_none(), "a first document");
    reducer.apply(&script(ScriptMessage::Tracks {
        tracks: vec![track(7, "Bass", None)],
    }));
    reducer.apply(&said(Some("/Music/science Project/science123.als")));
    assert!(reducer.snapshot().live_tracks.is_some());
    reducer.apply(&said(Some("/Music/other Project/other.als")));
    assert!(reducer.snapshot().live_tracks.is_none());

    reducer.apply(&script(ScriptMessage::Tracks {
        tracks: vec![track(1, "Kick", None)],
    }));
    reducer.apply(&script(ScriptMessage::Closed));
    assert!(reducer.snapshot().live_tracks.is_none());
}

#[test]
fn live_tracks_are_not_shown_for_a_set_the_script_did_not_name() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(OpenSetInfo {
        signal: Signal::Title,
        ..open_info()
    })));
    reducer.apply(&script(ScriptMessage::Tracks {
        tracks: vec![track(7, "Bass", None)],
    }));
    assert_eq!(reducer.snapshot().live_tracks, None);

    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    assert!(reducer.snapshot().live_tracks.is_some());
    reducer.apply(&DaemonEvent::Script(ScriptEvent::Disconnected));
    assert_eq!(reducer.snapshot().live_tracks, None);
}

#[test]
fn a_draft_is_kept_for_its_set_until_it_is_emptied() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    let path = set_path();
    reducer.set_draft(path.clone(), "tightened the kick".to_string());
    assert_eq!(reducer.snapshot().draft, "", "no set is open yet");

    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    assert_eq!(reducer.snapshot().draft, "tightened the kick");

    reducer.set_draft(path.clone(), "tightened the kick, more air".to_string());
    assert_eq!(reducer.snapshot().draft, "tightened the kick, more air");
    reducer.set_draft(
        "/Music/other Project/other.als".to_string(),
        "x".to_string(),
    );
    assert_eq!(reducer.snapshot().draft, "tightened the kick, more air");

    reducer.set_draft(path, String::new());
    assert_eq!(reducer.snapshot().draft, "");
}

#[test]
fn an_external_commit_clears_the_open_sets_draft() {
    let fake = Arc::new(Fake::default());
    *fake.0.lock().unwrap() = SetReadout {
        saves: vec![save("s1", SavePush::Pending)],
        last_commit: Some(head("earlier", SavePush::Pushed)),
        ..SetReadout::default()
    };
    let mut reducer = reducer_with(&fake);
    let path = set_path();
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    reducer.set_draft(path.clone(), "stale draft".to_string());
    assert_eq!(reducer.snapshot().draft, "stale draft");

    // External CLI commit advances the head commit and clears pending saves.
    *fake.0.lock().unwrap() = SetReadout {
        saves: Vec::new(),
        last_commit: Some(head("cli commit", SavePush::Pending)),
        ..SetReadout::default()
    };
    reducer.refresh();
    assert_eq!(reducer.snapshot().draft, "");

    // A daemon commit event also clears the open set's draft.
    reducer.set_draft(path.clone(), "another draft".to_string());
    reducer.apply(&DaemonEvent::Committed {
        repo: repo(),
        set_id: "a1b2c3d4".to_string(),
        branch: "main".to_string(),
        commit: ObjectId::of(ObjectKind::Commit, b"c"),
        kind: CommitKind::Checkpoint,
        message: "checkpoint".to_string(),
    });
    assert_eq!(reducer.snapshot().draft, "");

    // Clearing drafts by repo folder removes drafts for non-open sets in that folder too.
    reducer.set_draft(path, "in repo".to_string());
    reducer.clear_drafts_in(&repo());
    assert_eq!(reducer.snapshot().draft, "");
}

fn session(id: i64, has_track: bool, choices: &[(&str, &str)]) -> HubSet {
    HubSet {
        path: set_path(),
        session_id: id,
        project_id: 4,
        artwork: Some(Artwork {
            asset_path: "images/cover.webp".to_string(),
            accent_hue: Some(262.5),
            accent_chroma: None,
        }),
        has_track,
        track: has_track.then(|| OpenTrack {
            id: 12,
            title: "science".to_string(),
        }),
        choices: choices
            .iter()
            .map(|(label, track)| TrackChoice {
                label: label.to_string(),
                track: track.to_string(),
            })
            .collect(),
    }
}

fn opened_session(first_commit: bool) -> (Arc<Fake>, Reducer) {
    let fake = Arc::new(Fake::default());
    *fake.0.lock().unwrap() = SetReadout {
        first_commit,
        session_id: Some(812),
        ..SetReadout::default()
    };
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    (fake, reducer)
}

#[test]
fn what_the_hub_says_of_the_session_gives_the_set_its_cover_and_its_page() {
    let (_, mut reducer) = opened_session(false);
    assert_eq!(reducer.snapshot().artwork, None);
    assert_eq!(reducer.snapshot().open.as_ref().unwrap().web_path, None);
    assert_eq!(reducer.snapshot().open.as_ref().unwrap().track, None);
    assert_eq!(
        reducer.hub_target().map(|target| target.session_id),
        Some(812)
    );

    reducer.set_hub_set(session(812, true, &[]));

    let snapshot = reducer.snapshot();
    assert_eq!(
        snapshot.artwork.as_ref().unwrap().asset_path,
        "images/cover.webp"
    );
    assert_eq!(
        snapshot.open.as_ref().unwrap().web_path.as_deref(),
        Some("/project/4/track/12?studio=overview&session=812")
    );
    assert_eq!(
        snapshot.open.as_ref().unwrap().track,
        Some(OpenTrack {
            id: 12,
            title: "science".to_string()
        })
    );
    assert_eq!(snapshot.track_proposal, None, "the session has a track");
}

#[test]
fn a_session_without_a_track_proposes_one_even_after_the_first_commit() {
    let (fake, mut reducer) = opened_session(true);
    reducer.set_hub_set(session(812, false, &[("science", "12"), ("Canopy", "31")]));

    let proposal = reducer.snapshot().track_proposal.clone().unwrap();
    assert_eq!(proposal.new_track, "science");
    assert_eq!(proposal.choices.len(), 2);
    assert_eq!(proposal.choices[0].track, "12");
    assert_eq!(
        reducer
            .snapshot()
            .open
            .as_ref()
            .unwrap()
            .web_path
            .as_deref(),
        Some("/project/4/session/812")
    );

    // The first commit is made: track assignment remains reachable until the session has a track.
    *fake.0.lock().unwrap() = SetReadout {
        first_commit: false,
        session_id: Some(812),
        ..SetReadout::default()
    };
    reducer.refresh();
    assert!(reducer.snapshot().track_proposal.is_some());

    reducer.set_hub_set(session(812, true, &[]));
    assert_eq!(reducer.snapshot().track_proposal, None);
}

#[test]
fn facts_of_another_session_or_another_set_or_without_a_sign_in_show_nothing() {
    let (_, mut reducer) = opened_session(true);
    reducer.set_hub_set(session(900, false, &[]));
    assert_eq!(reducer.snapshot().artwork, None);
    assert_eq!(reducer.snapshot().track_proposal, None);

    reducer.set_hub_set(HubSet {
        path: "/Music/other Project/other.als".to_string(),
        ..session(812, false, &[])
    });
    assert_eq!(reducer.snapshot().track_proposal, None);

    reducer.set_hub_set(session(812, false, &[]));
    assert!(reducer.snapshot().track_proposal.is_some());
    reducer.set_hub(None);
    assert_eq!(reducer.snapshot().track_proposal, None);
    assert_eq!(reducer.snapshot().artwork, None);
    assert_eq!(reducer.hub_target(), None);
}

#[test]
fn a_set_the_hub_has_not_adopted_has_nothing_to_ask() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    assert_eq!(reducer.hub_target(), None);
}

#[test]
fn a_new_track_is_titled_by_the_folder_without_project_or_by_the_set() {
    assert_eq!(
        new_track_title(Some("/Music/science Project"), "science123"),
        "science"
    );
    assert_eq!(
        new_track_title(Some("/Music/Canopy"), "canopy v2"),
        "Canopy"
    );
    assert_eq!(
        new_track_title(Some("/Music/ Project"), "science123"),
        "science123"
    );
    assert_eq!(new_track_title(None, "science123"), "science123");
}

#[test]
fn a_folder_chosen_to_track_becomes_the_adopt_offer() {
    let fake = Arc::new(Fake::default());
    *fake.2.lock().unwrap() = FolderFacts {
        sets: vec!["old".to_string(), "old 2".to_string(), "old 3".to_string()],
        synced_by: Some("Dropbox".to_string()),
    };
    let mut reducer = reducer_with(&fake);

    reducer.offer(
        Path::new("/Music/old Project"),
        Path::new("/Music/old Project/old.als"),
    );

    let offer = reducer.snapshot().adopt_offer.clone().unwrap();
    assert_eq!(offer.name, "old Project");
    assert_eq!(offer.set, "/Music/old Project/old.als");
    assert_eq!(offer.set_count, 3);
    assert_eq!(offer.synced_by.as_deref(), Some("Dropbox"));
    assert_eq!(offer.projects, []);
}

fn adopt_save(repo: &Path, file: &str) -> DaemonEvent {
    DaemonEvent::SaveRecorded {
        repo: repo.to_path_buf(),
        set_id: "a1b2c3d4".to_string(),
        branch: "main".to_string(),
        file: file.to_string(),
        save: ObjectId::of(ObjectKind::Save, file.as_bytes()),
        at: 1,
        unreadable: false,
        origin: Origin::Adopt,
    }
}

fn adopting_three_sets() -> (Reducer, PathBuf) {
    let fake = Arc::new(Fake::default());
    *fake.2.lock().unwrap() = FolderFacts {
        sets: vec![
            "new".to_string(),
            "new 2".to_string(),
            "new remix".to_string(),
        ],
        synced_by: None,
    };
    let mut reducer = reducer_with(&fake);
    let tracked = PathBuf::from("/private/Music/new Project");
    reducer.begin_adopting(Path::new("/Music/new Project"), tracked.clone());
    (reducer, tracked)
}

fn states(reducer: &Reducer) -> Vec<(String, AdoptingState)> {
    reducer
        .snapshot()
        .adopting
        .as_ref()
        .unwrap()
        .sets
        .iter()
        .map(|set| (set.name.clone(), set.state))
        .collect()
}

#[test]
fn an_adopted_folder_lists_its_sets_as_saving_until_each_first_save_lands() {
    let (mut reducer, tracked) = adopting_three_sets();
    let adopting = reducer.snapshot().adopting.clone().unwrap();
    assert_eq!(adopting.folder, "/Music/new Project");
    assert_eq!(adopting.name, "new Project");
    assert_eq!(adopting.set_count, 3);
    assert!(
        states(&reducer)
            .iter()
            .all(|(_, s)| *s == AdoptingState::Saving)
    );

    reducer.apply(&adopt_save(&tracked, "new 2.als"));
    assert_eq!(
        states(&reducer),
        [
            ("new".to_string(), AdoptingState::Saving),
            ("new 2".to_string(), AdoptingState::Saved),
            ("new remix".to_string(), AdoptingState::Saving),
        ]
    );

    reducer.apply(&adopt_save(&tracked, "new.als"));
    reducer.apply(&adopt_save(&tracked, "new remix.als"));
    assert_eq!(
        reducer.snapshot().adopting,
        None,
        "the list goes when every set has landed"
    );
}

#[test]
fn saves_of_other_repos_and_other_origins_do_not_move_the_adopting_list() {
    let (mut reducer, tracked) = adopting_three_sets();

    reducer.apply(&adopt_save(Path::new("/Music/other Project"), "new.als"));
    reducer.apply(&recorded_in(tracked.clone()));

    assert!(
        states(&reducer)
            .iter()
            .all(|(_, s)| *s == AdoptingState::Saving)
    );
}

#[test]
fn a_set_the_listing_did_not_know_is_added_as_saved_and_a_repeat_is_not_counted_twice() {
    let (mut reducer, tracked) = adopting_three_sets();

    reducer.apply(&adopt_save(&tracked, "found later.als"));
    reducer.apply(&adopt_save(&tracked, "found later.als"));

    let states = states(&reducer);
    assert_eq!(states.len(), 4);
    assert_eq!(
        states.last(),
        Some(&("found later".to_string(), AdoptingState::Saved))
    );
    assert!(reducer.snapshot().adopting.is_some());
}

#[test]
fn the_daemon_being_done_ends_the_list_whatever_has_not_landed() {
    let (mut reducer, tracked) = adopting_three_sets();
    reducer.apply(&adopt_save(&tracked, "new.als"));

    reducer.finish_adopting(Path::new("/some/other/folder"));
    assert!(reducer.snapshot().adopting.is_some());
    reducer.finish_adopting(&tracked);

    assert_eq!(reducer.snapshot().adopting, None);
    // Late saves of that folder change nothing.
    reducer.apply(&adopt_save(&tracked, "new 2.als"));
    assert_eq!(reducer.snapshot().adopting, None);
}

fn repo_at(path: &str) -> PathBuf {
    PathBuf::from(path)
}

fn started(repo: &Path) -> DaemonEvent {
    push(PushEvent::Started {
        repo: repo.to_path_buf(),
        phase: Phase::Saves,
    })
}

fn finished(repo: &Path) -> DaemonEvent {
    push(PushEvent::Pushed {
        repo: repo.to_path_buf(),
        report: Default::default(),
    })
}

#[test]
fn push_progress_counts_the_repos_of_a_burst_that_have_finished() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    let (a, b) = (repo_at("/Music/a"), repo_at("/Music/b"));
    assert_eq!(reducer.snapshot().push.progress, None);

    reducer.apply(&recorded_in(a.clone()));
    reducer.apply(&recorded_in(b.clone()));
    assert_eq!(
        reducer.snapshot().push.progress,
        None,
        "nothing is pushing while the repos wait their turn"
    );

    reducer.apply(&started(&a));
    assert_eq!(
        reducer.snapshot().push.progress,
        Some(PushProgress { done: 0, total: 2 })
    );
    reducer.apply(&finished(&a));
    reducer.apply(&started(&b));
    assert_eq!(
        reducer.snapshot().push.progress,
        Some(PushProgress { done: 1, total: 2 })
    );

    reducer.apply(&finished(&b));
    assert_eq!(reducer.snapshot().push.progress, None);
    // The next burst starts again from nothing.
    reducer.apply(&recorded_in(a.clone()));
    reducer.apply(&started(&a));
    assert_eq!(
        reducer.snapshot().push.progress,
        Some(PushProgress { done: 0, total: 1 })
    );
}

#[test]
fn a_repo_that_stops_for_a_reason_of_its_own_counts_as_done_for_the_arc() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    let (a, b) = (repo_at("/Music/a"), repo_at("/Music/b"));
    reducer.apply(&recorded_in(a.clone()));
    reducer.apply(&recorded_in(b.clone()));
    reducer.apply(&started(&a));
    reducer.apply(&push(PushEvent::Failed {
        repo: a.clone(),
        message: "Over the storage limit.".to_string(),
        storage_limit: true,
    }));
    reducer.apply(&started(&b));

    assert_eq!(
        reducer.snapshot().push.progress,
        Some(PushProgress { done: 1, total: 2 })
    );
}

#[test]
fn a_render_card_carries_what_the_daemon_says_of_why_it_was_offered() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    let mut card = render(1, RenderState::Proposed, &[("/Music/x.wav", 10)]);
    card.bounced_after_ms = Some(240_000);
    card.reason_kinds = dit_projammr::daemon::renders::score::ReasonKinds {
        named: true,
        in_folder: false,
        near_save: true,
    };

    reducer.apply_projammr(&ProjammrEvent::Render(card.clone()));

    let shown = &reducer.snapshot().renders[0];
    assert_eq!(shown.render.bounced_after_ms, Some(240_000));
    assert_eq!(shown.render.reason_kinds, card.reason_kinds);
}

fn render(id: u64, state: RenderState, files: &[(&str, u64)]) -> RenderEvent {
    RenderEvent {
        id,
        name: "science123 v4".to_string(),
        state,
        files: files
            .iter()
            .map(|(path, size)| dit_projammr::daemon::renders::RenderFile {
                path: PathBuf::from(path),
                size: *size,
            })
            .collect(),
        batch: None,
        uploaded_file: None,
        pair_note: None,
        progress: None,
        score: Some(0.8),
        reasons: vec!["Named like \u{201c}science123\u{201d}".to_string()],
        bounced_after_ms: None,
        reason_kinds: Default::default(),
        session_id: Some(812),
        message: None,
    }
}

fn wav(id: u64, state: RenderState) -> RenderEvent {
    render(id, state, &[("/Music/out/science123 v4.wav", 40)])
}

fn cards(reducer: &Reducer) -> Vec<(u64, RenderState)> {
    reducer
        .snapshot()
        .renders
        .iter()
        .map(|card| (card.render.id, card.render.state))
        .collect()
}

#[test]
fn a_render_takes_its_place_by_id_through_every_state() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    assert!(reducer.snapshot().renders.is_empty());

    let states = [
        RenderState::Waiting,
        RenderState::Proposed,
        RenderState::Uploading,
        RenderState::QueuedOffline,
        RenderState::OverLimit,
        RenderState::Added,
    ];
    for state in states {
        let mut event = wav(7, state);
        if state == RenderState::Uploading {
            event.progress = Some(dit_projammr::daemon::renders::RenderProgress {
                sent: 10,
                total: 40,
            });
        }
        reducer.apply_projammr(&ProjammrEvent::Render(event));
        assert_eq!(cards(&reducer), [(7, state)], "{state:?}");
    }
    // The card carries what the daemon said of it, flattened.
    let card = &reducer.snapshot().renders[0];
    assert_eq!(
        card.render.reasons,
        ["Named like \u{201c}science123\u{201d}"]
    );

    reducer.apply_projammr(&ProjammrEvent::Render(wav(8, RenderState::Proposed)));
    assert_eq!(
        cards(&reducer),
        [(7, RenderState::Added), (8, RenderState::Proposed)],
        "a new render joins after the ones there are"
    );
}

#[test]
fn a_rejected_render_has_no_card() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.apply_projammr(&ProjammrEvent::Render(wav(1, RenderState::Proposed)));
    reducer.apply_projammr(&ProjammrEvent::Render(wav(2, RenderState::Proposed)));

    reducer.apply_projammr(&ProjammrEvent::Render(wav(1, RenderState::Rejected)));

    assert_eq!(cards(&reducer), [(2, RenderState::Proposed)]);
    reducer.apply_projammr(&ProjammrEvent::Render(wav(9, RenderState::Rejected)));
    assert_eq!(cards(&reducer), [(2, RenderState::Proposed)]);
}

#[test]
fn renders_added_before_this_run_are_not_cards_and_those_added_during_it_are_the_newest_three() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.set_renders(vec![
        wav(1, RenderState::Added),
        wav(2, RenderState::Proposed),
        wav(3, RenderState::Rejected),
        wav(4, RenderState::Waiting),
    ]);
    assert_eq!(
        cards(&reducer),
        [(2, RenderState::Proposed), (4, RenderState::Waiting)]
    );

    for id in [10, 11, 12, 13] {
        reducer.apply_projammr(&ProjammrEvent::Render(wav(id, RenderState::Added)));
    }
    assert_eq!(
        cards(&reducer),
        [
            (2, RenderState::Proposed),
            (4, RenderState::Waiting),
            (11, RenderState::Added),
            (12, RenderState::Added),
            (13, RenderState::Added),
        ]
    );
    // The engine's whole list again (a hub attached again): what was added this run is still shown.
    reducer.set_renders(vec![
        wav(1, RenderState::Added),
        wav(12, RenderState::Added),
        wav(13, RenderState::Added),
    ]);
    assert_eq!(
        cards(&reducer),
        [(12, RenderState::Added), (13, RenderState::Added)]
    );
    reducer.set_renders(Vec::new());
    assert!(reducer.snapshot().renders.is_empty());
}

#[test]
fn the_bar_shows_the_note_for_renders_that_wait_for_a_decision_and_for_no_others() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    assert!(!reducer.snapshot().bar_title.contains('\u{266a}'));

    reducer.apply_projammr(&ProjammrEvent::Render(wav(1, RenderState::Waiting)));
    assert!(!reducer.snapshot().bar_title.contains('\u{266a}'), "held");
    reducer.apply_projammr(&ProjammrEvent::Render(wav(1, RenderState::Proposed)));
    assert!(
        reducer.snapshot().bar_title.contains('\u{266a}'),
        "proposed"
    );
    reducer.apply_projammr(&ProjammrEvent::Render(wav(1, RenderState::Uploading)));
    assert!(!reducer.snapshot().bar_title.contains('\u{266a}'), "taken");
    reducer.apply_projammr(&ProjammrEvent::Render(wav(1, RenderState::OverLimit)));
    assert!(
        reducer.snapshot().bar_title.contains('\u{266a}'),
        "over limit"
    );
}

fn hub_set(instance: &str, session_id: i64, name: &str) -> HubSetRef {
    HubSetRef {
        instance: instance.to_string(),
        session_id,
        name: name.to_string(),
    }
}

#[test]
fn a_card_names_its_set_and_offers_the_other_sets_of_its_repo_on_this_instance() {
    const HUB: &str = "https://projammr.example";
    let fake = Arc::new(Fake::default());
    *fake.1.lock().unwrap() = RepoFacts {
        hub_sets: vec![
            hub_set(HUB, 813, "remix"),
            hub_set(HUB, 812, "science123"),
            hub_set("https://other.example", 900, "elsewhere"),
        ],
        ..RepoFacts::default()
    };
    let mut reducer = reducer_with(&fake);
    reducer.set_auth(Auth {
        state: AuthState::SignedIn,
        host: Some(HUB.to_string()),
        pending: None,
    });
    reducer.apply(&DaemonEvent::RepoTracked { repo: repo() });
    let sets = |reducer: &Reducer| {
        let card = &reducer.snapshot().renders[0];
        (
            card.set.clone(),
            card.other_sets
                .iter()
                .map(|set| (set.session_id, set.name.clone()))
                .collect::<Vec<_>>(),
        )
    };

    reducer.apply_projammr(&ProjammrEvent::Render(wav(1, RenderState::Proposed)));
    assert_eq!(
        sets(&reducer),
        (
            Some("science123".to_string()),
            vec![(813, "remix".to_string())]
        )
    );

    // A render with no session of its own can be added to any set of the account's repos.
    let mut unmatched = wav(1, RenderState::Proposed);
    unmatched.session_id = None;
    reducer.apply_projammr(&ProjammrEvent::Render(unmatched));
    assert_eq!(
        sets(&reducer),
        (
            None,
            vec![(813, "remix".to_string()), (812, "science123".to_string())]
        )
    );

    // A session that is not one of this repo's does not name itself either.
    let mut stranger = wav(1, RenderState::Proposed);
    stranger.session_id = Some(999);
    reducer.apply_projammr(&ProjammrEvent::Render(stranger));
    assert_eq!(sets(&reducer).0, None);
}

#[test]
fn a_cards_length_is_read_once_for_the_file_it_shows_and_not_while_held() {
    let fake = Arc::new(Fake::default());
    fake.3
        .lock()
        .unwrap()
        .0
        .insert(PathBuf::from("/Music/out/Mix.wav"), 222_000);
    let mut reducer = reducer_with(&fake);
    let pair = render(
        3,
        RenderState::Waiting,
        &[("/Music/out/Mix.mp3", 10), ("/Music/out/Mix.wav", 90)],
    );

    reducer.apply_projammr(&ProjammrEvent::Render(pair.clone()));
    assert_eq!(fake.3.lock().unwrap().1, 0, "held renders are not read");
    assert_eq!(reducer.snapshot().renders[0].duration_ms, None);

    let mut proposed = pair.clone();
    proposed.state = RenderState::Proposed;
    reducer.apply_projammr(&ProjammrEvent::Render(proposed.clone()));
    assert_eq!(reducer.snapshot().renders[0].duration_ms, Some(222_000));
    proposed.state = RenderState::Uploading;
    proposed.uploaded_file = Some(1);
    reducer.apply_projammr(&ProjammrEvent::Render(proposed));
    assert_eq!(fake.3.lock().unwrap().1, 1, "the same file is read once");
    assert_eq!(reducer.snapshot().renders[0].duration_ms, Some(222_000));
}

#[test]
fn restore_state_follows_the_link_it_belongs_to() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    assert_eq!(reducer.snapshot().restore, RestoreState::Idle);

    reducer.set_pending_restore(Some(PendingRestore::link(41)));
    reducer.set_restore(RestoreState::Fetching { objects: 3 });
    // The same link arriving again leaves a restore in progress as it is.
    reducer.set_pending_restore(Some(PendingRestore::link(41)));
    assert_eq!(
        reducer.snapshot().restore,
        RestoreState::Fetching { objects: 3 }
    );
    // Another commit is another restore.
    reducer.set_pending_restore(Some(PendingRestore::link(42)));
    assert_eq!(reducer.snapshot().restore, RestoreState::Idle);

    reducer.set_restore(RestoreState::Failed {
        message: "no".to_string(),
        suggestion: None,
        existing: None,
        existing_open_in_daw: false,
    });
    reducer.set_pending_restore(None);
    assert_eq!(reducer.snapshot().restore, RestoreState::Idle);
    assert_eq!(reducer.snapshot().pending_restore, None);
}

#[test]
fn restore_failed_existing_open_in_daw_derives_from_canonical_open_set_path() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("science @restore-a1b2.als");
    std::fs::write(&file, b"set").unwrap();

    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.set_pending_restore(Some(PendingRestore::link(41)));
    reducer.apply(&DaemonEvent::LiveRunning(true));
    reducer.apply(&DaemonEvent::OpenSet(Some(OpenSetInfo {
        path: file.clone(),
        repo: None,
        set_id: None,
        branch: None,
        signal: Signal::Script,
        untracked: None,
    })));
    reducer.set_restore(RestoreState::Failed {
        message: "exists".to_string(),
        suggestion: Some("restore-a1b2-2".to_string()),
        existing: Some(file.display().to_string()),
        existing_open_in_daw: false,
    });
    assert!(matches!(
        reducer.snapshot().restore,
        RestoreState::Failed {
            existing_open_in_daw: true,
            ..
        }
    ));

    reducer.apply(&DaemonEvent::LiveRunning(false));
    assert!(matches!(
        reducer.snapshot().restore,
        RestoreState::Failed {
            existing_open_in_daw: false,
            ..
        }
    ));
}

#[test]
fn what_the_hub_says_of_a_commit_fills_only_the_restore_it_was_asked_for() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.set_pending_restore(Some(PendingRestore::link(41)));

    reducer.fill_pending_restore(40, |pending| pending.problem = Some("stale".to_string()));
    assert_eq!(
        reducer.snapshot().pending_restore,
        Some(PendingRestore::link(41))
    );

    reducer.fill_pending_restore(41, |pending| {
        pending.message = Some("added strings".to_string());
        pending.set = Some("science123".to_string());
        pending.branch = Some("restore-a1b2c3d".to_string());
    });
    let pending = reducer.snapshot().pending_restore.clone().unwrap();
    assert_eq!(pending.message.as_deref(), Some("added strings"));
    assert_eq!(pending.branch.as_deref(), Some("restore-a1b2c3d"));
    assert_eq!(pending.problem, None);

    reducer.set_pending_restore(None);
    reducer.fill_pending_restore(41, |pending| pending.problem = Some("late".to_string()));
    assert_eq!(reducer.snapshot().pending_restore, None);
}

#[test]
fn rename_proposals_fold_deduplicate_and_clear() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    let root = repo();
    let old_file = root.join("science122.als");
    let new_file = root.join("science123.als");

    reducer.apply(&DaemonEvent::RenameProposal {
        repo: root.clone(),
        old_set_id: "a1b2c3d4".to_string(),
        old_file: old_file.clone(),
        new_file: new_file.clone(),
        confidence: 0.914,
    });
    assert_eq!(reducer.snapshot().rename_proposals.len(), 1);
    let proposal = &reducer.snapshot().rename_proposals[0];
    assert_eq!(proposal.old_name, "science122");
    assert_eq!(proposal.new_name, "science123");
    assert_eq!(proposal.confidence, 0.91);

    // Updated proposal for the same set replaces the earlier one instead of duplicating.
    reducer.apply(&DaemonEvent::RenameProposal {
        repo: root.clone(),
        old_set_id: "a1b2c3d4".to_string(),
        old_file: old_file.clone(),
        new_file: new_file.clone(),
        confidence: 0.96,
    });
    assert_eq!(reducer.snapshot().rename_proposals.len(), 1);
    assert_eq!(reducer.snapshot().rename_proposals[0].confidence, 0.96);

    reducer.clear_rename_proposal(&root, "a1b2c3d4", &new_file);
    assert!(reducer.snapshot().rename_proposals.is_empty());
}

#[test]
fn open_set_branches_come_from_readout_and_clear_on_close() {
    let fake = Arc::new(Fake::default());
    *fake.0.lock().unwrap() = SetReadout {
        branches: vec![
            BranchRow {
                name: "main".to_string(),
                file: set_path(),
                save_count: 3,
                working_changed: true,
            },
            BranchRow {
                name: "alt".to_string(),
                file: repo().join("science123 @alt.als").display().to_string(),
                save_count: 1,
                working_changed: false,
            },
        ],
        ..SetReadout::default()
    };
    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    assert_eq!(
        reducer
            .snapshot()
            .branches
            .iter()
            .map(|b| b.name.as_str())
            .collect::<Vec<_>>(),
        ["main", "alt"]
    );

    reducer.apply(&DaemonEvent::OpenSet(None));
    assert!(reducer.snapshot().branches.is_empty());
}

#[test]
fn retry_repos_collects_failed_and_waiting_repos_and_bar_shows_alerts_when_live_closes() {
    let fake = Arc::new(Fake::default());
    let mut reducer = reducer_with(&fake);
    reducer.set_auth(Auth {
        state: AuthState::SignedIn,
        host: Some("https://projammr.example".to_string()),
        pending: None,
    });
    reducer.apply(&DaemonEvent::LiveRunning(false));
    reducer.apply(&DaemonEvent::RepoTracked { repo: repo() });
    let other = PathBuf::from("/Users/me/Music/other Project");
    reducer.apply(&DaemonEvent::RepoTracked {
        repo: other.clone(),
    });

    reducer.apply(&push(PushEvent::Failed {
        repo: repo(),
        message: "connection reset".to_string(),
        storage_limit: false,
    }));
    reducer.apply(&push(PushEvent::Waiting {
        repo: other.clone(),
        message: "The hub is unreachable.".to_string(),
        retry_in_ms: 5_000,
    }));

    assert_eq!(reducer.retry_repos(), vec![repo(), other.clone()]);
    // Waiting takes precedence over Failed in derive_push; both repos are pending.
    let snapshot = reducer.snapshot();
    assert_eq!(snapshot.push.state, PushPhase::Waiting);
    assert_eq!(snapshot.push.pending, 2);
    assert_eq!(snapshot.bar_title, "\u{25cb} 2");
    assert_eq!(snapshot.label(), "dit, offline, 2 repos queued");

    // Once the waiting repo succeeds, the failed repo drives the failure cue even with Live closed.
    reducer.apply(&push(PushEvent::Pushed {
        repo: other,
        report: Default::default(),
    }));
    assert_eq!(reducer.retry_repos(), vec![repo()]);
    let snapshot = reducer.snapshot();
    assert_eq!(snapshot.push.state, PushPhase::Failed);
    assert_eq!(snapshot.push.pending, 1);
    assert_eq!(snapshot.bar_title, "! 1");
    assert_eq!(snapshot.label(), "dit, 1 push failed");

    // Once the failed repo starts pushing, retry_repos skips it while in flight.
    reducer.apply(&push(PushEvent::Started {
        repo: repo(),
        phase: Phase::Commits,
    }));
    assert!(reducer.retry_repos().is_empty());

    // After Pushed, both retry_repos and bar_title clear cleanly.
    reducer.apply(&push(PushEvent::Pushed {
        repo: repo(),
        report: Default::default(),
    }));
    assert!(reducer.retry_repos().is_empty());
    assert_eq!(reducer.snapshot().bar_title, "");
    assert_eq!(reducer.snapshot().label(), "dit");
}

fn sample_merge(repo_path: &Path, set: &str) -> MergeConflictSnapshot {
    use dit_core::{TrackConflict, TrackPick, TrackSideSummary};
    let mut picks = BTreeMap::new();
    picks.insert("track:MidiTrack:2".to_string(), TrackPick::Ours);
    MergeConflictSnapshot {
        mode: MergeMode::Merge,
        repo: repo_path.display().to_string(),
        set: set.to_string(),
        target_branch: "main".to_string(),
        source_branch: "ambient-mix".to_string(),
        target_file: repo_path.join(format!("{set}.als")).display().to_string(),
        target_open_in_live: false,
        conflicts: vec![
            TrackConflict {
                key: "track:MidiTrack:2".to_string(),
                track_id: Some(2),
                name: "Lead Synth".to_string(),
                kind: "midi".to_string(),
                ours: TrackSideSummary {
                    name: "Lead Synth".to_string(),
                    kind: "midi".to_string(),
                    devices: vec!["Wavetable".to_string()],
                    color: None,
                    deleted: false,
                },
                theirs: TrackSideSummary {
                    name: "Lead Synth".to_string(),
                    kind: "midi".to_string(),
                    devices: vec!["Operator".to_string()],
                    color: None,
                    deleted: false,
                },
                ours_diff: None,
                theirs_diff: None,
            },
            TrackConflict {
                key: "track:AudioTrack:1".to_string(),
                track_id: Some(1),
                name: "Drum Bus".to_string(),
                kind: "audio".to_string(),
                ours: TrackSideSummary {
                    name: "Drum Bus".to_string(),
                    kind: "audio".to_string(),
                    devices: vec!["Glue Compressor".to_string()],
                    color: None,
                    deleted: false,
                },
                theirs: TrackSideSummary {
                    name: "Drum Bus".to_string(),
                    kind: "audio".to_string(),
                    devices: vec!["Drum Buss".to_string()],
                    color: None,
                    deleted: false,
                },
                ours_diff: None,
                theirs_diff: None,
            },
        ],
        picks,
        step: None,
    }
}

#[test]
fn merge_conflict_is_scoped_to_focused_repo_and_exposed_on_repo_row() {
    let fake = Arc::new(Fake::default());
    let conflicted = repo();
    let other = PathBuf::from("/Music/other Project");
    fake.4
        .lock()
        .unwrap()
        .insert(conflicted.clone(), sample_merge(&conflicted, "science123"));

    let mut reducer = reducer_with(&fake);
    reducer.apply(&DaemonEvent::RepoTracked {
        repo: conflicted.clone(),
    });
    reducer.apply(&DaemonEvent::RepoTracked {
        repo: other.clone(),
    });

    // With no set focused, snapshot.merge stays None while RepoRow exposes paused_conflict.
    assert_eq!(reducer.snapshot().merge, None);
    let conflicted_row = reducer
        .snapshot()
        .repos
        .iter()
        .find(|row| row.path == conflicted.display().to_string())
        .unwrap();
    assert_eq!(
        conflicted_row.paused_conflict,
        Some(PausedConflict {
            mode: MergeMode::Merge,
            set: "science123".to_string(),
            target_branch: "main".to_string(),
            source_branch: "ambient-mix".to_string(),
            resolved: 1,
            total: 2,
        })
    );
    let other_row = reducer
        .snapshot()
        .repos
        .iter()
        .find(|row| row.path == other.display().to_string())
        .unwrap();
    assert_eq!(other_row.paused_conflict, None);

    // Opening an unrelated set keeps snapshot.merge None so the producer is never locked out.
    let other_open = OpenSetInfo {
        path: other.join("other.als"),
        signal: Signal::Script,
        repo: Some(other.clone()),
        set_id: Some("other1".to_string()),
        branch: Some("main".to_string()),
        untracked: None,
    };
    reducer.apply(&DaemonEvent::OpenSet(Some(other_open.clone())));
    assert_eq!(reducer.snapshot().merge, None);

    // Focusing the conflicted repo populates snapshot.merge with target_open_in_live = true.
    reducer.apply(&DaemonEvent::OpenSet(Some(open_info())));
    let active = reducer.snapshot().merge.as_ref().unwrap();
    assert_eq!(active.repo, conflicted.display().to_string());
    assert!(active.target_open_in_live);

    // Closing the conflicted set in Live keeps snapshot.merge open with target_open_in_live = false.
    reducer.apply(&DaemonEvent::OpenSet(None));
    let after_close = reducer.snapshot().merge.as_ref().unwrap();
    assert_eq!(after_close.repo, conflicted.display().to_string());
    assert!(!after_close.target_open_in_live);

    // Switching to an unrelated set clears the kept selection and shows that set normally.
    reducer.apply(&DaemonEvent::OpenSet(Some(other_open)));
    assert_eq!(reducer.snapshot().merge, None);

    // Opening a paused conflict on demand from Repos populates snapshot.merge, and clearing leaves it.
    reducer.select_merge(&conflicted).unwrap();
    assert_eq!(
        reducer.snapshot().merge.as_ref().map(|m| m.repo.as_str()),
        Some(conflicted.display().to_string().as_str())
    );
    reducer.clear_selected_merge();
    assert_eq!(reducer.snapshot().merge, None);

    // Selecting a repo with no paused conflict returns an error.
    assert!(reducer.select_merge(&other).is_err());
}
