//! Unit tests for local branch lifecycle (`create_branch`, `list_branches`,
//! `branch_file_path`, `rename_branch`, `delete_branch`), `rename_set` and
//! `set_similarity`.

use std::fs;
use std::path::Path;

use super::test_support::*;
use super::{PushedBranch, PushedSet, RepoError, Segment, Source, set_similarity};
use crate::meta::{SetMeta, SetStructure, StructureTrack, TrackKind};

#[test]
fn create_branch_from_head_and_explicit_commit_and_list_branches() {
    let (_root, repo) = repo();
    save_main(&repo, &xml(1, 2, "v1"));
    let set = set_id(&repo);
    let c1 = user_commit(&repo, &set, "main", "first");

    save_main(&repo, &xml(1, 2, "v2"));
    let c2 = user_commit(&repo, &set, "main", "second");

    // Default creates from main's head commit (c2).
    let alt_path = repo.create_branch(&set, "alt", None).unwrap();
    assert_eq!(alt_path, repo.root().join("Song @alt.tset"));
    assert_eq!(repo.read_ref(&set, "alt").unwrap(), Some(c2));
    assert_eq!(
        fs::read(&alt_path).unwrap(),
        [MARKER, xml(1, 2, "v2").as_bytes()].concat()
    );

    // Explicit commit creates from c1.
    let early_path = repo.create_branch(&set, "early", Some(&c1)).unwrap();
    assert_eq!(early_path, repo.root().join("Song @early.tset"));
    assert_eq!(repo.read_ref(&set, "early").unwrap(), Some(c1));
    assert_eq!(
        fs::read(&early_path).unwrap(),
        [MARKER, xml(1, 2, "v1").as_bytes()].concat()
    );

    assert_eq!(
        repo.branch_file_path(&set, "main").unwrap(),
        Some(repo.root().join("Song.tset"))
    );
    assert_eq!(
        repo.branch_file_path(&set, "alt").unwrap(),
        Some(alt_path.clone())
    );
    assert_eq!(repo.branch_file_path(&set, "missing").unwrap(), None);

    // Edit alt so working_changed becomes true on alt.
    write_set(&alt_path, &xml(1, 2, "v2-alt-edit"));
    repo.record_save(&alt_path).unwrap().unwrap();

    let branches = repo.list_branches(&set).unwrap();
    assert_eq!(branches.len(), 3);
    assert_eq!(branches[0].name, "main");
    assert_eq!(branches[0].head, Some(c2));
    assert_eq!(branches[0].save_count, 2);
    assert!(!branches[0].working_changed);

    assert_eq!(branches[1].name, "alt");
    assert_eq!(branches[1].head, Some(c2));
    assert_eq!(branches[1].save_count, 1);
    assert!(branches[1].working_changed);

    assert_eq!(branches[2].name, "early");
    assert_eq!(branches[2].head, Some(c1));
    assert_eq!(branches[2].save_count, 0);
    assert!(!branches[2].working_changed);
}

#[test]
fn create_branch_from_uncommitted_save_and_never_overwrites_existing_file() {
    let (_root, repo) = repo();
    save_main(&repo, &xml(1, 2, "uncommitted"));
    let set = set_id(&repo);

    // Works even when main has saves but no commit yet.
    let path = repo.create_branch(&set, "sketch", None).unwrap();
    assert_eq!(repo.read_ref(&set, "sketch").unwrap(), None);
    assert!(path.exists());

    // Refuses main in any case.
    assert!(matches!(
        repo.create_branch(&set, "main", None),
        Err(RepoError::BadBranchName(_))
    ));
    assert!(matches!(
        repo.create_branch(&set, "Main", None),
        Err(RepoError::BadBranchName(_))
    ));

    // Refuses case-insensitive collision.
    assert!(matches!(
        repo.create_branch(&set, "SKETCH", None),
        Err(RepoError::BranchExists(name)) if name == "sketch"
    ));

    // Pre-existing file at target path is NEVER overwritten.
    let collision = repo.root().join("Song @taken.tset");
    fs::write(&collision, b"precious user work").unwrap();
    assert!(matches!(
        repo.create_branch(&set, "taken", None),
        Err(RepoError::BranchFileExists(p)) if p == collision
    ));
    assert_eq!(fs::read(&collision).unwrap(), b"precious user work");
}

