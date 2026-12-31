//! The popover panel: floats over the DAW, takes key focus so the commit box and deep links can type and blur the
//! browser, and goes away when it loses focus or Esc asks (the webview's `hide_panel`).
//!
//! The webview is built once at launch and stays resident, hidden, so opening it is showing a window, not loading
//! a page.

#[cfg(not(target_os = "macos"))]
mod desktop;
#[cfg(not(target_os = "macos"))]
use desktop as platform;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use macos as platform;

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Position, Rect, Size,
};

use crate::core::{Core, Trigger};

pub const LABEL: &str = "panel";

/// The panel's width and its height before the web asks for another, in logical pixels.
const WIDTH: f64 = 400.0;
const INITIAL_HEIGHT: f64 = 480.0;
/// The shortest and tallest the web may make it.
const MIN_HEIGHT: f64 = 120.0;
const MAX_HEIGHT: f64 = 600.0;
/// A click on the tray item takes focus from the panel, and so hides it, an instant before the click arrives: a
/// click this soon after a hide is the one that hid it.
const CLICK_AFTER_HIDE: Duration = Duration::from_millis(250);

/// What the panel remembers between showings.
#[derive(Default)]
pub struct PanelState {
    /// Where the tray item was when last seen, which is where the panel opens from the shortcut or the socket.
    anchor: Mutex<Option<Rect>>,
    hidden_at: Mutex<Option<Instant>>,
    /// Active native folder pickers opened from the panel; auto-hide is suppressed while above zero.
    picking_folder: AtomicUsize,
    /// Whether the panel should regain focus once the outermost folder picker closes.
    restore_after_pick: AtomicBool,
    /// Whether the last placement pinned the panel's bottom edge above a bottom taskbar (Windows/Linux).
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    bottom_anchored: AtomicBool,
}

impl PanelState {
    fn is_picking(&self) -> bool {
        self.picking_folder.load(Ordering::SeqCst) > 0
    }

    fn begin_picking(&self, restore: bool) {
        if self.picking_folder.fetch_add(1, Ordering::SeqCst) == 0 {
            self.restore_after_pick.store(restore, Ordering::SeqCst);
        }
    }

    /// Ends one folder-picker hold; returns `true` when the last hold ends and the panel should take focus again.
    fn end_picking(&self) -> bool {
        let mut previous = self.picking_folder.load(Ordering::SeqCst);
        loop {
            let next = previous.saturating_sub(1);
            match self.picking_folder.compare_exchange_weak(
                previous,
                next,
                Ordering::SeqCst,
                Ordering::SeqCst,
            ) {
                Ok(_) => break,
                Err(actual) => previous = actual,
            }
        }
        previous == 1 && self.restore_after_pick.swap(false, Ordering::SeqCst)
    }

    #[cfg_attr(target_os = "macos", allow(dead_code))]
    fn set_bottom_anchored(&self, anchored: bool) {
        self.bottom_anchored.store(anchored, Ordering::SeqCst);
    }
}

fn state(app: &AppHandle) -> tauri::State<'_, PanelState> {
    app.state::<PanelState>()
}

/// Emits `tauri://focus` to the panel webview so `useFocusController` focuses the claimed field reliably on every platform.
fn emit_focus(app: &AppHandle) {
    let _ = app.emit_to(LABEL, "tauri://focus", ());
}

/// Runs `f` on the main thread, where window operations belong.
fn on_main(app: &AppHandle, f: impl FnOnce(&AppHandle) + Send + 'static) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || f(&handle));
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    app.manage(PanelState::default());
    platform::build_window(app)
}

