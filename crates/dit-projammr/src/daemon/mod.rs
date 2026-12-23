//! Projammr host adapter layer over the generic `dit-daemon` core.
//!
//! Wires Projammr's machine heartbeat ([`beat`]), whole-home render watcher ([`renders`]), menu bar
//! readout ([`bar`]), and hub-binding backfill ([`backfill`]) onto [`DaemonHooks`] via
//! [`ProjammrHooks`]. Keeping all Projammr-specific wiring behind this module allows `apps/desktop`
//! and `dit-cli` to keep compiling without change while preparing these modules to move verbatim
//! into `dit-projammr`.

use std::collections::BTreeSet;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use dit_core::remote::Remote;
use dit_core::{Registry, Repo, Signal};
use dit_daemon::daemon::Config;
use dit_daemon::event::{DaemonEvent, Input, OpenSetInfo};
use dit_daemon::fswatch::Fswatch;
use dit_daemon::hooks::{DEFAULT_HEARTBEAT_INTERVAL_MS, DaemonHooks, HookContext};
use dit_daemon::queue::{Phase, QueueOptions};
use dit_daemon::route::Tracking;
use dit_daemon::runner::{CoreOptions, CoreRunning, RemoteLifecycle, start_core};

pub mod backfill;
pub mod beat;
pub mod renders;

use self::beat::{Beat, HubPulse, Report};
use self::renders::service::Service;
use self::renders::{RenderControl, RenderEvent, RenderOptions};
use crate::remote::{Machine, Presence};

/// Events emitted by the Projammr-extended daemon ([`Running::events`]): wraps every generic
/// [`DaemonEvent`] alongside Projammr-specific heartbeat and render notifications.
#[derive(Debug, Clone)]
pub enum ProjammrEvent {
    /// A generic daemon lifecycle, save, commit, open-set, script, or push-queue event.
    Daemon(DaemonEvent),
    /// The hub refused this machine's beat for a reason waiting does not mend (such as a duplicate
    /// machine name or a foreign machine id).
    MachineRefused { message: String },
    /// A render's card changed: found, proposed, uploading, queued, added, over limit, or rejected.
    Render(RenderEvent),
    /// Remembered render rejections were synced from the hub.
    RejectionsSynced,
}

/// What a beat carries, read from the repos as it goes out: the hub ids of the tracked repos pushed
/// to `instance` (the origin the sign-in is for), and the hub session of the set that is open.
///
/// A set counts as open only when the script, the log or the window title says so. The saves signal
/// names the set saved last, which says nothing about a closed DAW, so it is not reported.
pub fn presence(tracking: &Tracking, registry: &Registry, instance: &str) -> Presence {
    let mut repo_ids = BTreeSet::new();
    let mut open_session_id = None;
    for path in &tracking.repos {
        let Ok(repo) = Repo::open(path, registry) else {
            continue;
        };
        let Ok(Some(binding)) = repo.remote_binding() else {
            continue;
        };
        if binding.instance != instance {
            continue;
        }
        repo_ids.insert(binding.repo);
        let Some(open) = tracking
            .open
            .as_ref()
            .filter(|open| open.signal != Signal::Saves && open.repo.as_deref() == Some(path))
        else {
            continue;
        };
        if let Some(set_id) = &open.set_id
            && let Ok(Some(pushed)) = repo.pushed_to(set_id, &binding)
        {
            open_session_id = Some(pushed.session_id);
        }
    }
    Presence {
        open_session_id,
        repo_ids: repo_ids.into_iter().collect(),
    }
}

/// The hub the daemon pushes to and beats at, as one signed-in machine.
pub struct Hub {
    /// The sign-in, opened once for the run; [`Running::sign_in`] replaces it.
    pub remote: Arc<Remote>,
    pub machine: Machine,
}