#[test]
fn delete_branch_enforces_guards_preserves_objects_and_handles_missing_file() {
    let (_root, repo) = repo();
    save_main(&repo, &xml(1, 2, "v1"));
    let set = set_id(&repo);
    let c1 = user_commit(&repo, &set, "main", "base");

    let alt_path = repo.create_branch(&set, "alt", Some(&c1)).unwrap();
    write_set(&alt_path, &xml(1, 2, "alt-v2"));
    let alt_save = repo.record_save(&alt_path).unwrap().unwrap();
    let alt_commit = user_commit(&repo, &set, "alt", "alt work");
    repo.write_remote_ref(&set, "alt", &alt_commit).unwrap();

    // Refuses main in any case.
    assert_eq!(
        repo.delete_branch(&set, "main", true, |_| false),
        Err(RepoError::MainBranchProtected)
    );
    assert_eq!(
        repo.delete_branch(&set, "MAIN", true, |_| false),
        Err(RepoError::MainBranchProtected)
    );

    // Refuses when open in DAW; nothing mutated.
    assert_eq!(
        repo.delete_branch(&set, "alt", true, |p| p == alt_path),
        Err(RepoError::BranchOpen(alt_path.clone()))
    );
    assert!(alt_path.exists());
    assert_eq!(repo.read_ref(&set, "alt").unwrap(), Some(alt_commit));

    // Deleting with remove_file = true cleans refs/log/sets.toml and removes file,
    // while keeping commit & save objects in `.dit/objects/` forever.
    let deleted = repo.delete_branch(&set, "alt", true, |_| false).unwrap();
    assert_eq!(deleted.branch, "alt");
    assert!(deleted.file_removed);
    assert!(!alt_path.exists());
    assert!(repo.branch_files(&set).unwrap().is_empty());
    assert_eq!(repo.read_ref(&set, "alt").unwrap(), None);
    assert_eq!(repo.read_remote_ref(&set, "alt").unwrap(), None);
    assert!(repo.log(&set, "alt").unwrap().is_empty());

    // Objects remain readable forever in the object store.
    assert_eq!(repo.read_commit(&alt_commit).unwrap().message, "alt work");
    assert_eq!(repo.read_save(&alt_save).unwrap().branch, "alt");

    // Deleted branch name can be reused cleanly, and deleting a branch whose file is
    // already gone on disk succeeds with file_removed = false.
    let recreated = repo.create_branch(&set, "alt", Some(&c1)).unwrap();
    fs::remove_file(&recreated).unwrap();
    let deleted_missing = repo.delete_branch(&set, "alt", true, |_| false).unwrap();
    assert!(!deleted_missing.file_removed);
}

