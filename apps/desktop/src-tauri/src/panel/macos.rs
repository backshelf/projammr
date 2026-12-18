//! macOS panel: a non-activating NSPanel that floats over a full-screen DAW, takes key focus, and hides when it
//! resigns key.

// `panel_event!` writes the `-> ()` of each handler into code of its own.
#![allow(clippy::unused_unit)]

use std::sync::Arc;
use std::time::Instant;

use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, Rect, Size, WebviewUrl};
use tauri_nspanel::{
    CollectionBehavior, ManagerExt, PanelBuilder, PanelLevel, StyleMask, tauri_panel,
};

use super::{
    Area, CLICK_AFTER_HIDE, INITIAL_HEIGHT, LABEL, PanelState, WIDTH, emit_focus, on_main,
    physical, physical_size, place, state,
};
use crate::core::Core;

tauri_panel! {
    panel!(DitPanel {
        config: {
            can_become_key_window: true,
            is_floating_panel: true
        }
    })

    panel_event!(DitPanelEvents {
        window_did_resign_key(notification: &NSNotification) -> ()
    })
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    app.manage(PanelState::default());
    let panel = PanelBuilder::<_, DitPanel>::new(app, LABEL)
        .url(WebviewUrl::App("index.html".into()))
        .title("Projammr Desktop")
        .size(Size::Logical(LogicalSize::new(WIDTH, INITIAL_HEIGHT)))
        .level(PanelLevel::Floating)
        .has_shadow(true)
        .corner_radius(12.0)
        .hides_on_deactivate(false)
        .add_style_mask(StyleMask::empty().nonactivating_panel())
        .collection_behavior(
            CollectionBehavior::new()
                .full_screen_auxiliary()
                .can_join_all_spaces(),
        )
        .with_window(|window| {
            window
                .decorations(false)
                .resizable(false)
                .visible(false)
                .skip_taskbar(true)
        })
        .build()?;

    let handler = DitPanelEvents::new();
    let handle = app.clone();
    handler.window_did_resign_key(move |_| {
        if !state(&handle).is_picking() {
            hide_here(&handle);
        }
    });
    panel.set_event_handler(Some(handler.as_ref()));
    Ok(())
}

/// Holds the panel open while a native folder picker steals key focus, then restores key focus once the picker closes.
pub fn set_picking_folder(app: &AppHandle, picking: bool) {
    let held = state(app);
    if picking {
        held.begin_picking(true);
    } else if held.end_picking() {
        on_main(app, |app| {
            if let Ok(panel) = app.get_webview_panel(LABEL) {
                panel.show_and_make_key();
                emit_focus(app);
            }
        });
    }
}

/// Shows the panel under the bar item (`anchor`, or where it was last seen) with key focus.
pub fn show(app: &AppHandle, anchor: Option<Rect>) {
    on_main(app, move |app| show_here(app, anchor));
}

fn show_here(app: &AppHandle, anchor: Option<Rect>) {
    let Ok(panel) = app.get_webview_panel(LABEL) else {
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
    // Screen Recording, the login item and the `dit` link may have been changed in System Settings or a terminal
    // since the panel was last open.
    if let Some(core) = app.try_state::<Arc<Core>>() {
        core.refresh_machine_async();
    }
    place_under(app, anchor);
    panel.show_and_make_key();
    emit_focus(app);
}

pub fn hide(app: &AppHandle) {
    on_main(app, hide_here);
}

fn hide_here(app: &AppHandle) {
    let Ok(panel) = app.get_webview_panel(LABEL) else {
        return;
    };
    if panel.is_visible() {
        *state(app)
            .hidden_at
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
        panel.hide();
    }
}

/// What a click on the bar item does: hides a visible panel, else shows it, unless the click is the one that took
/// key from it.
pub fn toggle(app: &AppHandle, anchor: Option<Rect>) {
    on_main(app, move |app| toggle_here(app, anchor));
}

fn toggle_here(app: &AppHandle, anchor: Option<Rect>) {
    let Ok(panel) = app.get_webview_panel(LABEL) else {
        return;
    };
    if panel.is_visible() {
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

/// Moves the window under `anchor` on the monitor the anchor, or else the pointer, is on.
fn place_under(app: &AppHandle, anchor: Option<Rect>) {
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
    let (x, y) = place(
        area,
        (f64::from(size.width), f64::from(size.height)),
        bounds,
        scale,
    );
    let _ = window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
}
