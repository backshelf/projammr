//! Project resolution, repo binding, set adoption, and pending hub mutation replay.

use super::super::backend::Remote as RemoteBackend;
use super::super::hub::{self, Project};
use super::super::{Instance, Remote, RemoteError};
use super::{Bound, PushError};
use crate::repo::{PendingHubOp, PushSamples, PushedSet, RemoteBinding, Repo};

/// The instance `binding` names, when the remote is signed in to it.
pub(crate) fn signed_in_to(
    remote: &Remote,
    binding: &RemoteBinding,
) -> Result<Instance, PushError> {
    let bound = Instance::parse(&binding.instance)?;
    let signed_in = remote.client().instance();
    if bound != *signed_in {
        return Err(PushError::OtherInstance {
            bound: bound.url().to_string(),
            signed_in: signed_in.url().to_string(),
        });
    }
    Ok(bound)
}

/// Sets `remote`'s push-samples switch to `on` and caches the answer in `repo`'s config.
pub fn set_push_samples_on(
    repo: &Repo,
    remote: &dyn RemoteBackend,
    on: bool,
) -> Result<PushSamples, PushError> {
    let setting = remote.set_push_samples(on)?;
    repo.cache_push_samples(setting)?;
    Ok(setting)
}

/// Sets the bound hub repo's push-samples switch to `on` and caches the answer, the hub's whole setting, in the
/// repo's config. The hub is the record: nothing is cached until it has answered 2xx. An unbound repo is refused
/// before `open_remote` is called, so no credential store is touched for it; a remote signed in to another instance
/// and a user who cannot edit the repo are refused too.
pub fn set_push_samples(
    repo: &Repo,
    open_remote: impl FnOnce() -> Result<Remote, RemoteError>,
    on: bool,
) -> Result<PushSamples, PushError> {
    let binding = repo.remote_binding()?.ok_or(PushError::NotBound)?;
    let remote = open_remote()?;
    signed_in_to(&remote, &binding)?;
    let http = super::super::HttpRemote::new(&remote, binding.repo);
    set_push_samples_on(repo, &http, on)
}

/// Whether a push of `repo` sends sample objects: the hub's answer for the hub repo it is bound to, cached in the
/// repo's config. An unbound repo is refused.
pub fn pushes_samples(repo: &Repo, remote: &Remote) -> Result<bool, PushError> {
    let binding = repo.remote_binding()?.ok_or(PushError::NotBound)?;
    signed_in_to(remote, &binding)?;
    let setting = hub::repo(remote, binding.repo)?.push_samples();
    repo.cache_push_samples(setting)?;
    Ok(setting.pushing())
}

/// Resolves a project the signed-in user belongs to: by exact name first,
/// then case-insensitively, or the user's sole project when `name` is `None`.
pub fn resolve_project(remote: &Remote, name: Option<&str>) -> Result<Project, PushError> {
    choose_project(
        hub::projects(remote)?,
        name,
        remote.client().instance().host(),
    )
}

/// Resolves `project_name` (or the user's sole project when `None`), creates
/// or fetches the hub repo named after `repo`'s folder in that project, and
/// writes `[remote]` in `.dit/config.toml` (`dit init --project <name>`).
/// If `repo` is already bound to this instance, returns its existing binding
/// without creating a second hub repo.
pub fn bind_to_project(
    repo: &Repo,
    remote: &Remote,
    project_name: Option<&str>,
) -> Result<Bound, PushError> {
    if let Some(binding) = repo.remote_binding()? {
        signed_in_to(remote, &binding)?;
        let hub_repo = hub::repo(remote, binding.repo)?;
        let project = hub::projects(remote)?
            .into_iter()
            .find(|p| p.id == hub_repo.project_id)
            .map(|p| p.name)
            .unwrap_or_default();
        return Ok(Bound {
            project,
            repo_id: binding.repo,
        });
    }
    let (bound, _) = bind(repo, remote, project_name)?;
    Ok(bound)
}

/// Links a pushed set of `repo` to the hub track titled `title` (creating the
/// track in the repo's project if no non-archived track matches by title).
/// Intended for `dit commit --track <title>` after the set has been adopted/pushed.
pub fn link_set_track(
    repo: &Repo,
    remote: &Remote,
    set_id: &str,
    title: &str,
) -> Result<hub::AssignedTrack, PushError> {
    let binding = repo.remote_binding()?.ok_or(PushError::NotBound)?;
    signed_in_to(remote, &binding)?;
    let hub_repo = hub::repo(remote, binding.repo)?;
    let session_id = match repo.pushed_to(set_id, &binding)? {
        Some(pushed) => pushed.session_id,
        None => hub_repo
            .sets
            .iter()
            .find(|set| set.dit_set_id == set_id)
            .map(|set| set.session_id)
            .ok_or_else(|| PushError::NoSuchSet(set_id.to_string()))?,
    };
    Ok(hub::assign_track_by_title(
        remote,
        hub_repo.project_id,
        session_id,
        title,
    )?)
}

