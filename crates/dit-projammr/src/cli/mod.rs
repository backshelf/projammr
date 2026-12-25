//! `dit-projammr`: Projammr-specific subcommands invoked either directly (`dit-projammr <cmd>`)
//! or via `dit`'s git-style external subcommand dispatch (`dit projammr <cmd>`).

pub mod adopt;
pub mod backfill;
pub mod comments;
pub mod cover;
mod interrupt;
pub mod output;
pub mod renders;

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::{Args, Parser, Subcommand, ValueEnum};
use dit_cli::commands::{open, resolve, working_files};
use dit_cli::push::{PushResult, push_to_hub};
use dit_cli::{CliError, Context, Done, Env, RemoteSource, SystemRemote, finish};
use dit_core::RemoteTarget;
use dit_core::remote::{PushError, PushOptions, Remote, RemoteError, TokenStore};
use serde::Serialize;

use crate::daemon::backfill::{BackfillControl, TrackMatchPolicy};
use crate::daemon::renders::RenderControl;
use crate::remote::{
    AssignedTrack, CoverTarget, SetTarget, attach_machine_registration, link_set_track,
    push_to_project,
};

/// Wraps any [`RemoteSource`] so opened [`Remote`] connections automatically register the machine
/// on Projammr when receiving HTTP 409 `machine_not_registered`.
pub struct ProjammrRemote<'a>(pub &'a dyn RemoteSource);

impl RemoteSource for ProjammrRemote<'_> {
    fn config_path(&self) -> Result<PathBuf, RemoteError> {
        self.0.config_path()
    }

    fn tokens(&self) -> Result<Box<dyn TokenStore>, RemoteError> {
        self.0.tokens()
    }

    fn open(&self) -> Result<Remote, RemoteError> {
        self.0.open().map(attach_machine_registration)
    }
}

/// Execution context for `dit-projammr` commands, extending [`dit_cli::Context`] with optional
/// live controls from Projammr Desktop (`RenderControl` and `BackfillControl`).
pub struct ProjammrContext<'a> {
    pub cli: Context<'a>,
    pub renders: Option<&'a dyn RenderControl>,
    pub backfill: Option<&'a dyn BackfillControl>,
}

impl<'a> ProjammrContext<'a> {
    pub fn new(env: Env, err: &'a mut dyn Write, remote: &'a dyn RemoteSource) -> Self {
        ProjammrContext {
            cli: Context::new(env, err, remote),
            renders: None,
            backfill: None,
        }
    }
}

#[derive(Parser)]
#[command(
    name = "dit-projammr",
    version,
    about = "Projammr extensions for dit (adopt, backfill, comments, cover, renders)"
)]
pub struct Cli {
    /// Print the result as JSON.
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
pub enum Command {
    /// Adopt this repo and its sets onto a Projammr project.
    Adopt {
        /// A set file name, with or without its extension; every set when left out.
        set: Option<String>,
        /// The project to adopt into; your only project (or the repo's bound project) when left out.
        #[arg(long)]
        project: Option<String>,
        /// Adopt the set into this existing hub session id.
        #[arg(long, value_name = "ID", conflicts_with_all = ["track", "new_track"])]
        session: Option<i64>,
        /// Adopt into a new session on this existing hub track id.
        #[arg(long, value_name = "ID", conflicts_with_all = ["session", "new_track"])]
        track: Option<i64>,
        /// Create a new track with this title and adopt into it.
        #[arg(long, value_name = "TITLE", conflicts_with_all = ["session", "track"])]
        new_track: Option<String>,
    },
    /// Link a pushed set's hub session to a Projammr track by title (creating the track when absent).
    LinkTrack {
        /// Track title to link to.
        title: String,
        /// A set file name, with or without its extension.
        set: Option<String>,
    },
    /// Push this repo to Projammr, binding it to a project first when unbound.
    Push {
        /// A set file name, with or without its extension.
        set: Option<String>,
        /// The project to create this repo in on its first push.
        #[arg(long)]
        project: Option<String>,
    },
    /// Read and post Projammr comments for a bound session through dit's hub connection.
    Comments {
        #[command(subcommand)]
        command: CommentsCommand,
    },
    /// Upload and set cover artwork on a track, collection or project.
    Cover {
        #[command(subcommand)]
        command: CoverCommand,
    },
    /// The audio renders the dit app found beside your projects: with no subcommand, the list.
    Renders {
        #[command(subcommand)]
        command: Option<RendersCommand>,
    },
    /// Bring the Live projects you already have into Projammr, oldest saves and all. With no
    /// folder, list the project folders found; with folders, bring them in.
    Backfill {
        /// The project folders to bring in.
        folders: Vec<PathBuf>,
        /// The folders to search for projects when listing, instead of Live's own and Music.
        #[arg(long = "in", value_name = "ROOT", conflicts_with = "folders")]
        roots: Vec<PathBuf>,
        /// The project on the instance to bring them into: the last one used, or your only one, when left out.
        #[arg(long, value_name = "ID")]
        project: Option<i64>,
        /// Match existing tracks only by exact title (case-insensitive) instead of fuzzy matching.
        #[arg(
            long,
            conflicts_with_all = ["create_new", "match_threshold", "roots"]
        )]
        no_fuzzy_match: bool,
        /// Always create a fresh track for each folder's unmatched sets rather than attaching to an existing track.
        #[arg(
            long,
            conflicts_with_all = ["no_fuzzy_match", "match_threshold", "roots"]
        )]
        create_new: bool,
        /// Custom fuzzy track-matching threshold in 0..1 (default 0.6).
        #[arg(
            long,
            value_name = "SCORE",
            conflicts_with_all = ["no_fuzzy_match", "create_new", "roots"]
        )]
        match_threshold: Option<f64>,
        /// Number of independent project folders to push concurrently (1..=4, default 1).
        #[arg(long, default_value_t = 1, value_name = "N", conflicts_with = "roots")]
        concurrency: usize,
    },
}