#[test]
fn rename_branch_moves_file_and_metadata_atomically_and_refuses_collisions() {
    let (_root, repo) = repo();
    save_main(&repo, &xml(1, 2, "v1"));
    let set = set_id(&repo);
    let c1 = user_commit(&repo, &set, "main", "base");

    let alt_path = repo.create_branch(&set, "alt", Some(&c1)).unwrap();
    write_set(&alt_path, &xml(1, 2, "alt-v2"));
    let alt_save = repo.record_save(&alt_path).unwrap().unwrap();
    let alt_commit = user_commit(&repo, &set, "alt", "alt commit");
    repo.write_remote_ref(&set, "alt", &alt_commit).unwrap();
    let seg = Segment {
        start: 1_000,
        end: 61_000,
        source: Source::Script,
    };
    repo.upsert_segment(&set, "alt", &seg).unwrap();
    repo.write_pushed(
        &set,
        &PushedSet {
            instance: "https://hub.example".into(),
            repo_id: 7,
            session_id: 11,
            branches: [(
                "alt".into(),
                PushedBranch {
                    commit: Some(alt_commit),
                    saves: vec![alt_save],
                    ..Default::default()
                },
            )]
            .into_iter()
            .collect(),
        },
    )
    .unwrap();

    // Refuses main as source or target (any case).
    assert_eq!(
        repo.rename_branch(&set, "main", "renamed", |_| false),
        Err(RepoError::MainBranchProtected)
    );
    assert_eq!(
        repo.rename_branch(&set, "alt", "Main", |_| false),
        Err(RepoError::MainBranchProtected)
    );

    // Refuses case-insensitive collision with self or another branch.
    let _other = repo.create_branch(&set, "other", Some(&c1)).unwrap();
    assert!(matches!(
        repo.rename_branch(&set, "alt", "ALT", |_| false),
        Err(RepoError::BranchExists(_))
    ));
    assert!(matches!(
        repo.rename_branch(&set, "alt", "Other", |_| false),
        Err(RepoError::BranchExists(existing)) if existing == "other"
    ));

    // Refuses when open in DAW.
    assert_eq!(
        repo.rename_branch(&set, "alt", "club-mix", |p| p == alt_path),
        Err(RepoError::BranchOpen(alt_path.clone()))
    );

    // Refuses overwriting an existing file on disk.
    let clash = repo.root().join("Song @club-mix.tset");
    fs::write(&clash, b"do not clobber").unwrap();
    assert_eq!(
        repo.rename_branch(&set, "alt", "club-mix", |_| false),
        Err(RepoError::BranchFileExists(clash.clone()))
    );
    assert_eq!(fs::read(&clash).unwrap(), b"do not clobber");
    fs::remove_file(&clash).unwrap();

    // Perform clean rename.
    let renamed = repo
        .rename_branch(&set, "alt", "club-mix", |_| false)
        .unwrap();
    assert_eq!(renamed.old_name, "alt");
    assert_eq!(renamed.new_name, "club-mix");
    assert!(!alt_path.exists());
    assert!(renamed.new_file.exists());
    assert_eq!(renamed.new_file, repo.root().join("Song @club-mix.tset"));

    // All metadata moved under the new name.
    assert_eq!(repo.read_ref(&set, "alt").unwrap(), None);
    assert_eq!(repo.read_ref(&set, "club-mix").unwrap(), Some(alt_commit));
    assert_eq!(repo.read_remote_ref(&set, "alt").unwrap(), None);
    assert_eq!(
        repo.read_remote_ref(&set, "club-mix").unwrap(),
        Some(alt_commit)
    );
    assert!(repo.log(&set, "alt").unwrap().is_empty());
    assert_eq!(repo.log(&set, "club-mix").unwrap(), vec![alt_save]);
    assert!(repo.segments(&set, "alt").unwrap().is_empty());
    assert_eq!(repo.segments(&set, "club-mix").unwrap(), vec![seg]);
    let pushed = repo.pushed(&set).unwrap().unwrap();
    assert!(!pushed.branches.contains_key("alt"));
    assert_eq!(pushed.branches["club-mix"].commit, Some(alt_commit));
}

