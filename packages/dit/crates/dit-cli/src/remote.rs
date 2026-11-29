//! `dit remote`, `dit remote -v`, and `dit remote set <url>`.

use std::path::Path;

use dit_core::remote::{self, RebindError, Rebound};
use serde::Serialize;

use crate::commands::{CliError, open};
use crate::context::Context;

impl From<RebindError> for CliError {
    fn from(error: RebindError) -> Self {
        CliError(error.to_string())
    }
}

/// What `dit remote` / `dit remote -v` reports from `.dit/config.toml` (offline).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteShowResult {
    pub bound: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instance: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip)]
    pub verbose: bool,
}

/// Shows the repo's remote binding offline (`dit remote` / `dit remote -v`).
pub fn show(cx: &Context, cwd: &Path, verbose: bool) -> Result<RemoteShowResult, CliError> {
    let repo = open(cx, cwd)?;
    match repo.remote_binding()? {
        Some(binding) => {
            let instance = binding.instance.trim_end_matches('/').to_string();
            let url = format!("{instance}/repos/{}", binding.repo);
            Ok(RemoteShowResult {
                bound: true,
                name: Some("hub".to_string()),
                instance: Some(instance),
                repo_id: Some(binding.repo),
                url: Some(url),
                verbose,
            })
        }
        None => Ok(RemoteShowResult {
            bound: false,
            name: None,
            instance: None,
            repo_id: None,
            url: None,
            verbose,
        }),
    }
}

/// Binds the repo to the instance at `url`, keeping the hub repo it pushes to.
pub fn set(cx: &Context, cwd: &Path, url: &str) -> Result<Rebound, CliError> {
    let repo = open(cx, cwd)?;
    Ok(remote::rebind(&repo, url, || cx.remote.open())?)
}
