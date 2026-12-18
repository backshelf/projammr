//! Bringing the projects a producer already has into dit.
//!
//! Split cleanly into two halves:
//! - Generic local folder discovery ([`crate::discover`], re-exported here as [`discover`]).
//! - Hub-binding, track matching, storage check, and resumable batch upload ([`hub`]).

pub use crate::discover;
pub mod hub;

pub use crate::discover::{ProjectFacts, find_projects, project_facts, synced_by};
pub use hub::{
    Alone, BackfillControl, BackfillError, CheckError, Checked, CheckedSet, Config, Control, Doubt,
    Driver, Event, FolderManifest, FolderPlan, FolderState, FolderStatus, MAX_CONCURRENCY, Owner,
    Plan, Recorder, RunLock, RunStatus, SetPlan, SetTarget, State, Storage, Summary, Totals,
    TrackMatchPolicy, check, discard, driver, propose, run, state, storage,
};