/// Options for starting the daemon with Projammr's hub heartbeat and render engine.
pub struct Options {
    /// The Live script's folder, where the port file goes; `None` runs without the listener.
    pub script_folder: Option<PathBuf>,
    /// The version the script's greeting names.
    pub app_version: String,
    /// How often the daemon is ticked.
    pub tick: Duration,
    /// How often the DAW's log and window list are read.
    pub poll: Duration,
    /// The sign-in to push and beat with, and the machine it beats as; `None` runs without the hub.
    pub hub: Option<Hub>,
    /// How the push queue paces itself.
    pub queue: QueueOptions,
    /// The render engine's settings; `None` runs without it. It needs `hub` as well: a render is added to the hub.
    pub renders: Option<RenderOptions>,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            script_folder: None,
            app_version: String::new(),
            tick: Duration::from_secs(1),
            poll: Duration::from_secs(5),
            hub: None,
            queue: QueueOptions::default(),
            renders: None,
        }
    }
}

/// Projammr's active hub services: the machine heartbeat and optional whole-home render engine.
struct ActiveHub {
    beat: Arc<Beat>,
    pulse: Arc<HubPulse>,
    renders: Option<Service>,
}

/// [`DaemonHooks`] implementation for Projammr Desktop (`dit-projammr`).
///
/// Owns the Projammr-specific machine presence heartbeat ([`Beat`]) and whole-home render engine
/// ([`Service`]), reacting to generic daemon lifecycle hooks (`on_start`, `on_stop`,
/// `on_repo_tracked`, `on_repo_unreachable`, `on_set_opened`, `on_set_closed`).
pub struct ProjammrHooks {
    ctx: Mutex<Option<HookContext>>,
    tracking: Arc<Mutex<Tracking>>,
    initial_hub: Mutex<Option<Hub>>,
    render_options: Mutex<Option<RenderOptions>>,
    events: Sender<ProjammrEvent>,
    active: Mutex<Option<ActiveHub>>,
}

impl ProjammrHooks {
    /// Creates hooks with an optional initial `hub` and `render_options`, started when
    /// [`DaemonHooks::on_start`] receives the runner's [`HookContext`].
    pub fn new(
        initial_hub: Option<Hub>,
        render_options: Option<RenderOptions>,
        events: Sender<ProjammrEvent>,
    ) -> Self {
        ProjammrHooks {
            ctx: Mutex::new(None),
            tracking: Arc::new(Mutex::new(Tracking::default())),
            initial_hub: Mutex::new(initial_hub),
            render_options: Mutex::new(render_options),
            events,
            active: Mutex::new(None),
        }
    }

    fn active(&self) -> MutexGuard<'_, Option<ActiveHub>> {
        self.active.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn tracking(&self) -> MutexGuard<'_, Tracking> {
        self.tracking.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn nudge_beat(&self) {
        if let Some(active) = &*self.active() {
            active.beat.beat_now();
        }
    }

    fn build_active(&self, ctx: &HookContext, hub: Hub) -> io::Result<ActiveHub> {
        let render_options = self
            .render_options
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        let renders = match &render_options {
            Some(options) => Some(Service::start(
                options.clone(),
                &ctx.registry,
                ctx.home.clone(),
                ctx.repos_file.clone(),
                ctx.fswatch.clone(),
                hub.remote.clone(),
                ctx.clock.clone(),
                self.events.clone(),
            )?),
            None => None,
        };
        let instance = hub.remote.client().instance().url().to_string();
        let pulse = Arc::new(HubPulse::new(hub.remote, hub.machine));
        let report: Report = {
            let tracking = self.tracking.clone();
            let registry = ctx.registry.clone();
            Arc::new(move || {
                let tracking = tracking.lock().unwrap_or_else(|p| p.into_inner());
                presence(&tracking, &registry, &instance)
            })
        };
        let beat = Arc::new(Beat::start(
            pulse.clone(),
            report,
            ctx.clock.clone(),
            self.events.clone(),
        ));
        Ok(ActiveHub {
            beat,
            pulse,
            renders,
        })
    }

    /// Starts the beat and optional render engine for `hub`, replacing any previously active hub.
    pub fn attach_hub(&self, hub: Hub) -> io::Result<()> {
        let ctx = self
            .ctx
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
            .ok_or_else(|| io::Error::other("daemon is not running"))?;
        self.detach_hub();
        let active = self.build_active(&ctx, hub)?;
        *self.active() = Some(active);
        Ok(())
    }

