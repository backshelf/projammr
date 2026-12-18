//! A commit the panel makes: the cli's `dit commit` run in this process, so the message, its default and its
//! refusals are the cli's own.

use std::path::{Path, PathBuf};

use dit_cli::{Env, RemoteSource};
use dit_core::{Registry, Repo};
use dit_ipc::Run;

/// Commits the latest save of the set file at `set` and returns the repo's root. A blank `message` leaves the cli's
/// default, the summary of what changed. Nothing is pushed: the caller wants the push from the daemon.
pub fn commit(
    remote: &dyn RemoteSource,
    registry: &Registry,
    set: &str,
    message: &str,
) -> Result<PathBuf, String> {
    let path = Path::new(set);
    let repo = Repo::open(path, registry).map_err(|e| e.to_string())?;
    let file = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("{set} is not a set file."))?;
    let mut argv = vec!["commit".to_string(), "--no-push".to_string()];
    if !message.trim().is_empty() {
        argv.extend(["-m".to_string(), message.trim().to_string()]);
    }
    argv.push(file.to_string());
    run_cli(remote, repo.root(), argv)?;
    Ok(repo.root().to_path_buf())
}

/// Generates a commit message for the changes waiting on `set` using the user's configured LLM.
pub fn generate_message(
    remote: &dyn RemoteSource,
    registry: &Registry,
    set: &str,
) -> Result<String, String> {
    let path = Path::new(set);
    let repo = Repo::open(path, registry).map_err(|e| e.to_string())?;
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let relative = canonical
        .strip_prefix(repo.root())
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
        .map_err(|_| format!("{set} is not inside a tracked repo."))?;
    let (set_id, branch) = resolve_branch(&repo, &relative)
        .ok_or_else(|| format!("{set} has no recorded saves yet."))?;
    let log = repo.log(&set_id, &branch).map_err(|e| e.to_string())?;
    let latest_id = log
        .last()
        .ok_or_else(|| "No saves to commit yet.".to_string())?;
    let latest_save = repo.read_save(latest_id).map_err(|e| e.to_string())?;
    let Some(head_id) = repo.read_ref(&set_id, &branch).map_err(|e| e.to_string())? else {
        return Ok(dit_core::INITIAL_COMMIT.to_string());
    };
    let head_commit = repo.read_commit(&head_id).map_err(|e| e.to_string())?;
    let head_save = repo
        .read_save(&head_commit.save)
        .map_err(|e| e.to_string())?;
    if repo
        .same_effective_state(&head_save, &latest_save)
        .map_err(|e| e.to_string())?
    {
        return Err(format!(
            "Nothing to commit since '{}'.",
            head_commit.message
        ));
    }
    let config_path = remote.config_path().map_err(|e| e.to_string())?;
    let user_config =
        dit_core::remote::UserConfig::load(&config_path).map_err(|e| e.to_string())?;
    let llm_config = user_config.llm.unwrap_or_default();
    let api_key = remote
        .tokens()
        .ok()
        .and_then(|tokens| dit_core::llm::load_api_key(tokens.as_ref()));
    let detailed = repo
        .describe_diff(&head_save, &latest_save)
        .map_err(|e| e.to_string())?;
    let recent = repo.recent_commit_messages(&set_id, &branch, 5);
    let stem = path.file_stem().and_then(|s| s.to_str());
    dit_core::llm::generate_commit_message(&llm_config, api_key.as_ref(), &detailed, stem, &recent)
        .map_err(|e| e.to_string())
}

fn resolve_branch(repo: &Repo, relative: &str) -> Option<(String, String)> {
    let sets = repo.sets().ok()?;
    for (set_id, main_file) in &sets {
        if main_file == relative {
            return Some((set_id.clone(), "main".to_string()));
        }
        if let Ok(branches) = repo.branch_files(set_id) {
            for (branch, branch_file) in branches {
                if branch_file == relative {
                    return Some((set_id.clone(), branch));
                }
            }
        }
    }
    None
}

/// The first push of the repo at `root`, which creates its hub repo in the project named `project`, as
/// `dit projammr push --project <name>` does: the project a person picked for a folder they just began tracking.
pub fn push_to_project(
    remote: &dyn RemoteSource,
    root: &Path,
    project: &str,
) -> Result<(), String> {
    let run = Run {
        cwd: root.to_path_buf(),
        env: Env::from_process(),
        argv: ["push", "--project", project].map(str::to_string).to_vec(),
    };
    let mut stderr = Vec::new();
    let done = dit_projammr::cli::handle(run, &mut stderr, remote, None, None);
    if done.code != 0 {
        return Err(done
            .refusal
            .unwrap_or_else(|| String::from_utf8_lossy(&stderr).trim().to_string()));
    }
    Ok(())
}

