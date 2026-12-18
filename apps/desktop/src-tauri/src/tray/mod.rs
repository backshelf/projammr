//! The tray item: the dit icon (or, while a push is going, the progress arc), its title/tooltip, and the click that
//! toggles the panel.

#[cfg(not(target_os = "macos"))]
mod desktop;
#[cfg(target_os = "macos")]
mod macos;

use crate::arc;
use crate::snapshot::Snapshot;

#[cfg(not(target_os = "macos"))]
pub use desktop::{Shown, build};
#[cfg(target_os = "macos")]
pub use macos::{Shown, build};

const TRAY_ID: &str = "dit";

/// What the tray icon shows: the dit icon, or the progress arc at one of its steps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Face {
    Icon,
    Arc(usize),
}

impl Face {
    /// The face for a snapshot: the arc while a push has progress to show.
    fn of(snapshot: &Snapshot) -> Face {
        snapshot.push.progress.map_or(Face::Icon, |progress| {
            Face::Arc(arc::step(progress.done, progress.total))
        })
    }
}