    /// Stops the beat and render engine if active.
    pub fn detach_hub(&self) {
        let active = self.active().take();
        drop(active);
    }

    /// Whether a Projammr hub (beat + optional render engine) is attached.
    pub fn has_hub(&self) -> bool {
        self.active().is_some()
    }

    /// Replaces the remote on the active beat and render engine after a new sign-in.
    pub fn sign_in(&self, remote: Arc<Remote>) {
        if let Some(active) = &*self.active() {
            active.pulse.replace(remote.clone());
            active.beat.resume();
            if let Some(renders) = &active.renders {
                renders.sign_in(remote);
            }
        }
    }

    /// Machine woke from sleep: beat at once and forget any backoff.
    pub fn wake(&self) {
        if let Some(active) = &*self.active() {
            active.beat.wake();
        }
    }

    /// The render engine's controls while a hub with renders is attached.
    pub fn render_control(&self) -> Option<Arc<dyn RenderControl>> {
        self.active()
            .as_ref()?
            .renders
            .as_ref()
            .map(|service| -> Arc<dyn RenderControl> { service.control() })
    }

    /// Replaces the watched roots and excluded folders on the active render engine and persists
    /// them for future hub attaches (only if applying to the active engine succeeds).
    pub fn set_render_scope(
        &self,
        roots: Vec<PathBuf>,
        excluded: Vec<PathBuf>,
    ) -> Result<(), String> {
        if let Some(control) = self.render_control() {
            control.set_scope(roots.clone(), excluded.clone())?;
        }
        if let Some(options) = self
            .render_options
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .as_mut()
        {
            options.roots = roots;
            options.excluded = excluded;
        }
        Ok(())
    }

    /// Replaces the render size limit, in MiB (0 for no limit), for future renders and attaches.
    pub fn set_render_max_upload_mb(&self, max_upload_mb: u64) {
        if let Some(options) = self
            .render_options
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .as_mut()
        {
            options.max_upload_mb = max_upload_mb;
        }
        if let Some(control) = self.render_control() {
            control.set_max_upload_mb(max_upload_mb);
        }
    }

    /// Reloads the active render engine's `never_here` folder exclusions from the ledger.
    pub fn reload_render_never_here(&self) {
        if let Some(control) = self.render_control() {
            control.reload_never_here();
        }
    }
}

impl DaemonHooks for ProjammrHooks {
    fn on_start(&self, ctx: &HookContext) -> io::Result<()> {
        *self.ctx.lock().unwrap_or_else(|p| p.into_inner()) = Some(ctx.clone());
        let initial = self
            .initial_hub
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take();
        if let Some(hub) = initial {
            match self.build_active(ctx, hub) {
                Ok(active) => {
                    *self.active() = Some(active);
                }
                Err(error) => {
                    *self.ctx.lock().unwrap_or_else(|p| p.into_inner()) = None;
                    return Err(error);
                }
            }
        }
        Ok(())
    }

    fn on_stop(&self) {
        self.detach_hub();
        *self.ctx.lock().unwrap_or_else(|p| p.into_inner()) = None;
    }

    fn on_repo_tracked(&self, repo: &Path) {
        self.tracking().repos.insert(repo.to_path_buf());
        self.nudge_beat();
    }

    fn on_repo_unreachable(&self, repo: &Path, _message: &str) {
        self.tracking().repos.remove(repo);
        self.nudge_beat();
    }

    fn on_set_opened(&self, info: &OpenSetInfo) {
        self.tracking().open = Some(info.clone());
        self.nudge_beat();
    }

    fn on_set_closed(&self, _info: &OpenSetInfo) {
        self.tracking().open = None;
        self.nudge_beat();
    }
}

