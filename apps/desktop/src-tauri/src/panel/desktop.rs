//! Windows and Linux panel: a borderless always-on-top popover window placed beside the taskbar/tray edge that
//! auto-hides on `WindowEvent::Focused(false)` unless a native folder picker is open.

use std::sync::Arc;
use std::time::Instant;

use tauri::{
    AppHandle, Manager, PhysicalPosition, Rect, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

use super::{
    Area, CLICK_AFTER_HIDE, INITIAL_HEIGHT, LABEL, PanelState, WIDTH, emit_focus, on_main,
    physical, physical_size, place_desktop, state,
};
use crate::core::Core;

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    app.manage(PanelState::default());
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

/// Holds the panel open while a native folder picker steals focus, then restores focus once the picker closes.
pub fn set_picking_folder(app: &AppHandle, picking: bool) {
    let held = state(app);
    if picking {
        held.begin_picking(true);
    } else if held.end_picking() {
        on_main(app, |app| {
            if let Some(window) = app.get_webview_window(LABEL) {
                let _ = window.show();
                let _ = window.set_focus();
                emit_focus(app);
            }
        });
    }
}

/// Shows the panel beside the tray item (`anchor`, or where it was last seen) with keyboard focus.
pub fn show(app: &AppHandle, anchor: Option<Rect>) {
    on_main(app, move |app| show_here(app, anchor));
}

fn show_here(app: &AppHandle, anchor: Option<Rect>) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    let held = state(app);
    let anchor = {
        let mut last = held.anchor.lock().unwrap_or_else(|e| e.into_inner());
        if anchor.is_some() {
            *last = anchor;
        }
        *last
    };
    // Start at login and the `dit` CLI install may have been changed outside the app since the panel last opened.
    // Refresh off the UI thread so opening the panel never stalls on registry or binary verification I/O.
    if let Some(core) = app.try_state::<Arc<Core>>() {
        core.refresh_machine_async();
    }
    place_beside_taskbar(app, anchor);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    emit_focus(app);
}

pub fn hide(app: &AppHandle) {
    on_main(app, hide_here);
}

fn hide_here(app: &AppHandle) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        *state(app)
            .hidden_at
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
        let _ = window.hide();
    }
}

/// What a click on the tray icon does: hides a visible panel, else shows it, unless the click is the one that took
/// focus from it.
pub fn toggle(app: &AppHandle, anchor: Option<Rect>) {
    on_main(app, move |app| toggle_here(app, anchor));
}

fn toggle_here(app: &AppHandle, anchor: Option<Rect>) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        hide_here(app);
        return;
    }
    let just_hidden = state(app)
        .hidden_at
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some_and(|at| at.elapsed() < CLICK_AFTER_HIDE);
    if !just_hidden {
        show_here(app, anchor);
    }
}

/// Moves the popover beside `anchor` (or the taskbar corner on the active monitor) inside the monitor's work area.
fn place_beside_taskbar(app: &AppHandle, anchor: Option<Rect>) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    let Ok(size) = window.outer_size() else {
        return;
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    let area = anchor.as_ref().map(|rect| {
        let (x, y) = physical(&rect.position, scale);
        let (w, h) = physical_size(&rect.size, scale);
        Area { x, y, w, h }
    });
    let probe = area
        .map(|area| (area.x + area.w / 2.0, area.y + area.h / 2.0))
        .or_else(|| app.cursor_position().ok().map(|p| (p.x, p.y)));
    let monitor = probe
        .and_then(|(x, y)| app.monitor_from_point(x, y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let scale = monitor.scale_factor();
    let bounds = Area {
        x: f64::from(monitor.position().x),
        y: f64::from(monitor.position().y),
        w: f64::from(monitor.size().width),
        h: f64::from(monitor.size().height),
    };
    let work = monitor.work_area();
    let work_area = Area {
        x: f64::from(work.position.x),
        y: f64::from(work.position.y),
        w: f64::from(work.size.width),
        h: f64::from(work.size.height),
    };
    let (x, y, bottom_anchored) = place_desktop(
        area,
        (f64::from(size.width), f64::from(size.height)),
        bounds,
        work_area,
        scale,
    );
    state(app).set_bottom_anchored(bottom_anchored);
    let _ = window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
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
