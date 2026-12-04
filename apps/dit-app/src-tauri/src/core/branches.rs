//! Branch creation and switching for the open set: creates new branches via `Repo::create_branch` and switches
//! branches by opening the target branch's `.als` file in Live, refusing cleanly when Live currently holds the set
//! open.

use std::path::{Path, PathBuf};

use dit_core::{Registry, Repo, RepoError};
use dit_daemon::queue::Phase;

use super::Core;
use crate::restore;
use crate::snapshot::{OpenSet, Signal};

/// Refusal shown when the producer tries to switch branches while Live currently has the set open.
pub const CLOSE_IN_LIVE: &str = "Close this set in Live before switching branches.";

/// Whether two paths refer to the same file, comparing directly first and falling back to canonical paths.
pub fn paths_match(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => false,
    }
}

/// Whether Ableton Live currently has `set` open (a live signal other than fallback `Saves`).
pub fn live_has_set_open(live: bool, open: Option<&OpenSet>, set: &str) -> bool {
    live && open.is_some_and(|open| {
        open.signal != Signal::Saves && paths_match(Path::new(&open.path), Path::new(set))
    })
}

/// Resolves a set working file inside `repo` to its `(set_id, branch)` pair.
pub fn resolve_set_branch(repo: &Repo, set: &Path) -> Result<(String, String), String> {
    let canonical = set.canonicalize().unwrap_or_else(|_| set.to_path_buf());
    let relative = canonical
        .strip_prefix(repo.root())
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
        .map_err(|_| format!("{} isn't inside a tracked repo.", set.display()))?;
    let sets = repo.sets().map_err(|e| e.to_string())?;
    for (set_id, main_file) in &sets {
        if main_file == &relative {
            return Ok((set_id.clone(), "main".to_string()));
        }
        if let Ok(branches) = repo.branch_files(set_id) {
            for (branch, branch_file) in branches {
                if branch_file == relative {
                    return Ok((set_id.clone(), branch));
                }
            }
        }
    }
    Err(format!("{} has no recorded saves yet.", set.display()))
}

fn branch_error(error: RepoError) -> String {
    match error {
        RepoError::BranchExists(existing) => format!("A branch named {existing} already exists."),
        RepoError::BranchFileExists(path) => format!(
            "{} already exists.",
            path.file_name().map_or_else(
                || path.display().to_string(),
                |name| name.to_string_lossy().into_owned(),
            )
        ),
        RepoError::NoSaves(_) => "Save this set in Live before creating a branch.".to_string(),
        other => other.to_string(),
    }
}

/// Creates branch `name` on the set at `set`, branching from the current branch's head commit (or `main`'s head /
/// latest save when there is no commit yet). Records the new branch file's first save and returns `(repo_root, file)`.
pub fn create_branch_in_repo(
    registry: &Registry,
    set: &Path,
    name: &str,
) -> Result<(PathBuf, PathBuf), String> {
    let name = name.trim();
    restore::check_branch_name(name)?;
    let repo = Repo::open(set, registry).map_err(|e| e.to_string())?;
    let (set_id, current_branch) = resolve_set_branch(&repo, set)?;
    let from_commit = repo
        .read_ref(&set_id, &current_branch)
        .map_err(|e| e.to_string())?;
    let created = repo
        .create_branch(&set_id, name, from_commit.as_ref())
        .map_err(branch_error)?;
    let _ = repo.record_save(&created);
    Ok((repo.root().to_path_buf(), created))
}

/// Resolves the target working file for switching `set` to `branch`.
///
/// Returns `Ok(None)` when `set` is already on `branch`, refuses with [`CLOSE_IN_LIVE`] when Live currently holds
/// `set` open, and refuses cleanly if the branch or its working file is missing.
pub fn resolve_switch_target(
    registry: &Registry,
    set: &Path,
    branch: &str,
    live: bool,
    open: Option<&OpenSet>,
) -> Result<Option<PathBuf>, String> {
    let branch = branch.trim();
    dit_core::check_branch_name(branch).map_err(|e| e.to_string())?;
    let repo = Repo::open(set, registry).map_err(|e| e.to_string())?;
    let (set_id, current_branch) = resolve_set_branch(&repo, set)?;
    if current_branch.eq_ignore_ascii_case(branch) {
        return Ok(None);
    }
    if live_has_set_open(live, open, &set.display().to_string()) {
        return Err(CLOSE_IN_LIVE.to_string());
    }
    let resolved = if branch.eq_ignore_ascii_case("main") {
        repo.branch_file_path(&set_id, "main")
            .map_err(|e| e.to_string())?
    } else {
        match repo
            .branch_file_path(&set_id, branch)
            .map_err(|e| e.to_string())?
        {
            Some(path) => Some(path),
            None => {
                let folded = branch.to_lowercase();
                repo.branch_files(&set_id)
                    .map_err(|e| e.to_string())?
                    .into_iter()
                    .find(|(key, _)| key.to_lowercase() == folded)
                    .map(|(_, rel)| repo.root().join(rel))
            }
        }
    };
    let Some(path) = resolved else {
        return Err(format!("Branch \"{branch}\" wasn't found."));
    };
    if !path.exists() {
        return Err(format!(
            "Branch \"{branch}\" isn't on disk on this computer."
        ));
    }
    Ok(Some(path))
}