/// Thread-safe coordinator serializing hub transitions across the generic push queue and
/// [`ProjammrHooks`] so concurrent callers never drop push-queue holds or race `ActiveHub`.
struct HubLifecycle {
    lifecycle: Mutex<()>,
    remote: Arc<RemoteLifecycle>,
    projammr: Arc<ProjammrHooks>,
    current_remote: Mutex<Option<Arc<Remote>>>,
}

impl HubLifecycle {
    fn lock_lifecycle(&self) -> MutexGuard<'_, ()> {
        self.lifecycle.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn set_remote(&self, remote: Option<Arc<Remote>>) {
        *self
            .current_remote
            .lock()
            .unwrap_or_else(|p| p.into_inner()) = remote;
    }

    fn attach_hub(&self, hub: Hub) -> io::Result<()> {
        let _guard = self.lock_lifecycle();
        self.remote.detach();
        self.set_remote(None);
        let remote = hub.remote.clone();
        self.projammr.attach_hub(hub)?;
        self.remote.attach(remote.clone());
        self.set_remote(Some(remote));
        Ok(())
    }

    fn detach_hub(&self) {
        let _guard = self.lock_lifecycle();
        self.remote.detach();
        self.projammr.detach_hub();
        self.set_remote(None);
    }

    fn retry_push(&self, repos: &[PathBuf]) {
        let _guard = self.lock_lifecycle();
        let remote = self
            .current_remote
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        let Some(remote) = remote else {
            return;
        };
        for repo in repos {
            self.remote.push(repo, Phase::Commits);
        }
        // Resuming with the active remote clears backoff and debounce timers on queued entries so
        // the worker retries immediately.
        self.remote.sign_in(remote);
    }

    fn has_hub(&self) -> bool {
        self.projammr.has_hub() && self.remote.has_remote()
    }

    fn hold(&self, repo: &Path) {
        let _guard = self.lock_lifecycle();
        self.remote.hold(repo);
    }

    fn release(&self, repo: &Path) {
        let _guard = self.lock_lifecycle();
        self.remote.release(repo);
    }

    fn set_render_scope(&self, roots: Vec<PathBuf>, excluded: Vec<PathBuf>) -> Result<(), String> {
        let _guard = self.lock_lifecycle();
        self.projammr.set_render_scope(roots, excluded)
    }

    fn set_render_max_upload_mb(&self, max_upload_mb: u64) {
        let _guard = self.lock_lifecycle();
        self.projammr.set_render_max_upload_mb(max_upload_mb);
    }
}

/// A running daemon with Projammr's hub heartbeat and render engine attached via [`ProjammrHooks`].
/// Dropping it stops the daemon cleanly.
pub struct Running {
    core: Option<CoreRunning>,
    hub: Option<Arc<HubLifecycle>>,
    events: Receiver<ProjammrEvent>,
    forwarder: Option<JoinHandle<()>>,
}

impl Running {
    fn core_ref(&self) -> &CoreRunning {
        self.core.as_ref().expect("daemon already stopped")
    }

    fn hub_ref(&self) -> &Arc<HubLifecycle> {
        self.hub.as_ref().expect("daemon already stopped")
    }

    /// Sends the daemon an input (adopting a folder, say).
    pub fn send(&self, input: Input) {
        self.core_ref().send(input);
    }

    /// What the daemon and Projammr hooks report.
    pub fn events(&self) -> &Receiver<ProjammrEvent> {
        &self.events
    }

    /// The one filesystem watcher, for the render watcher to subscribe to.
    pub fn fswatch(&self) -> Arc<Fswatch> {
        self.core_ref().fswatch()
    }

    /// Signs in to a hub while the daemon runs: starts the push queue, the beat and the render
    /// engine (when render options were given) for `hub`, replacing any hub already attached.
    /// Every tracked repo is wanted pushed.
    pub fn attach_hub(&self, hub: Hub) -> io::Result<()> {
        self.hub_ref().attach_hub(hub)
    }

    /// Signs out of the hub while the daemon runs: stops the queue, the beat and the render engine,
    /// waiting for the push in flight. Saves are still recorded; nothing is sent until
    /// [`Running::attach_hub`].
    pub fn detach_hub(&self) {
        self.hub_ref().detach_hub();
    }

