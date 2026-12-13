//! Independent of the API switch and MCP. The digest in the app link is a
//! shared secret for server proof. Only the browser persists its preimage.
use super::Refusal;
use super::routes::{self, Op};
use super::server::{Dispatch, Gate, Limits, Server, extension_origin};
use super::settings::{HttpApiSettings, SettingsStore};
use crate::settings_file::{Codes, SettingsFile};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;

pub(super) const PORT: u16 = 27485;
/// A clip may upload 50 images, each a prove and a send, and the extension
/// pauses 120 ms before every upload (~17 requests/s). The burst stays the
/// API default, under the 64 challenges a grant holds, so one burst cannot
/// empty that queue.
const PER_SECOND: f64 = 40.0;
const FAILED: &str = "E_CLIP_SETTINGS";
const CODES: Codes = Codes {
    unreadable: "W_CLIP_SETTINGS_UNREADABLE",
    copy_failed: "W_CLIP_SETTINGS_COPY_FAILED",
    read_failed: "W_CLIP_SETTINGS_READ_FAILED",
    write_failed: FAILED,
};

pub(crate) struct Grant {
    origin: String,
    digest: String,
    pending: VecDeque<Challenge>,
}

const INVALID: Refusal = Refusal::new(401, "E_HTTP_TOKEN_INVALID");
const DENIED: Refusal = Refusal::new(403, "E_HTTP_CLIP_REFUSED");

/// A short tag of the digest the browser wants proved. Not the digest, and not the key.
pub(super) fn pairing_hint(digest: &str) -> String {
    crate::hash::sha256_hex(format!("devot-clip-hint:{digest}").as_bytes())[..16].to_string()
}

fn hint_matches(digest: &str, hint: &str) -> bool {
    let expected = pairing_hint(digest);
    hint.len() == expected.len() && bool::from(hint.as_bytes().ct_eq(expected.as_bytes()))
}
struct Challenge {
    id: String,
    client: String,
    issued: Instant,
}

impl Challenge {
    fn derive(&self, digest: &str, label: &str) -> Result<[u8; 32], Refusal> {
        let mut mac =
            <Hmac<sha2::Sha256> as Mac>::new_from_slice(digest.as_bytes()).map_err(|_| INVALID)?;
        mac.update(format!("devot-clip-v1:{label}:{}:{}", self.client, self.id).as_bytes());
        Ok(mac.finalize().into_bytes().into())
    }
}

#[derive(serde::Deserialize)]
struct Packet {
    key: String,
    method: String,
    path: String,
    body: Option<Value>,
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
                pending: VecDeque::new(),
            }
        })
    }

    fn prove(&mut self, client: &str) -> Result<Value, Refusal> {
        let mut random = [0; 32];
        getrandom::fill(&mut random).map_err(|_| INVALID)?;
        let challenge = Challenge {
            id: crate::hash::hex(&random),
            client: client.into(),
            issued: Instant::now(),
        };
        let proof = STANDARD.encode(challenge.derive(&self.digest, "server")?);
        let reply = json!({"id":challenge.id,"proof":proof});
        if self.pending.len() >= 64 {
            self.pending.pop_front();
        }
        self.pending.push_back(challenge);
        Ok(reply)
    }
}