/// Creates the hub repo for an unbound repo, named after its folder, in the chosen project, and binds the repo to it.
pub(super) fn bind(
    repo: &Repo,
    remote: &Remote,
    project: Option<&str>,
) -> Result<(Bound, RemoteBinding), PushError> {
    let project = choose_project(
        hub::projects(remote)?,
        project,
        remote.client().instance().host(),
    )?;
    let binding = bind_project(repo, remote, project.id)?;
    let bound = Bound {
        project: project.name,
        repo_id: binding.repo,
    };
    Ok((bound, binding))
}

/// Creates the hub repo for an unbound repo, named after its folder, in the project `project_id`, and binds the repo
/// to it.
pub(crate) fn bind_project(
    repo: &Repo,
    remote: &Remote,
    project_id: i64,
) -> Result<RemoteBinding, PushError> {
    let name = repo
        .root()
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let local_path = repo.root().to_string_lossy();
    let repo_id = hub::create_repo(remote, project_id, &name, Some(local_path.as_ref()))?;
    let binding = RemoteBinding {
        instance: remote.client().instance().url().to_string(),
        repo: repo_id,
    };
    repo.bind_remote(&binding)?;
    Ok(binding)
}

/// The project named `name`, exactly or else ignoring case; without a name, the user's only project.
fn choose_project(
    projects: Vec<Project>,
    name: Option<&str>,
    host: &str,
) -> Result<Project, PushError> {
    if projects.is_empty() {
        return Err(PushError::NoProjects {
            host: host.to_string(),
        });
    }
    let Some(name) = name else {
        return match <[Project; 1]>::try_from(projects) {
            Ok([only]) => Ok(only),
            Err(projects) => Err(PushError::SeveralProjects(
                projects.into_iter().map(|project| project.name).collect(),
            )),
        };
    };
    let folded = name.to_lowercase();
    let at = projects
        .iter()
        .position(|project| project.name == name)
        .or_else(|| {
            projects
                .iter()
                .position(|project| project.name.to_lowercase() == folded)
        });
    match at {
        Some(at) => Ok(projects.into_iter().nth(at).expect("a found position")),
        None => Err(PushError::NoSuchProject {
            name: name.to_string(),
            host: host.to_string(),
        }),
    }
}

pub(super) fn replay_pending_hub_ops(
    repo: &Repo,
    remote: &dyn RemoteBackend,
    binding: &RemoteBinding,
    set_filter: Option<&str>,
) -> Result<(), PushError> {
    let ops = repo.pending_hub_ops(binding)?;
    if ops.is_empty() {
        return Ok(());
    }
    let sets = repo.sets()?;
    let mut remaining = Vec::new();
    let mut iter = ops.into_iter();
    while let Some(op) = iter.next() {
        let op_set_id = match &op {
            PendingHubOp::RenameSet { set_id, .. }
            | PendingHubOp::RenameBranch { set_id, .. }
            | PendingHubOp::DeleteBranch { set_id, .. } => set_id.as_str(),
        };
        if let Some(filter) = set_filter
            && filter != op_set_id
        {
            remaining.push(op);
            continue;
        }
        let result = match &op {
            PendingHubOp::RenameSet {
                set_id,
                name,
                local_filepath,
            } => {
                let rel = sets.get(set_id).map_or(name.as_str(), String::as_str);
                remote.rename_set(set_id, name, rel, local_filepath.as_deref())
            }
            PendingHubOp::RenameBranch {
                set_id,
                old_name,
                new_name,
            } => remote.rename_branch(set_id, old_name, new_name),
            PendingHubOp::DeleteBranch { set_id, branch } => remote.delete_branch(set_id, branch),
        };
        match result {
            Ok(()) | Err(RemoteError::Refused { status: 404, .. }) => {
                let mut left = remaining.clone();
                left.extend(iter.clone());
                repo.write_pending_hub_ops(binding, &left)?;
            }
            Err(error) => return Err(PushError::Remote(error)),
        }
    }
    Ok(())
}

/// Adopts a set into `remote` and records its session, with nothing pushed yet.
pub(super) fn adopt(
    repo: &Repo,
    remote: &dyn RemoteBackend,
    binding: &RemoteBinding,
    set_id: &str,
    main_rel: &str,
) -> Result<PushedSet, PushError> {
    let file_name = main_rel.rsplit('/').next().unwrap_or(main_rel);
    let local_path = repo.root().to_string_lossy();
    let local_filepath = repo.root().join(main_rel).to_string_lossy().into_owned();
    let pushed = PushedSet {
        instance: binding.instance.clone(),
        repo_id: binding.repo,
        session_id: remote.adopt_set(
            set_id,
            file_name,
            main_rel,
            Some(local_path.as_ref()),
            Some(local_filepath.as_str()),
        )?,
        branches: Default::default(),
    };
    repo.write_pushed(set_id, &pushed)?;
    Ok(pushed)
}
