//! `dit adopt`: binds this repo to a hub project and adopts its sets into hub sessions or tracks.

use std::path::Path;

use dit_core::remote::{self, NOT_REGISTERED_CODE, Remote, RemoteError, SetAdoption, SetTarget};
use dit_core::repo::{PushedSet, RemoteBinding};
use dit_core::{Repo, RepoList};
use serde::{Deserialize, Serialize};

use crate::commands::{CliError, open, record, resolve, working_files};
use crate::context::Context;

/// Outcome for a single set during `dit adopt`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AdoptStatus {
    Adopted,
    AlreadyAdopted,
    Taken,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdoptedSetRow {
    pub set_id: String,
    pub file: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<i64>,
    pub status: AdoptStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdoptResult {
    pub repo_id: i64,
    pub project: String,
    pub sets: Vec<AdoptedSetRow>,
    #[serde(skip)]
    pub host: String,
    #[serde(skip)]
    pub bound_now: bool,
    #[serde(skip)]
    pub refusal: Option<String>,
}

pub struct AdoptOptions<'a> {
    pub set: Option<&'a str>,
    pub project: Option<&'a str>,
    pub target: Option<SetTarget>,
}

/// Adopts this repo's sets (or a single named set) onto the hub.
pub fn adopt(
    cx: &mut Context,
    cwd: &Path,
    options: AdoptOptions<'_>,
) -> Result<AdoptResult, CliError> {
    let repo = open(cx, cwd)?;

    // Discover newly added set files when adopting the whole repo.
    if options.set.is_none() {
        for path in repo.daw().find_sets(repo.root())? {
            record(cx, &repo, &path)?;
        }
    }

    let all_sets = repo.sets()?;
    let selected: Vec<(String, String)> = match options.set {
        Some(name) => {
            let file = resolve(&working_files(&repo)?, name)?;
            let main_rel = all_sets
                .get(&file.set_id)
                .cloned()
                .unwrap_or_else(|| file.file.clone());
            vec![(file.set_id, main_rel)]
        }
        None => all_sets.into_iter().collect(),
    };

    if matches!(options.target, Some(SetTarget::Session(_))) && selected.len() > 1 {
        return Err(CliError(
            "--session can only be used with a single set; pass a <set> name.".to_string(),
        ));
    }

    let remote = cx.remote.open().map_err(|e| CliError(e.to_string()))?;
    let host = remote.client().instance().host().to_string();

    let was_bound = repo.remote_binding()?.is_some();
    let (project_id, project_name, binding) = ensure_bound(&repo, &remote, options.project)?;

    // Keep the app's repo list up to date (best-effort).
    if let Ok(config) = cx.remote.config_path() {
        let _ = RepoList::update(&config.with_file_name("repos.toml"), |list| {
            list.add(repo.root())
        });
    }

    let mut rows = Vec::with_capacity(selected.len());
    if let Some(target) = options.target {
        let already: Vec<bool> = selected
            .iter()
            .map(|(set_id, _)| Ok(repo.pushed_to(set_id, &binding)?.is_some()))
            .collect::<Result<_, CliError>>()?;
        let targets: Vec<(String, SetTarget)> = selected
            .iter()
            .map(|(set_id, _)| (set_id.clone(), target.clone()))
            .collect();
        let adoption = remote::adopt_sets(&repo, &remote, project_id, &targets, false)?;
        for (((set_id, file), was_adopted), (_, outcome)) in
            selected.into_iter().zip(already).zip(adoption.sets)
        {
            match outcome {
                SetAdoption::Adopted { session_id } => rows.push(AdoptedSetRow {
                    set_id,
                    file,
                    session_id: Some(session_id),
                    status: if was_adopted {
                        AdoptStatus::AlreadyAdopted
                    } else {
                        AdoptStatus::Adopted
                    },
                    error: None,
                }),
                SetAdoption::Taken { message } => rows.push(AdoptedSetRow {
                    set_id,
                    file,
                    session_id: None,
                    status: AdoptStatus::Taken,
                    error: Some(message),
                }),
            }
        }
    } else {
        for (set_id, main_rel) in selected {
            if let Some(pushed) = repo.pushed_to(&set_id, &binding)? {
                rows.push(AdoptedSetRow {
                    set_id,
                    file: main_rel,
                    session_id: Some(pushed.session_id),
                    status: AdoptStatus::AlreadyAdopted,
                    error: None,
                });
                continue;
            }
            match adopt_standalone(&repo, &remote, &binding, &set_id, &main_rel)? {
                SetAdoption::Adopted { session_id } => rows.push(AdoptedSetRow {
                    set_id,
                    file: main_rel,
                    session_id: Some(session_id),
                    status: AdoptStatus::Adopted,
                    error: None,
                }),
                SetAdoption::Taken { message } => rows.push(AdoptedSetRow {
                    set_id,
                    file: main_rel,
                    session_id: None,
                    status: AdoptStatus::Taken,
                    error: Some(message),
                }),
            }
        }
    }

    let taken_count = rows
        .iter()
        .filter(|row| row.status == AdoptStatus::Taken)
        .count();
    let refusal = (taken_count > 0).then(|| {
        format!(
            "{taken_count} {} could not be adopted.",
            if taken_count == 1 { "set" } else { "sets" }
        )
    });

    Ok(AdoptResult {
        repo_id: binding.repo,
        project: project_name,
        sets: rows,
        host,
        bound_now: !was_bound,
        refusal,
    })
}