pub(super) fn exchange(
    access: &Access,
    origin: &str,
    endpoint: &str,
    nonce: &str,
    hint: Option<&str>,
    body: &[u8],
    dispatch: impl FnOnce(&routes::Call) -> Result<Value, String>,
) -> Result<(u16, Value), Refusal> {
    let (challenge, digest) = {
        let mut lock = access.write().map_err(|_| INVALID)?;
        let grant = lock
            .as_mut()
            .filter(|g| g.origin == origin)
            .ok_or(Refusal::new(403, "E_HTTP_ORIGIN_REFUSED"))?;
        if !hex_key(nonce) {
            return Err(INVALID);
        }
        if endpoint == "/v1/clip/prove" && body.is_empty() {
            // Another key for this same origin is waiting on Connect, not a bad proof.
            if hint.is_some_and(|hint| !hint_matches(&grant.digest, hint)) {
                return Err(INVALID);
            }
            return Ok((200, grant.prove(nonce)?));
        }
        if endpoint != "/v1/clip/send" {
            return Err(DENIED);
        }
        let pos = grant
            .pending
            .iter()
            .position(|c| c.id == nonce)
            .ok_or(INVALID)?;
        let challenge = grant.pending.remove(pos).ok_or(INVALID)?;
        if challenge.issued.elapsed() > Duration::from_secs(30) {
            return Err(INVALID);
        }
        (challenge, grant.digest.clone())
    };
    // Both nonces and the direction bind each key to a single message.
    let cipher = |label: &str| {
        Aes256Gcm::new_from_slice(&challenge.derive(&digest, label)?).map_err(|_| INVALID)
    };
    let iv = Nonce::from([0; 12]);
    let plain = cipher("request")?.decrypt(&iv, body).map_err(|_| INVALID)?;
    let packet: Packet = serde_json::from_slice(&plain).map_err(|_| INVALID)?;
    if !hex_key(&packet.key)
        || !bool::from(
            crate::hash::sha256_hex(packet.key.as_bytes())
                .as_bytes()
                .ct_eq(digest.as_bytes()),
        )
    {
        return Err(INVALID);
    }
    let (op, note) =
        if packet.method == "POST" && packet.path == "clip/destinations" && packet.body.is_none() {
            (Op::NotebooksList, None)
        } else {
            let route = routes::route(&packet.method, &format!("/v1/{}", packet.path))?;
            if !matches!(
                route.0,
                Op::NotesCreate | Op::NotesFilesCreate | Op::NotesUpdate
            ) {
                return Err(DENIED);
            }
            route
        };
    let args = packet
        .body
        .map(|v| serde_json::to_vec(&v))
        .transpose()
        .map_err(|_| DENIED)?
        .unwrap_or_default();
    let response = routes::call(op, note, None, &args)
        .map_err(|refusal| refusal.code.to_string())
        .and_then(|mut call| {
            call.clipper = Some(digest.clone());
            dispatch(&call)
        });
    let (status, result) = match response {
        Ok(value) => (if op.creates() { 201 } else { 200 }, json!({"value":value})),
        Err(code) => (200, json!({"error":code})),
    };
    let sealed = cipher("response")?
        .encrypt(&iv, result.to_string().as_bytes())
        .map_err(|_| INVALID)?;
    Ok((status, json!({"sealed":STANDARD.encode(sealed)})))
}

pub(super) type Access = Arc<RwLock<Option<Grant>>>;

pub(super) fn granted_origin(access: &Access) -> Option<String> {
    access.read().ok()?.as_ref().map(|g| g.origin.clone())
}

#[cfg(test)]
pub(super) fn pending_len(access: &Access) -> usize {
    access
        .read()
        .ok()
        .and_then(|g| g.as_ref().map(|g| g.pending.len()))
        .unwrap_or(0)
}

pub(super) struct Service {
    settings: Arc<SettingsStore>,
    file: SettingsFile,
    port: u16,
    access: Access,
    server: Mutex<Option<Server>>,
}

impl Service {
    pub(super) fn new(settings: Arc<SettingsStore>, port: u16) -> Self {
        Self {
            file: SettingsFile::new(&settings.clipper_file(), &CODES),
            settings,
            port,
            access: Access::default(),
            server: Mutex::default(),
        }
    }

    // Serialize competing port choices with connect and restore, not keychain access.
    pub(super) fn set_http(&self, settings: HttpApiSettings) -> Result<(), &'static str> {
        let server = self.server.lock().map_err(|_| FAILED)?;
        if settings.enabled && settings.port == self.port && server.is_some() {
            return Err("E_HTTP_API_PORT_IN_USE");
        }
        self.settings.set(settings).map(|_| ())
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
        let port = self.listen(&mut server, dispatch)?;
        *self.access.write().map_err(|_| FAILED)? = Some(grant);
        Ok(Some(port))
    }

    fn listen(
        &self,
        server: &mut Option<Server>,
        dispatch: Arc<dyn Dispatch>,
    ) -> Result<u16, &'static str> {
        if let Some(s) = server {
            return Ok(s.port());
        }
        let manual = self.settings.get();
        if manual.enabled && manual.port == self.port {
            return Err("E_HTTP_API_PORT_IN_USE");
        }
        let gate = Gate::new(Limits {
            per_second: PER_SECOND,
            ..Limits::DEFAULT
        })
        .with_clipper(self.access.clone());
        let started = Server::start(self.port, Arc::new(gate), dispatch)?;
        Ok(server.insert(started).port())
    }

    fn save_grant(&self, id: &str) -> Result<(), &'static str> {
        use crate::atomic_file::{Folder, Place, temporary_name};
        use std::os::unix::fs::PermissionsExt;
        let path = self.file.path();
        let folder = Folder::open(path.parent().ok_or(FAILED)?).map_err(|_| FAILED)?;
        let name = path.file_name().ok_or(FAILED)?;
        let mut temp = folder
            .temporary_file(temporary_name())
            .map_err(|_| FAILED)?;
        temp.set_mode(std::fs::Permissions::from_mode(0o600))
            .and_then(|()| temp.write_all(json!({"id":id}).to_string().as_bytes()))
            .and_then(|()| temp.place(&folder, name, Place::Replace))
            .map_err(|_| FAILED)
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
        if let Err(code) = self.save_grant(id) {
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