/// Holds the panel open while a native folder picker steals focus, then restores focus once the picker closes.
pub fn set_picking_folder(app: &AppHandle, picking: bool) {
    if picking {
        state(app).begin_picking(true);
    } else if state(app).end_picking() {
        on_main(app, |app| {
            if platform::present(app, false) {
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
    if platform::is_visible(app).is_none() {
        return;
    }
    let anchor = {
        let held = state(app);
        let mut last = held.anchor.lock().unwrap_or_else(|e| e.into_inner());
        *last = anchor.or(*last);
        *last
    };
    // Permissions, start at login, and the `dit` CLI install may have changed outside the app since the panel last
    // opened. Refresh off the UI thread so opening the panel never stalls on system or binary verification I/O.
    if let Some(core) = app.try_state::<Arc<Core>>() {
        core.refresh_machine_async();
        core.check_incoming(Trigger::Looked);
    }
    position_panel(app, anchor);
    if platform::present(app, true) {
        emit_focus(app);
    }
}

pub fn hide(app: &AppHandle) {
    on_main(app, hide_here);
}

fn hide_here(app: &AppHandle) {
    if platform::is_visible(app) == Some(true) {
        *state(app)
            .hidden_at
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
        platform::hide_native(app);
    }
}

/// What a click on the tray item does: hides a visible panel, else shows it, unless the click is the one that took
/// focus from it.
pub fn toggle(app: &AppHandle, anchor: Option<Rect>) {
    on_main(app, move |app| toggle_here(app, anchor));
}

fn toggle_here(app: &AppHandle, anchor: Option<Rect>) {
    match platform::is_visible(app) {
        None => {}
        Some(true) => hide_here(app),
        Some(false) => {
            let just_hidden = state(app)
                .hidden_at
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .is_some_and(|at| at.elapsed() < CLICK_AFTER_HIDE);
            if !just_hidden {
                show_here(app, anchor);
            }
        }
    }
}

/// Moves the panel relative to `anchor` on the monitor the anchor, or else the pointer, is on.
fn position_panel(app: &AppHandle, anchor: Option<Rect>) {
    let Some((window, size)) = app
        .get_webview_window(LABEL)
        .and_then(|w| w.outer_size().ok().map(|s| (w, s)))
    else {
        return;
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    let area = anchor.as_ref().map(|rect| {
        let (x, y) = match rect.position {
            Position::Physical(p) => (f64::from(p.x), f64::from(p.y)),
            Position::Logical(p) => (p.x * scale, p.y * scale),
        };
        let (w, h) = match rect.size {
            Size::Physical(s) => (f64::from(s.width), f64::from(s.height)),
            Size::Logical(s) => (s.width * scale, s.height * scale),
        };
        Area { x, y, w, h }
    });
    let probe = area
        .map(|area| (area.x + area.w / 2.0, area.y + area.h / 2.0))
        .or_else(|| app.cursor_position().ok().map(|p| (p.x, p.y)));
    let Some(monitor) = probe
        .and_then(|(x, y)| app.monitor_from_point(x, y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
    else {
        return;
    };
    let panel = (f64::from(size.width), f64::from(size.height));
    let (x, y) = platform::compute_position(app, area, panel, &monitor);
    let _ = window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
}

/// Sets the panel's height, keeping its anchored edge pinned and clamping to the monitor's working area so a tall
/// panel never clips behind the Dock or taskbar.
pub fn resize(app: &AppHandle, height: f64) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    let Ok(scale) = window.scale_factor() else {
        return;
    };
    let pos = window.outer_position().ok();
    let size = window.outer_size().ok();
    let bottom_anchored = app
        .try_state::<PanelState>()
        .is_some_and(|held| held.bottom_anchored.load(Ordering::SeqCst));
    let work_area = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| Area::from_physical(m.work_area().position, m.work_area().size));
    let max = work_area.map_or(f64::MAX, |area| {
        if bottom_anchored {
            max_height_bottom(
                area,
                pos.zip(size)
                    .map(|(p, s)| f64::from(p.y) + f64::from(s.height)),
                scale,
            )
        } else {
            max_height(area, pos.map(|position| f64::from(position.y)), scale)
        }
    });
    let height = clamp_height(height, max);
    if let Ok(current) = window.inner_size() {
        let current_height = f64::from(current.height) / scale;
        if (current_height - height).abs() < 1.0 {
            return;
        }
    }
    let _ = window.set_size(LogicalSize::new(WIDTH, height));
    if let Some(pos) = pos {
        if bottom_anchored
            && let Some(size) = size
            && let Some(area) = work_area
        {
            let new_phys_h = height * scale;
            let new_y = resized_bottom_top(
                f64::from(pos.y),
                f64::from(size.height),
                new_phys_h,
                area,
                scale,
            );
            let _ = window.set_position(PhysicalPosition::new(pos.x, new_y.round() as i32));
        } else {
            let _ = window.set_position(pos);
        }
    }
}

fn clamp_height(requested: f64, monitor_max: f64) -> f64 {
    requested.clamp(MIN_HEIGHT, monitor_max.clamp(MIN_HEIGHT, MAX_HEIGHT))
}

/// The tallest logical height the panel may take inside `work_area`, given its top edge `top_y` in physical pixels:
/// never taller than the working area and never extending past its bottom edge (the Dock/taskbar).
fn max_height(work_area: Area, top_y: Option<f64>, scale: f64) -> f64 {
    let bottom = work_area.y + work_area.h;
    let available = match top_y {
        Some(y) if y >= work_area.y && y < bottom => bottom - y,
        _ => work_area.h,
    };
    (available / scale).max(MIN_HEIGHT)
}

/// The tallest logical height a bottom-anchored panel may take inside `work_area`, given its bottom edge `bottom_y`.
fn max_height_bottom(work_area: Area, bottom_y: Option<f64>, scale: f64) -> f64 {
    let margin = 8.0 * scale;
    let top_limit = work_area.y + margin;
    let bottom_limit = work_area.y + work_area.h;
    let available = match bottom_y {
        Some(b) if b > top_limit && b <= bottom_limit => b - top_limit,
        _ => (work_area.h - 2.0 * margin).max(0.0),
    };
    (available / scale).max(MIN_HEIGHT)
}

/// New top-edge physical `y` for a bottom-anchored panel whose height changes from `old_h` to `new_h`.
fn resized_bottom_top(old_y: f64, old_h: f64, new_h: f64, work_area: Area, scale: f64) -> f64 {
    let margin = 8.0 * scale;
    let bottom = (old_y + old_h).min(work_area.y + work_area.h - margin);
    let top_min = work_area.y + margin;
    (bottom - new_h).max(top_min).max(work_area.y)
}

/// A rectangle in physical screen pixels, top-left origin.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Area {
    fn from_physical(pos: PhysicalPosition<i32>, size: PhysicalSize<u32>) -> Self {
        Self {
            x: f64::from(pos.x),
            y: f64::from(pos.y),
            w: f64::from(size.width),
            h: f64::from(size.height),
        }
    }
}

/// Where the panel's top-left corner goes on macOS: centred under `anchor` when the bar item is on `monitor` and in
/// its menu bar, else at the monitor's top-right, which is where the item lives when the menu bar is hidden over a
/// full-screen app. Always inside the monitor.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn place(anchor: Option<Area>, panel: (f64, f64), monitor: Area, scale: f64) -> (f64, f64) {
    let margin = 8.0 * scale;
    let gap = 4.0 * scale;
    let menu_bar = 28.0 * scale;
    let right = monitor.x + monitor.w;
    let usable = anchor.filter(|anchor| {
        let centre = anchor.x + anchor.w / 2.0;
        anchor.h > 0.0
            && centre >= monitor.x
            && centre <= right
            && anchor.y >= monitor.y
            && anchor.y < monitor.y + 2.0 * menu_bar
    });
    let (x, y) = match usable {
        Some(anchor) => (
            anchor.x + anchor.w / 2.0 - panel.0 / 2.0,
            anchor.y + anchor.h + gap,
        ),
        None => (right - panel.0 - margin, monitor.y + menu_bar + gap),
    };
    let x = x.min(right - panel.0 - margin).max(monitor.x + margin);
    let y = y
        .min(monitor.y + monitor.h - panel.1 - margin)
        .max(monitor.y);
    (x, y)
}

/// Where the panel's top-left corner goes on Windows and Linux, together with whether it is anchored to a bottom
/// edge (`true` when resting above a bottom taskbar so resizes grow upward). Always clamped inside `work_area`.
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub fn place_desktop(
    anchor: Option<Area>,
    panel: (f64, f64),
    monitor: Area,
    work_area: Area,
    scale: f64,
) -> (f64, f64, bool) {
    let margin = 8.0 * scale;
    let gap = 4.0 * scale;
    let mon_right = monitor.x + monitor.w;
    let mon_bottom = monitor.y + monitor.h;
    let work_right = work_area.x + work_area.w;
    let work_bottom = work_area.y + work_area.h;

    let usable = anchor.filter(|a| {
        let cx = a.x + a.w / 2.0;
        let cy = a.y + a.h / 2.0;
        a.w > 0.0
            && a.h > 0.0
            && cx >= monitor.x
            && cx <= mon_right
            && cy >= monitor.y
            && cy <= mon_bottom
    });

    let (x, y, bottom_anchored) = match usable {
        Some(a) => {
            let cx = a.x + a.w / 2.0;
            let cy = a.y + a.h / 2.0;
            if a.x + a.w <= work_area.x + 1.0 && work_area.x > monitor.x + 1.0 {
                // Left-edge vertical taskbar.
                (work_area.x + gap, cy - panel.1 / 2.0, true)
            } else if a.x >= work_right - 1.0 && work_right < mon_right - 1.0 {
                // Right-edge vertical taskbar.
                (work_right - panel.0 - gap, cy - panel.1 / 2.0, true)
            } else if cy < work_area.y + work_area.h / 2.0 {
                // Top taskbar / top bar (e.g. GNOME).
                let top = (a.y + a.h).max(work_area.y) + gap;
                (cx - panel.0 / 2.0, top, false)
            } else {
                // Bottom taskbar (default on Windows, KDE, etc.).
                let top = a.y.min(work_bottom) - panel.1 - gap;
                (cx - panel.0 / 2.0, top, true)
            }
        }
        None => {
            let top_bar = work_area.y > monitor.y + 1.0 && (mon_bottom - work_bottom).abs() <= 1.0;
            let left_bar = work_area.x > monitor.x + 1.0 && (mon_bottom - work_bottom).abs() <= 1.0;
            if top_bar {
                (work_right - panel.0 - margin, work_area.y + margin, false)
            } else if left_bar {
                (work_area.x + margin, work_bottom - panel.1 - margin, true)
            } else {
                (
                    work_right - panel.0 - margin,
                    work_bottom - panel.1 - margin,
                    true,
                )
            }
        }
    };

    let x = x
        .min(work_right - panel.0 - margin)
        .max(work_area.x + margin)
        .max(work_area.x);
    let y = y
        .min(work_bottom - panel.1 - margin)
        .max(work_area.y + margin)
        .max(work_area.y);
    (x, y, bottom_anchored)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Area = Area {
        x: 0.0,
        y: 0.0,
        w: 3024.0,
        h: 1964.0,
    };

    fn item(x: f64) -> Area {
        Area {
            x,
            y: 0.0,
            w: 160.0,
            h: 48.0,
        }
    }

    #[test]
    fn the_panel_opens_centred_under_the_item_a_gap_below_it() {
        let (x, y) = place(Some(item(1400.0)), (800.0, 960.0), SCREEN, 2.0);
        assert_eq!((x, y), (1480.0 - 400.0, 48.0 + 8.0));
    }

    #[test]
    fn an_item_near_the_right_edge_keeps_the_panel_on_the_screen() {
        let (x, _) = place(Some(item(2950.0)), (800.0, 960.0), SCREEN, 2.0);
        assert_eq!(x, 3024.0 - 800.0 - 16.0);
        let (x, _) = place(Some(item(0.0)), (800.0, 960.0), SCREEN, 2.0);
        assert_eq!(x, 16.0);
    }

    #[test]
    fn an_item_that_is_not_in_the_menu_bar_sends_the_panel_to_the_top_right() {
        let hidden_bar = Area {
            y: -48.0,
            ..item(1400.0)
        };
        for anchor in [
            None,
            Some(hidden_bar),
            Some(Area {
                h: 0.0,
                ..item(1400.0)
            }),
        ] {
            assert_eq!(
                place(anchor, (800.0, 960.0), SCREEN, 2.0),
                (3024.0 - 800.0 - 16.0, 56.0 + 8.0),
                "{anchor:?}"
            );
        }
    }

    #[test]
    fn an_item_on_another_monitor_is_placed_on_that_monitor() {
        let right = Area {
            x: 3024.0,
            ..SCREEN
        };
        let (x, y) = place(Some(item(3024.0 + 500.0)), (800.0, 960.0), right, 2.0);
        assert_eq!((x, y), (3024.0 + 580.0 - 400.0, 56.0));
    }

    #[test]
    fn a_tall_panel_is_held_inside_the_monitor() {
        let (_, y) = place(Some(item(1400.0)), (800.0, 1900.0), SCREEN, 2.0);
        assert_eq!(y, 1964.0 - 1900.0 - 16.0);
        let (_, y) = place(Some(item(1400.0)), (800.0, 3000.0), SCREEN, 2.0);
        assert_eq!(y, 0.0);
    }

    #[test]
    fn desktop_places_above_windows_bottom_taskbar_and_clamps_to_work_area() {
        let monitor = Area {
            x: 0.0,
            y: 0.0,
            w: 1920.0,
            h: 1080.0,
        };
        let work = Area {
            x: 0.0,
            y: 0.0,
            w: 1920.0,
            h: 1032.0,
        };
        let tray = Area {
            x: 1750.0,
            y: 1032.0,
            w: 32.0,
            h: 48.0,
        };
        let (x, y, bottom_anchored) = place_desktop(Some(tray), (400.0, 480.0), monitor, work, 1.0);
        assert!(bottom_anchored);
        // Right-clamped inside work_area with 8px margin.
        assert_eq!(x, 1920.0 - 400.0 - 8.0);
        // Above the 1032px work area bottom with 8px margin clamp.
        assert_eq!(y, 1032.0 - 480.0 - 8.0);

        // No anchor (shortcut) falls back to bottom-right above taskbar.
        let fallback = place_desktop(None, (400.0, 480.0), monitor, work, 1.0);
        assert_eq!(fallback, (1920.0 - 400.0 - 8.0, 1032.0 - 480.0 - 8.0, true));
    }

    #[test]
    fn desktop_places_below_top_bar_on_linux_and_beside_vertical_taskbars() {
        let monitor = Area {
            x: 0.0,
            y: 0.0,
            w: 1920.0,
            h: 1080.0,
        };
        let top_work = Area {
            x: 0.0,
            y: 32.0,
            w: 1920.0,
            h: 1048.0,
        };
        let tray = Area {
            x: 1800.0,
            y: 0.0,
            w: 32.0,
            h: 32.0,
        };
        let (x, y, bottom_anchored) =
            place_desktop(Some(tray), (400.0, 480.0), monitor, top_work, 1.0);
        assert!(!bottom_anchored);
        assert_eq!(x, 1920.0 - 400.0 - 8.0);
        assert_eq!(y, 32.0 + 8.0);

        let no_anchor_top = place_desktop(None, (400.0, 480.0), monitor, top_work, 1.0);
        assert_eq!(no_anchor_top, (1920.0 - 400.0 - 8.0, 32.0 + 8.0, false));

        // Left-edge vertical taskbar.
        let left_work = Area {
            x: 64.0,
            y: 0.0,
            w: 1856.0,
            h: 1080.0,
        };
        let left_tray = Area {
            x: 8.0,
            y: 900.0,
            w: 48.0,
            h: 32.0,
        };
        let (x, _, _) = place_desktop(Some(left_tray), (400.0, 480.0), monitor, left_work, 1.0);
        assert_eq!(x, 64.0 + 8.0);
    }

    #[test]
    fn bottom_anchored_resize_keeps_bottom_edge_pinned_above_taskbar() {
        let work = Area {
            x: 0.0,
            y: 0.0,
            w: 1920.0,
            h: 1032.0,
        };
        // Panel currently has bottom edge at 1024 (y=544, h=480), grows to 560.
        let new_y = resized_bottom_top(544.0, 480.0, 560.0, work, 1.0);
        assert_eq!(new_y, 1024.0 - 560.0);
        // Never climbs above work_area.y + margin.
        let clamped_y = resized_bottom_top(544.0, 480.0, 1200.0, work, 1.0);
        assert_eq!(clamped_y, 8.0);
        assert_eq!(max_height_bottom(work, Some(1024.0), 1.0), 1016.0);
    }

    #[test]
    fn resize_clamps_to_the_monitors_working_area_above_the_dock() {
        // 3024x1964 Retina display with a 48px menu bar and a 160px Dock at the bottom.
        let work = Area {
            x: 0.0,
            y: 48.0,
            w: 3024.0,
            h: 1756.0,
        };
        assert_eq!(max_height(work, None, 2.0), 878.0);
        // Panel opened 8px below the menu bar stops at the Dock edge rather than clipping behind it.
        assert_eq!(max_height(work, Some(56.0), 2.0), 874.0);
        // Tiny working area still respects MIN_HEIGHT.
        let tiny = Area { h: 100.0, ..work };
        assert_eq!(max_height(tiny, Some(56.0), 2.0), MIN_HEIGHT);
        // Logical panel height never exceeds MAX_HEIGHT even on tall displays.
        assert_eq!(clamp_height(900.0, 874.0), MAX_HEIGHT);
        assert_eq!(clamp_height(900.0, 480.0), 480.0);
        assert_eq!(clamp_height(50.0, 874.0), MIN_HEIGHT);
    }

    #[test]
    fn picking_folder_suppresses_auto_hide_and_restores_once_on_close() {
        let held = PanelState::default();
        assert!(!held.is_picking());
        assert!(
            !held.end_picking(),
            "ending without a start never underflows"
        );

        held.begin_picking(true);
        assert!(held.is_picking());
        held.begin_picking(false);
        assert!(held.is_picking());
        assert!(!held.end_picking(), "inner pick closing keeps the hold");
        assert!(held.is_picking());
        assert!(held.end_picking(), "outer pick closing restores focus");
        assert!(!held.is_picking());
        assert!(!held.end_picking());
    }
}