    /// Whether a hub is attached.
    pub fn has_hub(&self) -> bool {
        self.hub_ref().has_hub()
    }

    /// Keeps the push queue off `repo`, now and for any hub attached later.
    pub fn hold(&self, repo: &Path) {
        self.hub_ref().hold(repo);
    }

    /// Lifts the hold of [`Running::hold`]: the queue pushes what it kept waiting for `repo`.
    pub fn release(&self, repo: &Path) {
        self.hub_ref().release(repo);
    }

    /// Wants `repo` pushed as far as `phase`. Nothing without a hub.
    pub fn push(&self, repo: &Path, phase: Phase) {
        self.hub_ref().remote.push(repo, phase);
    }

    /// Re-queues `repos` at [`Phase::Commits`] and wakes the push worker immediately, clearing any
    /// waiting backoff or debounce delay. Nothing without a hub.
    pub fn retry_push(&self, repos: &[PathBuf]) {
        self.hub_ref().retry_push(repos);
    }

    /// Signs in again after [`DaemonEvent::SignedOut`]: the queue pushes what it kept waiting and
    /// the beat and render engine resume, all with `remote`.
    pub fn sign_in(&self, remote: Arc<Remote>) {
        self.hub_ref().projammr.sign_in(remote.clone());
        self.hub_ref().set_remote(Some(remote.clone()));
        self.hub_ref().remote.sign_in(remote);
    }

    /// The machine woke from sleep: beat at once and forget any backoff.
    pub fn wake(&self) {
        self.hub_ref().projammr.wake();
    }

    /// The render engine's controls, to give to whatever answers `dit renders` for the app: `None`
    /// without the hub or without render options.
    pub fn render_control(&self) -> Option<Arc<dyn RenderControl>> {
        self.hub_ref().projammr.render_control()
    }

    /// Every render the producer has not rejected, as cards: what the panel shows when it opens.
    pub fn renders(&self) -> Vec<RenderEvent> {
        self.render_control()
            .map(|control| control.renders())
            .unwrap_or_default()
    }

    /// Adds the render `id` to the hub as a version of the track of `set_session`, or of the
    /// session it is proposed for when `None`.
    pub fn accept_render(&self, id: u64, set_session: Option<i64>) -> Result<RenderEvent, String> {
        self.render_control()
            .ok_or_else(|| "The render engine is not running.".to_string())?
            .accept_render(id, set_session)
    }

    /// Says the render `id` is not a bounce, and with `never_here` that nothing is to be proposed
    /// from its folder.
    pub fn reject_render(&self, id: u64, never_here: bool) -> Result<RenderEvent, String> {
        self.render_control()
            .ok_or_else(|| "The render engine is not running.".to_string())?
            .reject_render(id, never_here)
    }

    /// Replaces the folders the render engine watches (none: the home folder) and the folders it
    /// never offers from; kept for a hub attached later.
    pub fn set_render_scope(
        &self,
        roots: Vec<PathBuf>,
        excluded: Vec<PathBuf>,
    ) -> Result<(), String> {
        self.hub_ref().set_render_scope(roots, excluded)
    }

    /// Replaces the render size limit, in MiB (0 for no limit), for renders judged from now on;
    /// kept for a hub attached later.
    pub fn set_render_max_upload_mb(&self, max_upload_mb: u64) {
        self.hub_ref().set_render_max_upload_mb(max_upload_mb);
    }

    /// Reloads the render engine's `never_here` folder exclusions from the ledger in place.
    pub fn reload_render_never_here(&self) {
        self.hub_ref().projammr.reload_render_never_here();
    }

    /// Stops the worker, helpers, push queue, beat, and render engine, waiting for them.
    pub fn stop(mut self) {
        self.shutdown();
    }

