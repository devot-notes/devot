//! Independent of the API switch, its credentials and MCP. Only the browser has
//! the random secret: the link and device settings hold its SHA-256 digest.
use super::Refusal;
use super::server::{Dispatch, Gate, Limits, Server, extension_origin};
use crate::settings_file::{Codes, SettingsFile};
use std::path::Path;
use std::sync::{Arc, Mutex, RwLock};
use subtle::ConstantTimeEq;

pub(super) const PORT: u16 = 27485;
const FAILED: &str = "E_CLIP_SETTINGS";
const CODES: Codes = Codes {
    unreadable: "W_CLIP_SETTINGS_UNREADABLE",
    copy_failed: "W_CLIP_SETTINGS_COPY_FAILED",
    read_failed: "W_CLIP_SETTINGS_READ_FAILED",
    write_failed: FAILED,
};

#[derive(Clone)]
pub(crate) struct Grant {
    origin: String,
    digest: String,
}

fn hex_key(key: &str) -> bool {
    key.len() == 64
        && key
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

impl Grant {
    pub(crate) fn parse(id: &str) -> Option<Self> {
        let (digest, origin) = id.split_once('/')?;
        (hex_key(digest) && extension_origin(origin) && !origin.starts_with("safari-")).then(|| {
            Self {
                origin: origin.into(),
                digest: digest.into(),
            }
        })
    }

    pub(super) fn admit(
        &self,
        origin: Option<&str>,
        auth: Option<&str>,
    ) -> Result<String, Refusal> {
        if origin != Some(self.origin.as_str()) {
            return Err(Refusal::new(403, "E_HTTP_ORIGIN_REFUSED"));
        }
        let secret = auth
            .and_then(|v| v.strip_prefix("Bearer "))
            .filter(|key| hex_key(key));
        if !secret.is_some_and(|key| {
            bool::from(
                crate::hash::sha256_hex(key.as_bytes())
                    .as_bytes()
                    .ct_eq(self.digest.as_bytes()),
            )
        }) {
            return Err(Refusal::new(401, "E_HTTP_TOKEN_INVALID"));
        }
        Ok(self.digest.clone())
    }
}

pub(super) type Access = Arc<RwLock<Option<Grant>>>;

pub(super) struct Service {
    file: SettingsFile,
    port: u16,
    access: Access,
    server: Mutex<Option<Server>>,
}

impl Service {
    pub(super) fn new(path: &Path, port: u16) -> Self {
        Self {
            file: SettingsFile::new(path, &CODES),
            port,
            access: Access::default(),
            server: Mutex::default(),
        }
    }

    pub(super) fn origin(&self) -> Option<String> {
        self.access.read().ok()?.as_ref().map(|g| g.origin.clone())
    }

    pub(super) fn restore(&self, dispatch: Arc<dyn Dispatch>) -> Result<Option<u16>, &'static str> {
        let mut server = self.server.lock().map_err(|_| FAILED)?;
        let saved = self.file.read().ok_or(FAILED)?;
        let Some(grant) = saved
            .get("id")
            .and_then(|v| v.as_str())
            .and_then(Grant::parse)
        else {
            return Ok(None);
        };
        *self.access.write().map_err(|_| FAILED)? = Some(grant);
        self.listen(&mut server, dispatch).map(Some)
    }

    fn listen(
        &self,
        server: &mut Option<Server>,
        dispatch: Arc<dyn Dispatch>,
    ) -> Result<u16, &'static str> {
        if let Some(s) = server {
            return Ok(s.port());
        }
        let gate = Gate::new(Limits::DEFAULT).with_clipper(self.access.clone());
        let started = Server::start(self.port, Arc::new(gate), dispatch)?;
        Ok(server.insert(started).port())
    }

    pub(super) fn connect(
        &self,
        id: &str,
        dispatch: Arc<dyn Dispatch>,
    ) -> Result<u16, &'static str> {
        let grant = Grant::parse(id).ok_or(FAILED)?;
        let mut server = self.server.lock().map_err(|_| FAILED)?;
        self.file.read().ok_or(FAILED)?;
        let port = self.listen(&mut server, dispatch)?;
        let mut access = self.access.write().map_err(|_| FAILED)?;
        if let Err(code) = self.file.write(&serde_json::json!({"id":id})) {
            if access.is_none() {
                *server = None;
            }
            return Err(code);
        }
        *access = Some(grant);
        Ok(port)
    }

    pub(super) fn disconnect(&self) -> Result<(), &'static str> {
        let mut server = self.server.lock().map_err(|_| FAILED)?;
        self.file.write(&serde_json::json!({}))?;
        *self.access.write().map_err(|_| FAILED)? = None;
        *server = None;
        Ok(())
    }
}