#[derive(Subcommand)]
pub enum CoverCommand {
    /// Stream a local image file to the instance and pin it on a track, collection or project.
    Set {
        /// The local image file to upload.
        file: PathBuf,
        #[command(flatten)]
        target: CoverTargetArgs,
    },
}

#[derive(Args)]
#[group(required = true, multiple = false)]
pub struct CoverTargetArgs {
    /// Pin the cover on this track id.
    #[arg(long, value_name = "ID")]
    track: Option<i64>,
    /// Pin the cover on this collection id.
    #[arg(long, value_name = "ID")]
    collection: Option<i64>,
    /// Pin the cover on this project id.
    #[arg(long, value_name = "ID")]
    project: Option<i64>,
}

impl CoverTargetArgs {
    fn into_target(self) -> CoverTarget {
        if let Some(id) = self.track {
            CoverTarget::Track(id)
        } else if let Some(id) = self.collection {
            CoverTarget::Collection(id)
        } else {
            CoverTarget::Project(self.project.expect("clap group requires one target"))
        }
    }
}

#[derive(Subcommand)]
pub enum CommentsCommand {
    /// Resolve the preferred comment target (`track_audio` or `session`) for a hub session id.
    Target {
        /// The bound hub session id.
        #[arg(long, value_name = "ID")]
        session: i64,
    },
    /// Resolve the preferred comment target for a hub session id and fetch its comments.
    List {
        /// The bound hub session id.
        #[arg(long, value_name = "ID")]
        session: i64,
    },
    /// Post a comment on a track audio version or session.
    Add {
        /// Target type (`track_audio` or `session`).
        #[arg(long = "target-type")]
        target_type: CommentTargetArg,
        /// Target entity id.
        #[arg(long = "target-id", value_name = "ID")]
        target_id: i64,
        /// Comment body text.
        #[arg(long)]
        content: String,
        /// Optional waveform timestamp in milliseconds.
        #[arg(long = "position-ms", value_name = "MS")]
        position_ms: Option<i64>,
    },
}

#[derive(Clone, Copy, ValueEnum)]
pub enum CommentTargetArg {
    #[value(name = "track_audio")]
    TrackAudio,
    #[value(name = "session")]
    Session,
}

impl From<CommentTargetArg> for comments::CommentTargetType {
    fn from(arg: CommentTargetArg) -> Self {
        match arg {
            CommentTargetArg::TrackAudio => comments::CommentTargetType::TrackAudio,
            CommentTargetArg::Session => comments::CommentTargetType::Session,
        }
    }
}

