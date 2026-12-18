//! Projammr-specific remote extensions built on top of `dit_core::remote`.

mod adopt;
#[cfg(test)]
mod adopt_tests;
mod auth;
mod bind;
pub mod cover;
pub mod hub;
mod machines;
#[cfg(test)]
mod machines_tests;

pub use adopt::{Adoption, SetAdoption, SetTarget, adopt_sets, adopt_standalone_set};
pub use auth::{attach_machine_registration, login, open_remote};
pub use bind::{
    bind_project, bind_to_project, link_set_track, push_to_project, push_to_project_observed,
    resolve_project,
};
pub use cover::{CoverError, CoverImage, CoverTarget, set_cover};
pub use hub::{
    AssignedTrack, HubSessionCommit, HubTrack, Project, adopt_set_into, assign_session_track,
    assign_track_by_title, create_repo, create_track, list_session_commits, project_tracks,
    projects,
};
pub use machines::{
    MAX_REPOS_PER_BEAT, Machine, MachineView, NAME_TAKEN_CODE, NOT_REGISTERED_CODE, Presence, beat,
    beat_without_repos, platform, register, remove as remove_machine, sync_repos,
};
