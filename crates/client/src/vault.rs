//! AES-256-GCM encrypted credential vault for storing upstream `mcsl-daemon` tokens.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SealedSecret {
    nonce_b64: String,
    ciphertext_b64: String,
}

fn write_private_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, path)
}

fn load_or_create_key(key_path: &Path) -> std::io::Result<[u8; 32]> {
    if key_path.exists() {
        let raw = std::fs::read_to_string(key_path)?;
        let decoded = B64
            .decode(raw.trim())
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string()))?;
        let key: [u8; 32] = decoded.try_into().map_err(|_| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "vault key must be 32 bytes",
            )
        })?;
        return Ok(key);
    }
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    write_private_file(key_path, B64.encode(key).as_bytes())?;
    Ok(key)
}

/// Thread-safe AES-256-GCM vault mapping `daemon_id` -> encrypted upstream daemon token.
pub struct CredentialVault {
    cipher: Aes256Gcm,
    secrets: RwLock<HashMap<Uuid, SealedSecret>>,
    persist_path: Option<PathBuf>,
}

impl Default for CredentialVault {
    fn default() -> Self {
        Self::in_memory()
    }
}

impl CredentialVault {
    /// Ephemeral in-memory vault with a freshly generated AES-256 key (for tests).
    pub fn in_memory() -> Self {
        let mut key = [0u8; 32];
        OsRng.fill_bytes(&mut key);
        Self {
            cipher: Aes256Gcm::new((&key).into()),
            secrets: RwLock::new(HashMap::new()),
            persist_path: None,
        }
    }

    /// Open or create a persistent vault storing ciphertext in `data_dir/credentials.json`
    /// and the 32-byte key in `data_dir/vault.key` (mode `0600` on Unix).
    pub fn open(data_dir: impl AsRef<Path>) -> std::io::Result<Self> {
        let dir = data_dir.as_ref();
        std::fs::create_dir_all(dir)?;
        let key = load_or_create_key(&dir.join("vault.key"))?;
        let persist_path = dir.join("credentials.json");
        let mut map = HashMap::new();
        if persist_path.exists() {
            let raw = std::fs::read_to_string(&persist_path)?;
            if !raw.trim().is_empty() {
                map = serde_json::from_str(&raw).map_err(|e| {
                    std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string())
                })?;
            }
        }
        Ok(Self {
            cipher: Aes256Gcm::new((&key).into()),
            secrets: RwLock::new(map),
            persist_path: Some(persist_path),
        })
    }

    fn persist(&self, guard: &HashMap<Uuid, SealedSecret>) {
        let Some(path) = &self.persist_path else {
            return;
        };
        if let Ok(json) = serde_json::to_vec_pretty(guard) {
            let _ = write_private_file(path, &json);
        }
    }

    /// Encrypt and store `plaintext_token` under `daemon_id`.
    pub fn set(&self, daemon_id: Uuid, plaintext_token: &str) -> Result<(), String> {
        let mut nonce_bytes = [0u8; 12];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ct = self
            .cipher
            .encrypt(nonce, plaintext_token.as_bytes())
            .map_err(|e| format!("encrypt failed: {e}"))?;
        let sealed = SealedSecret {
            nonce_b64: B64.encode(nonce_bytes),
            ciphertext_b64: B64.encode(ct),
        };
        let mut guard = self
            .secrets
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.insert(daemon_id, sealed);
        self.persist(&guard);
        Ok(())
    }

    /// Decrypt and return the stored token for `daemon_id`, if any.
    pub fn get(&self, daemon_id: Uuid) -> Option<String> {
        let sealed = self
            .secrets
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(&daemon_id)
            .cloned()?;
        let nonce_bytes = B64.decode(sealed.nonce_b64).ok()?;
        if nonce_bytes.len() != 12 {
            return None;
        }
        let ct = B64.decode(sealed.ciphertext_b64).ok()?;
        let nonce = Nonce::from_slice(&nonce_bytes);
        let pt = self.cipher.decrypt(nonce, ct.as_ref()).ok()?;
        String::from_utf8(pt).ok()
    }

    /// Whether an encrypted credential exists for `daemon_id`.
    pub fn has(&self, daemon_id: Uuid) -> bool {
        self.secrets
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .contains_key(&daemon_id)
    }

    /// Delete any stored credential for `daemon_id`.
    pub fn remove(&self, daemon_id: Uuid) -> bool {
        let mut guard = self
            .secrets
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let removed = guard.remove(&daemon_id).is_some();
        if removed {
            self.persist(&guard);
        }
        removed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypts_persists_and_decrypts_tokens_without_plaintext_on_disk() {
        let dir = std::env::temp_dir().join(format!("mcsl_vault_{}", Uuid::new_v4()));
        let id = Uuid::new_v4();
        let secret = "mcsl_super_secret_daemon_token_12345";

        {
            let vault = CredentialVault::open(&dir).unwrap();
            vault.set(id, secret).unwrap();
            assert!(vault.has(id));
            assert_eq!(vault.get(id).as_deref(), Some(secret));
        }

        let on_disk = std::fs::read_to_string(dir.join("credentials.json")).unwrap();
        assert!(!on_disk.contains(secret), "plaintext must never be written");

        let reopened = CredentialVault::open(&dir).unwrap();
        assert_eq!(reopened.get(id).as_deref(), Some(secret));
        assert!(reopened.remove(id));
        assert!(!reopened.has(id));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupted_nonce_returns_none_without_panicking() {
        let dir = std::env::temp_dir().join(format!("mcsl_vault_bad_{}", Uuid::new_v4()));
        let id = Uuid::new_v4();
        std::fs::create_dir_all(&dir).unwrap();
        let vault = CredentialVault::open(&dir).unwrap();
        vault.set(id, "secret").unwrap();
        drop(vault);

        let path = dir.join("credentials.json");
        let mut parsed: HashMap<Uuid, SealedSecret> =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        parsed.get_mut(&id).unwrap().nonce_b64 = B64.encode([1u8, 2, 3]);
        std::fs::write(&path, serde_json::to_vec(&parsed).unwrap()).unwrap();

        let reopened = CredentialVault::open(&dir).unwrap();
        assert_eq!(reopened.get(id), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
