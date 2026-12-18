//! Hub-binding half of backfill: reading each project folder into `.dit/` with storage checks
//! ([`run`]), proposing where its sets land on a Projammr hub ([`propose`]), and driving the
//! resumable, pausable batch upload ([`driver`], [`state`]).
//!
//! Separated from generic folder discovery (`dit_daemon::discover`).

pub mod driver;
pub mod propose;
pub mod run;
pub mod state;

#[cfg(test)]
mod driver_tests;
#[cfg(test)]
mod test_hub;

pub use crate::remote::SetTarget;
pub use driver::{
    Alone, BackfillControl, BackfillError, Config, Control, Driver, Event, MAX_CONCURRENCY, Owner,
};
pub use propose::TrackMatchPolicy;
pub use run::{CheckError, Checked, CheckedSet, Doubt, Recorder, Storage, check, discard, storage};
pub use state::{
    FolderManifest, FolderPlan, FolderState, FolderStatus, Plan, RunLock, RunStatus, SetPlan,
    State, Summary, Totals,
};