/// Runs the cli with `argv` in `cwd`, in this process; the cli's own words when it refuses.
fn run_cli(remote: &dyn RemoteSource, cwd: &Path, argv: Vec<String>) -> Result<(), String> {
    let run = Run {
        cwd: cwd.to_path_buf(),
        env: Env::from_process(),
        argv,
    };
    let mut stderr = Vec::new();
    let done = dit_cli::handle(run, &mut stderr, remote);
    if done.code != 0 {
        return Err(done
            .refusal
            .unwrap_or_else(|| String::from_utf8_lossy(&stderr).trim().to_string()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::readout::RepoReadout;
    use crate::reducer::Readout;
    use crate::remote::AppRemote;

    const FIXTURES: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../packages/dit/crates/dit-daw-ableton/fixtures/Contract Fixtures Project"
    );

    /// A repo of the DAW fixtures in a temp folder, with a user config beside it that names no instance.
    struct Project {
        dir: tempfile::TempDir,
        remote: AppRemote,
        registry: Registry,
    }

    impl Project {
        fn new() -> Project {
            let dir = tempfile::tempdir().unwrap();
            let project = dir.path().join("Test Project");
            fs::create_dir(&project).unwrap();
            for name in ["Empty Set.als", "Arranged Set.als"] {
                fs::copy(Path::new(FIXTURES).join(name), project.join(name)).unwrap();
            }
            let remote = AppRemote::for_app(dir.path().join("config.toml"), false);
            let registry = dit_daws::registry();
            let run = Run {
                cwd: project,
                env: Env::from_process(),
                argv: vec!["init".to_string()],
            };
            let done = dit_cli::handle(run, &mut Vec::new(), &remote);
            assert_eq!(done.code, 0, "{:?}", done.refusal);
            Project {
                dir,
                remote,
                registry,
            }
        }

        fn set(&self, name: &str) -> String {
            // The repo's root is canonical, so a path under a symlinked temp folder is made so too.
            let root = self.dir.path().join("Test Project").canonicalize().unwrap();
            root.join(name).display().to_string()
        }
    }

    #[test]
    fn a_commit_records_the_message_and_leaves_no_saves_since() {
        let project = Project::new();
        let set = project.set("Empty Set.als");

        let root = commit(&project.remote, &project.registry, &set, "  first take  ").unwrap();

        assert!(root.join(".dit").is_dir());
        let (repo, set_id) = {
            let repo = Repo::open(&root, &project.registry).unwrap();
            let id = repo
                .sets()
                .unwrap()
                .into_iter()
                .find(|(_, file)| file == "Empty Set.als")
                .unwrap()
                .0;
            (repo, id)
        };
        let head = repo.read_ref(&set_id, "main").unwrap().unwrap();
        assert_eq!(repo.read_commit(&head).unwrap().message, "first take");
    }

    #[test]
    fn a_blank_message_takes_the_clis_default_and_a_second_commit_with_no_change_is_refused() {
        let project = Project::new();
        let set = project.set("Empty Set.als");

        commit(&project.remote, &project.registry, &set, "").unwrap();
        let again = commit(&project.remote, &project.registry, &set, "twice").unwrap_err();

        assert!(again.starts_with("Nothing to commit"), "{again}");
    }

    #[test]
    fn a_file_outside_any_repo_is_refused_in_words() {
        let project = Project::new();
        let stray = project.dir.path().join("Stray.als");
        fs::write(&stray, b"x").unwrap();

        let error = commit(
            &project.remote,
            &project.registry,
            &stray.display().to_string(),
            "x",
        )
        .unwrap_err();

        assert!(error.contains("no .dit repository"), "{error}");
    }

    #[test]
    fn the_readout_counts_saves_since_the_last_commit_and_names_that_commit() {
        let project = Project::new();
        let set = project.set("Empty Set.als");
        let root = commit(&project.remote, &project.registry, &set, "first take").unwrap();
        let readout = RepoReadout::new(project.registry.clone());
        let repo = Repo::open(&root, &project.registry).unwrap();
        let set_id = repo
            .sets()
            .unwrap()
            .into_iter()
            .find(|(_, f)| f == "Empty Set.als")
            .unwrap()
            .0;

        let committed = readout.read(&root, &set_id, "main").unwrap();
        assert!(committed.saves.is_empty());
        assert_eq!(
            committed.last_commit.as_ref().unwrap().message,
            "first take"
        );

        fs::copy(
            Path::new(FIXTURES).join("Arranged Set.als"),
            project.set("Empty Set.als"),
        )
        .unwrap();
        repo.record_save(Path::new(&set)).unwrap();

        let changed = readout.read(&root, &set_id, "main").unwrap();
        assert_eq!(changed.saves.len(), 1);
        assert_eq!(changed.saves[0].file, "Empty Set.als");
        assert_eq!(changed.saves[0].push, crate::snapshot::SavePush::Pending);
        assert!(!changed.saves[0].unreadable);
        assert_eq!(changed.last_commit.unwrap().message, "first take");
    }
}
