//! Ed25519 extension package signing, verification, and trust-root management.

use std::collections::HashMap;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use rand_core::OsRng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum SignatureError {
    #[error("invalid base64 encoding: {0}")]
    InvalidEncoding(String),
    #[error("invalid ed25519 public key length or bytes")]
    InvalidPublicKey,
    #[error("invalid ed25519 signature bytes")]
    InvalidSignature,
    #[error("untrusted signer key_id: {0}")]
    UntrustedKey(String),
    #[error("digest mismatch: expected {expected}, actual {actual}")]
    DigestMismatch { expected: String, actual: String },
    #[error("ed25519 signature verification failed")]
    VerificationFailed,
}

/// Detached Ed25519 signature envelope matching `mcsl-extension-signature-1.0`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExtensionSignature {
    pub algorithm: String,
    pub key_id: String,
    pub sha256: String,
    pub signature_b64: String,
}

/// Trusted publisher public key entry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrustRoot {
    pub key_id: String,
    pub label: String,
    pub public_key_b64: String,
}

/// Compute lowercase hex SHA-256 digest of `bytes`.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// Generate a fresh random Ed25519 signing keypair and return `(signing_key, public_key_b64)`.
pub fn generate_keypair() -> (SigningKey, String) {
    let sk = SigningKey::generate(&mut OsRng);
    let pk_b64 = B64.encode(sk.verifying_key().to_bytes());
    (sk, pk_b64)
}

/// Sign `payload` bytes with `signing_key` and return a detached [`ExtensionSignature`].
pub fn sign_payload(
    key_id: impl Into<String>,
    signing_key: &SigningKey,
    payload: &[u8],
) -> ExtensionSignature {
    let digest = sha256_hex(payload);
    let sig = signing_key.sign(digest.as_bytes());
    ExtensionSignature {
        algorithm: "ed25519".to_owned(),
        key_id: key_id.into(),
        sha256: digest,
        signature_b64: B64.encode(sig.to_bytes()),
    }
}

/// In-memory store of trusted Ed25519 publisher public keys.
#[derive(Debug, Clone, Default)]
pub struct TrustRootStore {
    roots: HashMap<String, TrustRoot>,
}

impl TrustRootStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add_root(&mut self, root: TrustRoot) -> Result<(), SignatureError> {
        let _ = decode_verifying_key(&root.public_key_b64)?;
        self.roots.insert(root.key_id.clone(), root);
        Ok(())
    }

    pub fn remove_root(&mut self, key_id: &str) -> Option<TrustRoot> {
        self.roots.remove(key_id)
    }

    pub fn list(&self) -> Vec<TrustRoot> {
        let mut items: Vec<_> = self.roots.values().cloned().collect();
        items.sort_by(|a, b| a.key_id.cmp(&b.key_id));
        items
    }

    /// Verify `payload` bytes against `envelope` using a pinned trust root.
    pub fn verify(
        &self,
        payload: &[u8],
        envelope: &ExtensionSignature,
    ) -> Result<(), SignatureError> {
        let root = self
            .roots
            .get(&envelope.key_id)
            .ok_or_else(|| SignatureError::UntrustedKey(envelope.key_id.clone()))?;
        let vk = decode_verifying_key(&root.public_key_b64)?;

        let actual_sha = sha256_hex(payload);
        if !actual_sha.eq_ignore_ascii_case(&envelope.sha256) {
            return Err(SignatureError::DigestMismatch {
                expected: envelope.sha256.clone(),
                actual: actual_sha,
            });
        }

        let sig_bytes = B64
            .decode(envelope.signature_b64.trim())
            .map_err(|e| SignatureError::InvalidEncoding(e.to_string()))?;
        let sig_arr: [u8; 64] = sig_bytes
            .try_into()
            .map_err(|_| SignatureError::InvalidSignature)?;
        let sig = Signature::from_bytes(&sig_arr);
        vk.verify(actual_sha.as_bytes(), &sig)
            .map_err(|_| SignatureError::VerificationFailed)
    }
}

fn decode_verifying_key(b64: &str) -> Result<VerifyingKey, SignatureError> {
    let bytes = B64
        .decode(b64.trim())
        .map_err(|e| SignatureError::InvalidEncoding(e.to_string()))?;
    let arr: [u8; 32] = bytes
        .try_into()
        .map_err(|_| SignatureError::InvalidPublicKey)?;
    VerifyingKey::from_bytes(&arr).map_err(|_| SignatureError::InvalidPublicKey)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_verifies_and_rejects_tampered_or_untrusted_extensions() {
        let (sk, pk_b64) = generate_keypair();
        let payload = br#"{"id":"mcsl.demo","version":"1.0.0"}"#;
        let envelope = sign_payload("official-root", &sk, payload);

        let mut store = TrustRootStore::new();
        assert_eq!(
            store.verify(payload, &envelope),
            Err(SignatureError::UntrustedKey("official-root".into()))
        );

        store
            .add_root(TrustRoot {
                key_id: "official-root".into(),
                label: "MCSL Official".into(),
                public_key_b64: pk_b64,
            })
            .unwrap();
        assert!(store.verify(payload, &envelope).is_ok());

        let tampered = br#"{"id":"mcsl.demo","version":"9.9.9"}"#;
        assert!(matches!(
            store.verify(tampered, &envelope),
            Err(SignatureError::DigestMismatch { .. })
        ));

        let mut bad_sig = envelope;
        bad_sig.signature_b64 = B64.encode([0u8; 64]);
        assert_eq!(
            store.verify(payload, &bad_sig),
            Err(SignatureError::VerificationFailed)
        );
    }
}