#[derive(Subcommand)]
pub enum RendersCommand {
    /// Add a render to the instance as a version of its session's track.
    Accept {
        /// The render's id, as `dit-projammr renders` lists it.
        id: u64,
        /// The instance's session to add it to, when not the one it was proposed for.
        #[arg(long, value_name = "SESSION")]
        set: Option<i64>,
    },
    /// Say a render is not a bounce: it is never proposed again, whatever it is renamed or moved to.
    Reject {
        /// The render's id, as `dit-projammr renders` lists it.
        id: u64,
        /// Also propose nothing from the folder it is in.
        #[arg(long)]
        never_here: bool,
    },
    /// Stream a local audio file to the instance and attach it as a version of a track.
    Add {
        /// The local audio file to upload.
        file: PathBuf,
        /// The track id to attach the audio version to.
        #[arg(long, value_name = "ID")]
        track: i64,
        /// Optional session id to record as the bounce's source session.
        #[arg(long, value_name = "ID")]
        session: Option<i64>,
        /// Pin the uploaded version as the track's primary audio.
        #[arg(long)]
        primary: bool,
    },
    /// Scan a directory of historical bounces, score them against pushed sessions, and optionally upload them.
    Scan {
        /// Directory to scan recursively for audio bounces.
        dir: PathBuf,
        /// Preview proposed matches without uploading (default when --apply is not passed).
        #[arg(long, conflicts_with = "apply")]
        dry_run: bool,
        /// Upload and attach all matched renders that pass the confidence threshold.
        #[arg(long, conflicts_with = "dry_run")]
        apply: bool,
        /// Minimum confidence score in 0..=1 (default 0.45).
        #[arg(long, value_name = "SCORE")]
        min_confidence: Option<f64>,
        /// Maximum file size to upload in MiB (0 for no limit; defaults to user config).
        #[arg(long, value_name = "MB")]
        max_upload_mb: Option<u64>,
        /// Treat this directory as an authoritative DAW export folder for locality scoring (repeatable).
        #[arg(long = "export-dir", value_name = "DIR")]
        export_dirs: Vec<PathBuf>,
    },
}

/// Returns true when `argv` invokes a Projammr-owned command (used by Projammr Desktop's IPC
/// dispatcher to route Projammr commands to [`handle`] and generic commands to `dit_cli`).
pub fn is_projammr_command(argv: &[String]) -> bool {
    let mut iter = argv.iter().filter(|arg| !arg.starts_with('-'));
    let Some(first) = iter.next() else {
        return false;
    };
    match first.as_str() {
        "projammr" | "adopt" | "comments" | "cover" | "renders" | "link-track" | "push" => true,
        "backfill" => {
            // Generic `dit backfill [--in <ROOT>...]` lists folders; any folder arg or hub flag
            // routes to Projammr's hub-binding backfill.
            let has_hub_flag = argv.iter().any(|arg| {
                matches!(
                    arg.as_str(),
                    "--project"
                        | "--no-fuzzy-match"
                        | "--create-new"
                        | "--match-threshold"
                        | "--concurrency"
                ) || arg.starts_with("--project=")
                    || arg.starts_with("--match-threshold=")
                    || arg.starts_with("--concurrency=")
            });
            has_hub_flag || iter.next().is_some()
        }
        _ => false,
    }
}

