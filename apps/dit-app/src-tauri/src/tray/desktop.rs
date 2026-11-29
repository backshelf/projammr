//! Windows and Linux system tray item: high-contrast icon, status tooltip, progress arc badge, left-click popover
//! toggle, and a minimal context menu ("Open dit" / "Quit").

use tauri::AppHandle;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

use super::{Face, TRAY_ID};
use crate::arc;
use crate::panel;
use crate::snapshot::Snapshot;

const MENU_OPEN: &str = "tray-open";
const MENU_QUIT: &str = "tray-quit";

/// High-contrast 32x32 dit icon visible on both light and dark Windows taskbars and Linux panels.
fn base_icon() -> tauri::Result<Image<'static>> {
    Image::from_bytes(include_bytes!("../../icons/32x32.png"))
}

/// Turns the alpha-only `arc::frame(step)` into a light progress ring on a dark circular badge so it stays visible on
/// both light and dark taskbars where OS template tinting is unavailable.
fn arc_badge(step: usize) -> Vec<u8> {
    let mask = arc::frame(step);
    let size = arc::SIZE;
    let centre = size as f32 / 2.0;
    let radius = centre - 1.0;
    let mut pixels = vec![0u8; size * size * 4];
    for y in 0..size {
        for x in 0..size {
            let i = (y * size + x) * 4;
            let dx = x as f32 + 0.5 - centre;
            let dy = y as f32 + 0.5 - centre;
            let dist = dx.hypot(dy);
            let bg_alpha = (radius + 0.5 - dist).clamp(0.0, 1.0);
            let fg_alpha = f32::from(mask[i + 3]) / 255.0;
            let out_alpha = fg_alpha + bg_alpha * (1.0 - fg_alpha);
            if out_alpha > 0.0 {
                let bg = 20.0;
                let fg = 245.0;
                let shade = ((fg * fg_alpha + bg * bg_alpha * (1.0 - fg_alpha)) / out_alpha)
                    .round()
                    .clamp(0.0, 255.0) as u8;
                pixels[i] = shade;
                pixels[i + 1] = shade;
                pixels[i + 2] = shade;
                pixels[i + 3] = (out_alpha * 255.0).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    pixels
}

/// Tracks the last tooltip and icon face pushed to the tray so unchanged updates are skipped.
pub struct Shown {
    tooltip: Option<String>,
    face: Face,
    icon: Option<Image<'static>>,
    arcs: Vec<Image<'static>>,
}

impl Default for Shown {
    fn default() -> Self {
        Shown {
            tooltip: None,
            face: Face::Icon,
            icon: base_icon().ok(),
            arcs: (1..=arc::STEPS)
                .map(|step| Image::new_owned(arc_badge(step), arc::SIZE as u32, arc::SIZE as u32))
                .collect(),
        }
    }
}

impl Shown {
    pub fn show(&mut self, app: &AppHandle, snapshot: &Snapshot) {
        let Some(tray) = app.tray_by_id(TRAY_ID) else {
            return;
        };
        let label = snapshot.label();
        if self.tooltip.as_ref() != Some(&label) {
            let _ = tray.set_tooltip(Some(&label));
            self.tooltip = Some(label);
        }
        let face = Face::of(snapshot);
        if self.face != face {
            let image = match face {
                Face::Icon => self.icon.clone(),
                Face::Arc(step) => self.arcs.get(step - 1).cloned(),
            };
            if let Some(image) = image {
                let _ = tray.set_icon(Some(image));
                self.face = face;
            }
        }
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, MENU_OPEN, "Open dit", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(base_icon()?)
        .tooltip("dit")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_OPEN => panel::show(app, None),
            MENU_QUIT => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                panel::toggle(tray.app_handle(), Some(rect));
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base_icon_decodes_cleanly() {
        let icon = base_icon().unwrap();
        assert_eq!(icon.width(), 32);
        assert_eq!(icon.height(), 32);
    }

    #[test]
    fn arc_badge_renders_visible_light_ring_on_dark_disc() {
        for step in 1..=arc::STEPS {
            let pixels = arc_badge(step);
            assert_eq!(pixels.len(), arc::SIZE * arc::SIZE * 4);
            let has_light_stroke = pixels
                .chunks(4)
                .any(|px| px[3] > 200 && px[0] > 180 && px[1] > 180 && px[2] > 180);
            let has_dark_disc = pixels
                .chunks(4)
                .any(|px| px[3] > 200 && px[0] < 40 && px[1] < 40 && px[2] < 40);
            assert!(
                has_light_stroke,
                "step {step} should have visible light arc"
            );
            assert!(
                has_dark_disc,
                "step {step} should have contrasting dark disc"
            );
        }
    }
}