    fn shutdown(&mut self) {
        if let Some(core) = self.core.take() {
            core.stop();
        }
        // Drop our `Arc<HubLifecycle>` (which holds `Arc<RemoteLifecycle>` -> `Sender<DaemonEvent>`)
        // before joining the event forwarder so `core_events.recv()` observes channel close.
        self.hub.take();
        if let Some(forwarder) = self.forwarder.take() {
            let _ = forwarder.join();
        }
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Starts the daemon wired with [`ProjammrHooks`] (Projammr Desktop's beat and render engine).
pub fn start(config: Config, options: Options) -> io::Result<Running> {
    let (events_tx, events_rx) = mpsc::channel::<ProjammrEvent>();
    let remote = options.hub.as_ref().map(|hub| hub.remote.clone());
    let projammr = Arc::new(ProjammrHooks::new(
        options.hub,
        options.renders,
        events_tx.clone(),
    ));
    let initial_remote = remote.clone();
    let core_options = CoreOptions {
        script_folder: options.script_folder,
        app_version: options.app_version,
        tick: options.tick,
        poll: options.poll,
        heartbeat_interval_ms: DEFAULT_HEARTBEAT_INTERVAL_MS,
        remote,
        queue: options.queue,
    };
    let mut core = start_core(config, core_options, projammr.clone())?;
    let hub = Arc::new(HubLifecycle {
        lifecycle: Mutex::new(()),
        remote: core.remote_lifecycle(),
        projammr,
        current_remote: Mutex::new(initial_remote),
    });
    let core_events = core.take_events().expect("fresh CoreRunning");
    let forwarder = thread::spawn(move || {
        while let Ok(event) = core_events.recv() {
            if events_tx.send(ProjammrEvent::Daemon(event)).is_err() {
                break;
            }
        }
    });
    Ok(Running {
        core: Some(core),
        hub: Some(hub),
        events: events_rx,
        forwarder: Some(forwarder),
    })
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::thread;

    use dit_core::RemoteBinding;
    use dit_core::remote::test_support::{MockServer, Reply, remote_to};
    use dit_core::repo::PushedSet;

    use crate::remote::Machine;
    use crate::test_support::{FakeClock, project, registry, write_set};

    use super::*;

    fn bound(
        project_name: &str,
        instance: &str,
        hub_repo: i64,
    ) -> (tempfile::TempDir, PathBuf, Repo, String) {
        let (root, dir, repo) = project(project_name);
        write_set(&dir.join("Song.fset"), "<doc>\n<t/>", 1_000);
        repo.record_save(&dir.join("Song.fset")).unwrap();
        repo.bind_remote(&RemoteBinding {
            instance: instance.to_string(),
            repo: hub_repo,
        })
        .unwrap();
        let set = repo.sets().unwrap().into_keys().next().unwrap();
        repo.write_pushed(
            &set,
            &PushedSet {
                instance: instance.to_string(),
                repo_id: hub_repo,
                session_id: 800 + hub_repo,
                branches: Default::default(),
            },
        )
        .unwrap();
        (root, dir, repo, set)
    }

    fn open(dir: &Path, set: &str, signal: Signal) -> OpenSetInfo {
        OpenSetInfo {
            path: dir.join("Song.fset"),
            signal,
            repo: Some(dir.to_path_buf()),
            set_id: Some(set.to_string()),
            branch: Some("main".to_string()),
            untracked: None,
        }
    }

    #[test]
    fn a_beat_carries_the_open_sets_session_and_the_hub_ids_of_the_tracked_repos() {
        let (_a, dir_a, _repo_a, set_a) = bound("A", "http://hub.test", 3);
        let (_b, dir_b, _repo_b, _set_b) = bound("B", "http://hub.test", 9);
        let (_c, dir_c, _repo_c, _set_c) = bound("C", "http://other.test", 4);
        let (_d, dir_d, _repo_d) = project("D");
        let tracking = Tracking {
            repos: [dir_a.clone(), dir_b, dir_c, dir_d].into(),
            open: Some(open(&dir_a, &set_a, Signal::Script)),
        };

        let carried = presence(&tracking, &registry(), "http://hub.test");

        assert_eq!(
            carried,
            Presence {
                open_session_id: Some(803),
                repo_ids: vec![3, 9],
            }
        );
    }

    #[test]
    fn a_set_known_only_from_saves_is_not_reported_open() {
        let (_a, dir, _repo, set) = bound("A", "http://hub.test", 3);
        let mut tracking = Tracking {
            repos: [dir.clone()].into(),
            open: Some(open(&dir, &set, Signal::Saves)),
        };
        assert_eq!(
            presence(&tracking, &registry(), "http://hub.test").open_session_id,
            None
        );

        tracking.open = Some(open(&dir, &set, Signal::Title));
        assert_eq!(
            presence(&tracking, &registry(), "http://hub.test").open_session_id,
            Some(803)
        );
        tracking.open = None;
        assert_eq!(
            presence(&tracking, &registry(), "http://hub.test").open_session_id,
            None
        );
    }

    #[test]
    fn a_set_not_pushed_yet_has_no_session_to_report() {
        let (_a, dir, repo, set) = bound("A", "http://hub.test", 3);
        let mut pushed = repo.pushed(&set).unwrap().unwrap();
        pushed.repo_id = 99;
        repo.write_pushed(&set, &pushed).unwrap();
        let tracking = Tracking {
            repos: [dir.clone()].into(),
            open: Some(open(&dir, &set, Signal::Script)),
        };

        let carried = presence(&tracking, &registry(), "http://hub.test");

        assert_eq!(carried.open_session_id, None);
        assert_eq!(carried.repo_ids, [3]);
    }

    #[test]
    fn set_render_scope_failure_preserves_wiring_and_concurrent_attach_hold_is_serialized() {
        let dir = tempfile::tempdir().unwrap();
        let valid_root = dir.path().join("valid-renders");
        fs::create_dir_all(&valid_root).unwrap();
        let missing_root = dir.path().join("does-not-exist-root");

        let server = MockServer::route(|_| Reply::json(200, r#"{"ok":true}"#));
        let make_hub = || Hub {
            remote: Arc::new(remote_to(&server)),
            machine: Machine {
                id: "mach-1234567890abcdef".into(),
                name: "Test".into(),
                platform: "windows".into(),
                app_version: "1.0.0".into(),
            },
        };

        let clock = Arc::new(FakeClock::default());
        let config = Config {
            registry: Registry::new(Vec::new()).unwrap(),
            repos_file: dir.path().join("repos.toml"),
            home: dir.path().to_path_buf(),
            clock,
            lock_wait: Duration::from_millis(50),
        };
        let options = Options {
            hub: Some(make_hub()),
            renders: Some(RenderOptions {
                ledger_path: dir.path().join("renders.json"),
                max_upload_mb: 0,
                export_dirs: Vec::new(),
                roots: vec![valid_root.clone()],
                excluded: Vec::new(),
            }),
            ..Options::default()
        };
        let running = start(config, options).unwrap();

        // Rejecting an invalid watch root must NOT overwrite persisted render options.
        let err = running
            .set_render_scope(vec![missing_root.clone()], Vec::new())
            .expect_err("nonexistent root should fail set_render_scope");
        assert!(!err.is_empty());
        // Re-attaching hub must still succeed with the previously valid root.
        running
            .attach_hub(make_hub())
            .expect("attach_hub must still use valid persisted render roots");

        // Concurrent attach_hub / detach_hub / hold / release must stay serialized and never drop
        // a hold applied while attach_hub is running.
        let held_repo = dir.path().join("held-repo");
        let hub = running.hub_ref();
        thread::scope(|s| {
            s.spawn(|| {
                for _ in 0..4 {
                    hub.attach_hub(make_hub()).unwrap();
                    hub.detach_hub();
                }
                hub.attach_hub(make_hub()).unwrap();
            });
            s.spawn(|| {
                for _ in 0..8 {
                    hub.hold(&held_repo);
                    hub.release(&held_repo);
                }
                hub.hold(&held_repo);
            });
        });

        assert!(running.has_hub());
        assert!(
            running.core_ref().held().contains(&held_repo),
            "hold set must preserve repo after concurrent attach/hold stress"
        );
        running.stop();
    }
}
