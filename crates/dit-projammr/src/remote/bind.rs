//! Project resolution, repo binding, track linking, and project-binding push helpers.

use std::ops::ControlFlow;

use dit_core::remote::{
    self, Bound, PushError, PushOptions, PushProgress, PushReport, Remote, signed_in_to,
};
use dit_core::repo::{RemoteBinding, Repo};

use super::hub::{self, AssignedTrack, Project};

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
/// writes `[remote]` in `.dit/config.toml`.
/// If `repo` is already bound to this instance, returns its existing binding
/// without creating a second hub repo.
pub fn bind_to_project(
    repo: &Repo,
    remote: &Remote,
    project_name: Option<&str>,
) -> Result<Bound, PushError> {
    if let Some(binding) = repo.remote_binding()? {
        signed_in_to(remote, &binding)?;
        let hub_repo = remote::get_repo(remote, binding.repo)?;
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
pub fn link_set_track(
    repo: &Repo,
    remote: &Remote,
    set_id: &str,
    title: &str,
) -> Result<AssignedTrack, PushError> {
    let binding = repo.remote_binding()?.ok_or(PushError::NotBound)?;
    signed_in_to(remote, &binding)?;
    let hub_repo = remote::get_repo(remote, binding.repo)?;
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

/// Pushes `repo` to its bound hub repo, binding it first to `project` (or the user's sole project)
/// when unbound.
pub fn push_to_project(
    repo: &Repo,
    remote: &Remote,
    project: Option<&str>,
    options: &PushOptions,
) -> Result<PushReport, PushError> {
    push_to_project_observed(repo, remote, project, options, &mut |_| {
        ControlFlow::Continue(())
    })
}

/// [`push_to_project`] with a progress observer that can cancel between steps.
pub fn push_to_project_observed(
    repo: &Repo,
    remote: &Remote,
    project: Option<&str>,
    options: &PushOptions,
    observer: &mut dyn FnMut(PushProgress) -> ControlFlow<()>,
) -> Result<PushReport, PushError> {
    let bound = if repo.remote_binding()?.is_none() {
        let (bound, _) = bind(repo, remote, project)?;
        Some(bound)
    } else {
        None
    };
    let mut report = remote::push_observed(repo, remote, options, observer)?;
    if report.bound.is_none() {
        report.bound = bound;
    }
    Ok(report)
}

/// Creates the hub repo for an unbound repo, named after its folder, in the chosen project, and binds the repo to it.
pub(crate) fn bind(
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
pub fn bind_project(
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
