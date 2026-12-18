//! Projammr authentication wrapper: RFC 8628 device login plus machine registration and automatic
//! 409 `machine_not_registered` retry hooks on [`dit_core::remote::Remote`].

use std::path::Path;
use std::sync::Arc;

use dit_core::remote::{
    self, Clock, DeviceCode, Remote, RemoteError, SignedIn, TokenStore, UserConfig,
    forget_machine_id, machine_id_at,
};

use super::machines::{Machine, NOT_REGISTERED_CODE, platform, register};

/// Attaches Projammr's `machine_not_registered` auto-registration hook to `remote`.
///
/// Whenever a request receives HTTP 409 with `code == "machine_not_registered"` and `remote`
/// carries a `machine_id`, the handler registers the machine via `PUT /machines/:id` and tells
/// [`Remote`] to retry the original request once.
pub fn attach_machine_registration(remote: Remote) -> Remote {
    remote.with_refusal_handler(Arc::new(|remote, error| {
        let unregistered = matches!(
            error,
            RemoteError::Refused { status: 409, code: Some(code), .. }
                if code == NOT_REGISTERED_CODE
        );
        let Some(id) = remote.client().machine_id().filter(|_| unregistered) else {
            return Ok(false);
        };
        register(
            remote,
            &Machine {
                id: id.to_string(),
                name: remote.client().machine().to_string(),
                platform: platform().to_string(),
                app_version: env!("CARGO_PKG_VERSION").to_string(),
            },
        )?;
        Ok(true)
    }))
}

/// Opens a [`Remote`] from `config` and `tokens` with Projammr's automatic machine-registration
/// hook attached.
pub fn open_remote(config: &UserConfig, tokens: &dyn TokenStore) -> Result<Remote, RemoteError> {
    Remote::open(config, tokens).map(attach_machine_registration)
}

/// Runs RFC 8628 device-grant login via `dit_core::remote::login` and then registers this machine
/// on Projammr (`PUT /machines/:id`), rotating the machine id once if the server reports the old
/// machine id was removed (`401`).
pub fn login(
    config_path: &Path,
    tokens: &dyn TokenStore,
    clock: &dyn Clock,
    instance: Option<&str>,
    on_code: impl FnOnce(&DeviceCode),
    on_previous_session_error: impl FnOnce(&RemoteError),
) -> Result<SignedIn, RemoteError> {
    let signed_in = remote::login(
        config_path,
        tokens,
        clock,
        instance,
        on_code,
        on_previous_session_error,
    )?;
    let config = UserConfig::load(config_path)?;
    let machine_id = machine_id_at(config_path)?;
    let remote = Remote::open(&config, tokens)?;
    let machine_with = |id: String| Machine {
        id,
        name: signed_in.machine.clone(),
        platform: platform().to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    };
    let mut registration = register(&remote, &machine_with(machine_id));
    if let Err(RemoteError::SignedOut { .. }) = registration {
        // The session is the one just checked, so the remote refuses the id itself: the machine was
        // removed. Register again under a fresh machine id.
        forget_machine_id(config_path)?;
        let fresh_id = machine_id_at(config_path)?;
        let remote = remote.with_machine_id(Some(fresh_id.clone()));
        registration = register(&remote, &machine_with(fresh_id));
    }
    if let Err(error @ RemoteError::Refused { .. }) = registration {
        return Err(error);
    }
    Ok(signed_in)
}
