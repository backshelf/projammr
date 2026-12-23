//! macOS panel: a non-activating NSPanel that floats over a full-screen DAW, takes key focus, and hides when it
//! resigns key.

// `panel_event!` writes the `-> ()` of each handler into code of its own.
#![allow(clippy::unused_unit)]

use tauri::{AppHandle, LogicalSize, Monitor, Size, WebviewUrl};
use tauri_nspanel::{
    CollectionBehavior, ManagerExt, PanelBuilder, PanelLevel, StyleMask, tauri_panel,
};

use super::{Area, INITIAL_HEIGHT, LABEL, WIDTH, hide_here, place, state};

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

pub(super) fn build_window(app: &AppHandle) -> tauri::Result<()> {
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

pub(super) fn is_visible(app: &AppHandle) -> Option<bool> {
    app.get_webview_panel(LABEL).ok().map(|p| p.is_visible())
}

pub(super) fn present(app: &AppHandle, _unminimize: bool) -> bool {
    let Ok(panel) = app.get_webview_panel(LABEL) else {
        return false;
    };
    panel.show_and_make_key();
    true
}

pub(super) fn hide_native(app: &AppHandle) {
    if let Ok(panel) = app.get_webview_panel(LABEL) {
        panel.hide();
    }
}

pub(super) fn compute_position(
    _app: &AppHandle,
    anchor: Option<Area>,
    panel: (f64, f64),
    monitor: &Monitor,
) -> (f64, f64) {
    let bounds = Area::from_physical(*monitor.position(), *monitor.size());
    place(anchor, panel, bounds, monitor.scale_factor())
}
