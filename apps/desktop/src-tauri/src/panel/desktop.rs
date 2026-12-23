//! Windows and Linux panel: a borderless always-on-top popover window placed beside the taskbar/tray edge that
//! auto-hides on `WindowEvent::Focused(false)` unless a native folder picker is open.

use tauri::{AppHandle, Manager, Monitor, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use super::{Area, INITIAL_HEIGHT, LABEL, WIDTH, hide_here, place_desktop, state};

pub(super) fn build_window(app: &AppHandle) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Projammr Desktop")
        .inner_size(WIDTH, INITIAL_HEIGHT)
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .shadow(true)
        .build()?;

    let handle = app.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(false) => {
            if !state(&handle).is_picking() {
                hide_here(&handle);
            }
        }
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide_here(&handle);
        }
        _ => {}
    });
    Ok(())
}

pub(super) fn is_visible(app: &AppHandle) -> Option<bool> {
    app.get_webview_window(LABEL)
        .map(|w| w.is_visible().unwrap_or(false))
}

pub(super) fn present(app: &AppHandle, unminimize: bool) -> bool {
    let Some(window) = app.get_webview_window(LABEL) else {
        return false;
    };
    if unminimize {
        let _ = window.unminimize();
    }
    let _ = window.show();
    let _ = window.set_focus();
    true
}

pub(super) fn hide_native(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.hide();
    }
}

pub(super) fn compute_position(
    app: &AppHandle,
    anchor: Option<Area>,
    panel: (f64, f64),
    monitor: &Monitor,
) -> (f64, f64) {
    let bounds = Area::from_physical(*monitor.position(), *monitor.size());
    let work = monitor.work_area();
    let work_area = Area::from_physical(work.position, work.size);
    let (x, y, bottom_anchored) =
        place_desktop(anchor, panel, bounds, work_area, monitor.scale_factor());
    state(app).set_bottom_anchored(bottom_anchored);
    (x, y)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    use crate::core::machine::spawn_coalesced;

    #[test]
    fn panel_refresh_runs_off_caller_thread_and_coalesces_overlapping_opens() {
        let caller_thread = thread::current().id();
        let in_flight = Arc::new(AtomicBool::new(false));
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let runs = Arc::new(AtomicUsize::new(0));

        let runs_first = runs.clone();
        let spawned = spawn_coalesced(&in_flight, move || {
            let worker_thread = thread::current().id();
            runs_first.fetch_add(1, Ordering::SeqCst);
            started_tx.send(worker_thread).unwrap();
            release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            done_tx.send(()).unwrap();
        });
        assert!(spawned);

        let worker_thread = started_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_ne!(
            worker_thread, caller_thread,
            "panel refresh must not run synchronously on the UI thread"
        );

        // Rapid panel reopen while the first refresh is still in flight is coalesced.
        let runs_second = runs.clone();
        let overlapped = spawn_coalesced(&in_flight, move || {
            runs_second.fetch_add(1, Ordering::SeqCst);
        });
        assert!(!overlapped);

        release_tx.send(()).unwrap();
        done_rx.recv_timeout(Duration::from_secs(5)).unwrap();

        // Wait until the RAII guard resets `in_flight` on thread exit, then verify a fresh trigger runs.
        let (next_tx, next_rx) = mpsc::channel();
        let runs_third = runs.clone();
        let mut respawned = false;
        for _ in 0..200 {
            if spawn_coalesced(&in_flight, {
                let next_tx = next_tx.clone();
                let runs_third = runs_third.clone();
                move || {
                    runs_third.fetch_add(1, Ordering::SeqCst);
                    let _ = next_tx.send(());
                }
            }) {
                respawned = true;
                break;
            }
            thread::sleep(Duration::from_millis(5));
        }
        assert!(respawned, "refresh flag must reset after completion");
        next_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(runs.load(Ordering::SeqCst), 2);
    }
}