#[test]
fn rename_set_preserves_history_and_handles_branch_files() {
    let (_root, repo) = repo();
    save_main(&repo, &xml(1, 2, "v1"));
    let set = set_id(&repo);
    let c1 = user_commit(&repo, &set, "main", "initial");
    let alt_path = repo.create_branch(&set, "alt", Some(&c1)).unwrap();

    // Simulate user saving under a new name in the DAW (`--rename-of`).
    let new_main = repo.root().join("Renamed Song.tset");
    write_set(&new_main, &xml(1, 2, "v2-renamed"));

    let outcome = repo.rename_set(&set, &new_main, true).unwrap();
    assert_eq!(outcome.old_rel, "Song.tset");
    assert_eq!(outcome.new_rel, "Renamed Song.tset");
    assert_eq!(
        repo.sets().unwrap().get(&set).map(String::as_str),
        Some("Renamed Song.tset")
    );

    // Branch file moved alongside the renamed stem.
    assert!(!alt_path.exists());
    let new_alt = repo.root().join("Renamed Song @alt.tset");
    assert!(new_alt.exists());
    assert_eq!(repo.branch_file_path(&set, "alt").unwrap(), Some(new_alt));

    // Recording a save on the renamed file continues the same set_id and history.
    let s2 = repo.record_save(&new_main).unwrap().unwrap();
    let c2 = user_commit(&repo, &set, "main", "after rename");
    let history = repo.history(&set, "main").unwrap();
    assert_eq!(history.len(), 2);
    assert_eq!(history[0].id, c2);
    assert_eq!(history[0].commit.save, s2);
    assert_eq!(history[1].id, c1);

    // Cannot rename a set's main path onto one of its own branch files.
    assert_eq!(
        repo.rename_set(&set, Path::new("Renamed Song @alt.tset"), false),
        Err(RepoError::SetPathInUse("Renamed Song @alt.tset".into()))
    );

    // Another set at another path cannot be overwritten by rename_set.
    let other_file = repo.root().join("Other.tset");
    write_set(&other_file, &xml(9, 9, "other"));
    repo.record_save(&other_file).unwrap().unwrap();
    assert_eq!(
        repo.rename_set(&set, Path::new("Other.tset"), false),
        Err(RepoError::SetPathInUse("Other.tset".into()))
    );
}

#[test]
fn set_similarity_distinguishes_renamed_sets_from_unrelated_sets() {
    let make =
        |tempo: &str, root: &str, scale: &str, tracks: &[(&str, TrackKind, &[&str])]| SetMeta {
            tempo: Some(tempo.into()),
            time_signature: Some("4/4".into()),
            root_note: Some(root.into()),
            scale: Some(scale.into()),
            structure: Some(SetStructure {
                tracks: tracks
                    .iter()
                    .map(|(name, kind, devs)| StructureTrack {
                        kind: *kind,
                        name: (*name).into(),
                        devices: devs.iter().map(|d| (*d).into()).collect(),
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
            ..Default::default()
        };

    let base = make(
        "126",
        "F",
        "Minor",
        &[
            ("Kick", TrackKind::Audio, &["EQ Eight", "Drum Buss"]),
            ("Bass", TrackKind::Midi, &["Serum", "FabFilter Pro-Q 3"]),
            ("Pad", TrackKind::Midi, &["Diva", "ValhallaVintageVerb"]),
            ("Master", TrackKind::Master, &["Limiter"]),
        ],
    );
    let renamed_with_edit = make(
        "126.0",
        "F",
        "Minor",
        &[
            ("Kick", TrackKind::Audio, &["EQ Eight", "Drum Buss"]),
            ("Bass", TrackKind::Midi, &["Serum", "FabFilter Pro-Q 3"]),
            ("Pad", TrackKind::Midi, &["Diva", "ValhallaVintageVerb"]),
            ("Vox Chop", TrackKind::Audio, &["Auto Filter"]),
            ("Master", TrackKind::Master, &["Limiter"]),
        ],
    );
    let unrelated = make(
        "92",
        "C",
        "Major",
        &[
            ("Acoustic Guitar", TrackKind::Audio, &["Compressor"]),
            ("Rhodes", TrackKind::Midi, &["Keyscape"]),
            ("Master", TrackKind::Master, &["Limiter"]),
        ],
    );

    assert!((set_similarity(&base, &base) - 1.0).abs() < 1e-5);
    assert!(
        set_similarity(&base, &renamed_with_edit) > 0.80,
        "expected high similarity, got {}",
        set_similarity(&base, &renamed_with_edit)
    );
    assert!(
        set_similarity(&base, &unrelated) < 0.25,
        "expected low similarity, got {}",
        set_similarity(&base, &unrelated)
    );
    assert_eq!(
        set_similarity(&SetMeta::default(), &SetMeta::default()),
        0.0
    );
}