/// Runs `cli` in `cwd`.
pub fn run(cli: Cli, cwd: &Path, cx: &mut ProjammrContext) -> Result<Done, CliError> {
    let mut refusal = None;
    let text = match cli.command {
        Command::Adopt {
            set,
            project,
            session,
            track,
            new_track,
        } => {
            let target = session
                .map(SetTarget::Session)
                .or_else(|| track.map(SetTarget::Track))
                .or_else(|| new_track.map(SetTarget::NewTrack));
            let result = adopt::adopt(
                &mut cx.cli,
                cwd,
                adopt::AdoptOptions {
                    set: set.as_deref(),
                    project: project.as_deref(),
                    target,
                },
            )?;
            refusal = result.refusal.clone();
            render(cli.json, &result, output::adopt)
        }
        Command::LinkTrack { title, set } => {
            let assigned = link_track_cmd(&cx.cli, cwd, &title, set.as_deref())?;
            render(cli.json, &assigned, output::link_track)
        }
        Command::Push { set, project } => {
            let result = push_cmd(&cx.cli, cwd, set.as_deref(), project.as_deref())?;
            refusal = result.refused.as_deref().map(dit_cli::output::push_refusal);
            render(cli.json, &result, dit_cli::output::push)
        }
        Command::Comments { command } => match command {
            CommentsCommand::Target { session } => render(
                cli.json,
                &comments::resolve_target(&cx.cli, session)?,
                output::comment_target,
            ),
            CommentsCommand::List { session } => render(
                cli.json,
                &comments::list(&cx.cli, session)?,
                output::comment_list,
            ),
            CommentsCommand::Add {
                target_type,
                target_id,
                content,
                position_ms,
            } => render(
                cli.json,
                &comments::add(
                    &cx.cli,
                    target_type.into(),
                    target_id,
                    &content,
                    position_ms,
                )?,
                output::comment_added,
            ),
        },
        Command::Cover {
            command: CoverCommand::Set { file, target },
        } => render(
            cli.json,
            &cover::set(&mut cx.cli, cwd, &file, target.into_target())?,
            output::cover_set,
        ),
        Command::Renders { command } => match command {
            None => {
                let listed = renders::list(cx)?;
                if cli.json && listed.stale {
                    cx.cli.say(renders::STALE_LINE);
                }
                render(cli.json, &listed, output::renders)
            }
            Some(RendersCommand::Accept { id, set }) => {
                let accepted = renders::accept(cx, id, set)?;
                refusal = output::render_refusal(&accepted);
                render(cli.json, &accepted, output::render_accepted)
            }
            Some(RendersCommand::Reject { id, never_here }) => render(
                cli.json,
                &renders::reject(cx, id, never_here)?,
                output::render_rejected,
            ),
            Some(RendersCommand::Add {
                file,
                track,
                session,
                primary,
            }) => render(
                cli.json,
                &renders::add(&mut cx.cli, cwd, &file, track, session, primary)?,
                output::render_added,
            ),
            Some(RendersCommand::Scan {
                dir,
                dry_run: _,
                apply,
                min_confidence,
                max_upload_mb,
                export_dirs,
            }) => {
                let scanned = renders::scan(
                    &mut cx.cli,
                    cwd,
                    &dir,
                    apply,
                    min_confidence,
                    max_upload_mb,
                    &export_dirs,
                )?;
                refusal = output::render_scan_refusal(&scanned);
                render(cli.json, &scanned, output::render_scan)
            }
        },
        Command::Backfill { folders, roots, .. } if folders.is_empty() => render(
            cli.json,
            &dit_cli::backfill::list(&mut cx.cli, cwd, &roots)?,
            dit_cli::output::backfill_list,
        ),
        Command::Backfill {
            folders,
            project,
            no_fuzzy_match,
            create_new,
            match_threshold,
            concurrency,
            ..
        } => {
            let match_policy = if create_new {
                TrackMatchPolicy::CreateNew
            } else if no_fuzzy_match {
                TrackMatchPolicy::Exact
            } else if let Some(threshold) = match_threshold {
                TrackMatchPolicy::Fuzzy(threshold)
            } else {
                TrackMatchPolicy::default()
            };
            let result = backfill::run(
                cx,
                cwd,
                &folders,
                backfill::RunOptions {
                    project,
                    match_policy,
                    concurrency,
                },
            )?;
            refusal = result.refusal.clone();
            render(cli.json, &result, output::backfill_result)
        }
    };
    Ok(Done { text, refusal })
}

fn link_track_cmd(
    cx: &Context,
    cwd: &Path,
    title: &str,
    set: Option<&str>,
) -> Result<AssignedTrack, CliError> {
    let repo = open(cx, cwd)?;
    let files = working_files(&repo)?;
    let set_id = match set {
        Some(name) => resolve(&files, name)?.set_id,
        None => {
            let mut ids: Vec<String> = repo.sets()?.into_keys().collect();
            if ids.len() != 1 {
                return Err(CliError(
                    "Several sets in this repo; pass a <set> name.".to_string(),
                ));
            }
            ids.pop().unwrap()
        }
    };
    let remote = cx.remote.open().map_err(|e| CliError(e.to_string()))?;
    link_set_track(&repo, &remote, &set_id, title).map_err(|e| CliError(e.to_string()))
}

fn push_cmd(
    cx: &Context,
    cwd: &Path,
    set: Option<&str>,
    project: Option<&str>,
) -> Result<PushResult, CliError> {
    let repo = open(cx, cwd)?;
    let set = match set {
        Some(name) => Some(resolve(&working_files(&repo)?, name)?.set_id),
        None => None,
    };
    let options = PushOptions {
        set,
        skip_samples: false,
        saves_only: false,
    };
    if matches!(repo.remote_target()?, Some(RemoteTarget::Folder(_))) {
        if project.is_some() {
            return Err(CliError(
                "This repo pushes to a folder remote, so `--project` cannot be used.".to_string(),
            ));
        }
        return push_to_hub(cx, &repo, &options).map_err(|failure| CliError(failure.to_string()));
    }
    let remote = cx.remote.open().map_err(|e| CliError(e.to_string()))?;
    let (report, refused) = match push_to_project(&repo, &remote, project, &options) {
        Ok(report) => (report, None),
        Err(PushError::StorageLimit { message, report }) => (*report, Some(message)),
        Err(PushError::SeveralProjects(projects)) => {
            return Err(CliError(format!(
                "You're in several projects ({}). Run dit projammr push --project <name>.",
                projects.join(", ")
            )));
        }
        Err(error) => return Err(CliError(error.to_string())),
    };
    let files = repo.sets()?;
    Ok(PushResult {
        report,
        refused,
        host: remote.client().instance().host().to_string(),
        files,
    })
}