fn ensure_bound(
    repo: &Repo,
    remote: &Remote,
    project: Option<&str>,
) -> Result<(i64, String, RemoteBinding), CliError> {
    if let Some(binding) = repo.remote_binding()? {
        let bound_instance = dit_core::remote::Instance::parse(&binding.instance)
            .map_err(|e| CliError(e.to_string()))?;
        let signed_in = remote.client().instance();
        if bound_instance != *signed_in {
            return Err(CliError(format!(
                "This repo pushes to {}; dit is signed in to {}. Run dit login {}.",
                bound_instance.url(),
                signed_in.url(),
                bound_instance.url()
            )));
        }
        let hub_repo =
            remote::get_repo(remote, binding.repo).map_err(|e| CliError(e.to_string()))?;
        let project_name = remote::projects(remote)
            .map_err(|e| CliError(e.to_string()))?
            .into_iter()
            .find(|p| p.id == hub_repo.project_id)
            .map(|p| p.name)
            .unwrap_or_default();
        return Ok((hub_repo.project_id, project_name, binding));
    }

    let chosen = remote::resolve_project(remote, project)?;
    let bound = remote::bind_to_project(repo, remote, Some(&chosen.name))?;
    let binding = repo
        .remote_binding()?
        .ok_or_else(|| CliError("Repo binding was not written.".to_string()))?;
    Ok((chosen.id, bound.project, binding))
}

fn adopt_standalone(
    repo: &Repo,
    remote: &Remote,
    binding: &RemoteBinding,
    set_id: &str,
    main_rel: &str,
) -> Result<SetAdoption, CliError> {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body<'a> {
        dit_set_id: &'a str,
        file_name: &'a str,
        local_path: &'a str,
        local_filepath: &'a str,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Adopted {
        session_id: i64,
    }

    let file_name = main_rel.rsplit('/').next().unwrap_or(main_rel);
    let local_path = repo.root().to_string_lossy();
    let local_filepath = repo.root().join(main_rel).to_string_lossy().into_owned();
    let path = format!("/repos/{}/sets", binding.repo);
    match remote.post::<Adopted>(
        &path,
        &Body {
            dit_set_id: set_id,
            file_name,
            local_path: local_path.as_ref(),
            local_filepath: &local_filepath,
        },
    ) {
        Ok(adopted) => {
            repo.write_pushed(
                set_id,
                &PushedSet {
                    instance: binding.instance.clone(),
                    repo_id: binding.repo,
                    session_id: adopted.session_id,
                    branches: Default::default(),
                },
            )?;
            Ok(SetAdoption::Adopted {
                session_id: adopted.session_id,
            })
        }
        Err(RemoteError::Refused {
            status: 409,
            code,
            message,
            ..
        }) if code.as_deref() != Some(NOT_REGISTERED_CODE) => Ok(SetAdoption::Taken { message }),
        Err(error) => Err(CliError(error.to_string())),
    }
}
