//! The app's side of the cli's [`RemoteSource`]: its config file and a token store that reads the Keychain once.
//!
//! The Keychain's access prompt guards the token, so the app asks for it once per launch and runs every remote call
//! of its own and of the cli's, which arrive over the socket, from that one read.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use dit_cli::RemoteSource;
use dit_core::remote::{self, Instance, RemoteError, Token, TokenStore};

/// The Keychain service name: release builds share the CLI's `"dit"` service; `.dev` builds keep their own
/// `"dit.dev"` service so development runs never overwrite the installed app's token.
pub const fn keychain_service(dev: bool) -> &'static str {
    if dev { "dit.dev" } else { "dit" }
}

pub struct AppRemote {
    config: PathBuf,
    service: &'static str,
    /// The Keychain, opened on first use.
    keychain: Mutex<Option<Arc<dyn TokenStore>>>,
    /// The secret of each instance read or written, by the instance's address; `None` where there is none.
    secrets: Arc<Mutex<HashMap<String, Option<String>>>>,
}

impl AppRemote {
    pub fn for_app(config: PathBuf, dev: bool) -> Self {
        AppRemote {
            config,
            service: keychain_service(dev),
            keychain: Mutex::default(),
            secrets: Arc::default(),
        }
    }

    fn keychain(&self) -> Result<Arc<dyn TokenStore>, RemoteError> {
        let mut held = self.keychain.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(keychain) = &*held {
            return Ok(keychain.clone());
        }
        let keychain: Arc<dyn TokenStore> = Arc::from(remote::system_tokens_for(self.service)?);
        *held = Some(keychain.clone());
        Ok(keychain)
    }
}

impl RemoteSource for AppRemote {
    fn config_path(&self) -> Result<PathBuf, RemoteError> {
        Ok(self.config.clone())
    }

    fn tokens(&self) -> Result<Box<dyn TokenStore>, RemoteError> {
        Ok(Box::new(Remembered {
            keychain: self.keychain()?,
            secrets: self.secrets.clone(),
        }))
    }

    fn open(&self) -> Result<dit_core::remote::Remote, RemoteError> {
        let config = dit_core::remote::UserConfig::load(&self.config)?;
        let tokens = self.tokens()?;
        dit_projammr::remote::open_remote(&config, &*tokens)
    }
}

/// The Keychain with what it has said remembered.
struct Remembered {
    keychain: Arc<dyn TokenStore>,
    secrets: Arc<Mutex<HashMap<String, Option<String>>>>,
}

impl Remembered {
    fn remember(&self, key: &str, secret: Option<String>) {
        self.secrets
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(key.to_string(), secret);
    }
}

impl TokenStore for Remembered {
    fn get(&self, instance: &Instance) -> Result<Option<Token>, RemoteError> {
        let held = self
            .secrets
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(instance.url())
            .cloned();
        if let Some(secret) = held {
            return Ok(secret.map(Token::new));
        }
        let token = self.keychain.get(instance)?;
        self.remember(
            instance.url(),
            token.as_ref().map(|token| token.secret().to_string()),
        );
        Ok(token)
    }

    fn set(&self, instance: &Instance, token: &Token) -> Result<(), RemoteError> {
        self.keychain.set(instance, token)?;
        self.remember(instance.url(), Some(token.secret().to_string()));
        Ok(())
    }

    fn delete(&self, instance: &Instance) -> Result<(), RemoteError> {
        self.keychain.delete(instance)?;
        self.remember(instance.url(), None);
        Ok(())
    }

    fn get_named(&self, name: &str) -> Result<Option<Token>, RemoteError> {
        let cache_key = format!("named:{name}");
        let held = self
            .secrets
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&cache_key)
            .cloned();
        if let Some(secret) = held {
            return Ok(secret.map(Token::new));
        }
        let token = self.keychain.get_named(name)?;
        self.remember(
            &cache_key,
            token.as_ref().map(|token| token.secret().to_string()),
        );
        Ok(token)
    }

    fn set_named(&self, name: &str, token: &Token) -> Result<(), RemoteError> {
        self.keychain.set_named(name, token)?;
        self.remember(&format!("named:{name}"), Some(token.secret().to_string()));
        Ok(())
    }

    fn delete_named(&self, name: &str) -> Result<(), RemoteError> {
        self.keychain.delete_named(name)?;
        self.remember(&format!("named:{name}"), None);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    /// A keychain that counts how often it is asked.
    #[derive(Default)]
    struct Counting {
        reads: AtomicUsize,
        held: Mutex<Option<String>>,
    }

    impl TokenStore for Counting {
        fn get(&self, _: &Instance) -> Result<Option<Token>, RemoteError> {
            self.reads.fetch_add(1, Ordering::SeqCst);
            Ok(self.held.lock().unwrap().clone().map(Token::new))
        }

        fn set(&self, _: &Instance, token: &Token) -> Result<(), RemoteError> {
            *self.held.lock().unwrap() = Some(token.secret().to_string());
            Ok(())
        }

        fn delete(&self, _: &Instance) -> Result<(), RemoteError> {
            *self.held.lock().unwrap() = None;
            Ok(())
        }
    }

    fn remembered(keychain: &Arc<Counting>) -> Remembered {
        Remembered {
            keychain: keychain.clone(),
            secrets: Arc::default(),
        }
    }

    #[test]
    fn the_keychain_is_read_once_per_instance_however_often_the_token_is_asked_for() {
        let keychain = Arc::new(Counting::default());
        *keychain.held.lock().unwrap() = Some("secret".to_string());
        let store = remembered(&keychain);
        let instance = Instance::parse("https://projammr.example").unwrap();

        for _ in 0..3 {
            assert_eq!(store.get(&instance).unwrap().unwrap().secret(), "secret");
        }

        assert_eq!(keychain.reads.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn an_absent_token_is_remembered_too_and_a_write_replaces_it() {
        let keychain = Arc::new(Counting::default());
        let store = remembered(&keychain);
        let instance = Instance::parse("https://projammr.example").unwrap();

        assert!(store.get(&instance).unwrap().is_none());
        assert!(store.get(&instance).unwrap().is_none());
        assert_eq!(keychain.reads.load(Ordering::SeqCst), 1);

        store
            .set(&instance, &Token::new("fresh".to_string()))
            .unwrap();
        assert_eq!(store.get(&instance).unwrap().unwrap().secret(), "fresh");
        assert_eq!(keychain.reads.load(Ordering::SeqCst), 1);

        store.delete(&instance).unwrap();
        assert!(store.get(&instance).unwrap().is_none());
        assert!(keychain.held.lock().unwrap().is_none());
    }

    #[test]
    fn dev_builds_use_an_isolated_keychain_service() {
        assert_eq!(keychain_service(false), "dit");
        assert_eq!(keychain_service(true), "dit.dev");
        assert_eq!(AppRemote::for_app(PathBuf::new(), false).service, "dit");
        assert_eq!(AppRemote::for_app(PathBuf::new(), true).service, "dit.dev");
    }
}
