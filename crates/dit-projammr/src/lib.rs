//! Projammr-specific extensions over `dit-core`, `dit-daemon`, and `dit-cli`.
//!
//! Licensed under AGPL-3.0-only (stays with Projammr when the Apache-2.0 `dit` crates extract).

pub mod cli;
pub mod daemon;
pub mod remote;

#[cfg(test)]
pub(crate) mod test_support;