impl Core {
    /// The panel's `create_branch`: creates a new branch of `set`, refreshes the snapshot, and wants a push.
    pub fn create_branch(&self, set: &str, name: &str) -> Result<(), String> {
        let (root, _) = create_branch_in_repo(&self.registry, Path::new(set), name)?;
        self.refresh();
        let _ = self.tell(move |running| running.push(&root, Phase::Saves));
        Ok(())
    }

    /// The panel's `switch_branch`: opens `branch`'s working file in Live, refusing when Live currently has `set`
    /// open.
    pub fn switch_branch(&self, set: &str, branch: &str) -> Result<(), String> {
        let snapshot = self.snapshot();
        let Some(target) = resolve_switch_target(
            &self.registry,
            Path::new(set),
            branch,
            snapshot.live,
            snapshot.open.as_ref(),
        )?
        else {
            return Ok(());
        };
        crate::daw_app::open(&self.registry, &target)?;
        self.refresh();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use dit_core::CommitKind;

    use super::*;

    const FIXTURES: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../packages/dit/crates/dit-daw-ableton/fixtures/Contract Fixtures Project"
    );

    fn setup_repo() -> (tempfile::TempDir, Registry, PathBuf, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let registry = dit_daws::registry();
        let folder = dir.path().join("Science Project");
        fs::create_dir(&folder).unwrap();
        let set_file = folder.join("science123.als");
        fs::copy(Path::new(FIXTURES).join("Empty Set.als"), &set_file).unwrap();
        let repo = Repo::init(&folder, registry.all()[0]).unwrap();
        repo.record_save(&set_file).unwrap();
        let root = repo.root().to_path_buf();
        let canonical_set = root.join("science123.als");
        (dir, registry, root, canonical_set)
    }

    fn open_set(path: &Path, signal: Signal) -> OpenSet {
        OpenSet {
            path: path.display().to_string(),
            name: "science123".to_string(),
            repo: path.parent().map(|p| p.display().to_string()),
            branch: Some("main".to_string()),
            signal,
            web_path: None,
            track: None,
            untracked: None,
        }
    }

    #[test]
    fn creating_a_branch_materialises_file_records_save_and_refuses_duplicates_or_main() {
        let (_dir, registry, root, set_file) = setup_repo();
        let repo = Repo::open(&root, &registry).unwrap();
        let set_id = repo.sets().unwrap().into_keys().next().unwrap();
        repo.commit(&set_id, "main", "initial", "me", CommitKind::User)
            .unwrap();

        let (returned_root, created) =
            create_branch_in_repo(&registry, &set_file, "alt-mix").unwrap();
        assert_eq!(returned_root, root);
        assert!(created.exists());
        assert_eq!(
            created.file_name().unwrap().to_string_lossy(),
            "science123 @alt-mix.als"
        );
        let branches = repo.list_branches(&set_id).unwrap();
        assert_eq!(
            branches.iter().map(|b| b.name.as_str()).collect::<Vec<_>>(),
            ["main", "alt-mix"]
        );
        assert_eq!(branches[1].save_count, 1);

        assert_eq!(
            create_branch_in_repo(&registry, &set_file, "alt-mix").unwrap_err(),
            "A branch named alt-mix already exists."
        );
        assert!(
            create_branch_in_repo(&registry, &set_file, "main")
                .unwrap_err()
                .contains("not a usable branch name")
        );
    }

    #[test]
    fn switching_branch_refuses_when_live_currently_has_the_set_open_and_succeeds_otherwise() {
        let (_dir, registry, _root, set_file) = setup_repo();
        let (_, alt_file) = create_branch_in_repo(&registry, &set_file, "alt-mix").unwrap();

        // Live running with script/log/title signal blocks switching.
        for signal in [Signal::Script, Signal::Log, Signal::Title] {
            let open = open_set(&set_file, signal);
            assert_eq!(
                resolve_switch_target(&registry, &set_file, "alt-mix", true, Some(&open))
                    .unwrap_err(),
                CLOSE_IN_LIVE
            );
        }

        // Switching to the already-active branch is a clean no-op.
        let open_script = open_set(&set_file, Signal::Script);
        assert_eq!(
            resolve_switch_target(&registry, &set_file, "main", true, Some(&open_script)).unwrap(),
            None
        );

        // With Live closed or only fallback Saves signal, switching resolves the target branch file.
        let open_saves = open_set(&set_file, Signal::Saves);
        assert_eq!(
            resolve_switch_target(&registry, &set_file, "alt-mix", true, Some(&open_saves))
                .unwrap(),
            Some(alt_file.clone())
        );
        assert_eq!(
            resolve_switch_target(&registry, &set_file, "alt-mix", false, Some(&open_script))
                .unwrap(),
            Some(alt_file.clone())
        );

        // Unknown or missing-on-disk branch refuses cleanly.
        assert_eq!(
            resolve_switch_target(&registry, &set_file, "ghost", false, Some(&open_script))
                .unwrap_err(),
            "Branch \"ghost\" wasn't found."
        );
        fs::remove_file(&alt_file).unwrap();
        assert_eq!(
            resolve_switch_target(&registry, &set_file, "alt-mix", false, Some(&open_script))
                .unwrap_err(),
            "Branch \"alt-mix\" isn't on disk on this computer."
        );
    }
}