fn render<T: Serialize>(json: bool, result: &T, human: fn(&T) -> String) -> String {
    if json {
        dit_cli::output::json(result)
    } else {
        human(result)
    }
}

/// Runs a `dit-projammr` command line sent over IPC or invoked by an embedding app.
/// Accepts either `["projammr", <cmd>, ...]` or `[<cmd>, ...]` directly.
pub fn handle(
    run: dit_ipc::Run,
    err: &mut dyn Write,
    remote: &dyn RemoteSource,
    renders: Option<&dyn RenderControl>,
    backfill: Option<&dyn BackfillControl>,
) -> dit_ipc::Done {
    let stripped = strip_projammr_prefix(&run.argv);
    let argv = std::iter::once("dit-projammr".to_string()).chain(stripped);
    let cli = match Cli::try_parse_from(argv) {
        Ok(cli) => cli,
        Err(error) if !error.use_stderr() => {
            return dit_ipc::Done {
                stdout: error.to_string(),
                code: 0,
                refusal: None,
            };
        }
        Err(error) => {
            return dit_ipc::Done {
                stdout: String::new(),
                code: error.exit_code(),
                refusal: Some(error.to_string().trim_end().to_string()),
            };
        }
    };
    let proj_remote = ProjammrRemote(remote);
    let mut cx = ProjammrContext::new(run.env, err, &proj_remote);
    cx.renders = renders;
    cx.backfill = backfill;
    finish(self::run(cli, &run.cwd, &mut cx))
}

fn strip_projammr_prefix(argv: &[String]) -> Vec<String> {
    let mut out = Vec::with_capacity(argv.len());
    let mut stripped_one = false;
    for arg in argv {
        if !stripped_one && !arg.starts_with('-') && arg == "projammr" {
            stripped_one = true;
            continue;
        }
        out.push(arg.clone());
    }
    out
}

/// Entry point for the `dit-projammr` binary.
pub fn main_process() -> ExitCode {
    let cli = Cli::parse();
    let done = match std::env::current_dir() {
        Ok(cwd) => match served(&cwd) {
            Ok(Some(done)) => done,
            Ok(None) => locally(cli, &cwd),
            Err(error) => finish(Err(error)),
        },
        Err(error) => finish(Err(CliError(format!("current folder: {error}")))),
    };
    let _ = io::stdout().write_all(done.stdout.as_bytes());
    if let Some(refusal) = done.refusal {
        eprintln!("{refusal}");
    }
    ExitCode::from(u8::try_from(done.code).unwrap_or(1))
}

fn locally(cli: Cli, cwd: &Path) -> dit_ipc::Done {
    let mut stderr = io::stderr();
    let remote = ProjammrRemote(&SystemRemote);
    let mut cx = ProjammrContext::new(Env::from_process(), &mut stderr, &remote);
    finish(run(cli, cwd, &mut cx))
}

/// Hands the command to a running Projammr Desktop app over `dit.sock`; returns `Ok(None)` when no
/// app is running or when a headless `ditd` is listening (which doesn't serve Projammr commands).
#[cfg(any(unix, windows))]
fn served(cwd: &Path) -> Result<Option<dit_ipc::Done>, CliError> {
    let Some(path) = dit_ipc::default_path() else {
        return Ok(None);
    };
    let Some(mut client) = dit_ipc::Client::connect(&path).map_err(|e| CliError(e.to_string()))?
    else {
        return Ok(None);
    };
    let mut argv = vec!["projammr".to_string()];
    for arg in std::env::args_os().skip(1) {
        let s = arg.into_string().map_err(|_| {
            CliError("Arguments must be valid UTF-8 while the dit app runs.".to_string())
        })?;
        argv.push(s);
    }
    let run = dit_ipc::Run {
        cwd: cwd.to_path_buf(),
        env: Env::from_process(),
        argv,
    };
    let done = client
        .run(run, &mut io::stderr())
        .map_err(|e| CliError(e.to_string()))?;
    if done.code != 0
        && done
            .refusal
            .as_deref()
            .is_some_and(|msg| msg.starts_with("ditd (headless daemon)"))
    {
        return Ok(None);
    }
    Ok(Some(done))
}

#[cfg(not(any(unix, windows)))]
fn served(_cwd: &Path) -> Result<Option<dit_ipc::Done>, CliError> {
    Ok(None)
}
