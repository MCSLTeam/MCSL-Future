//! Scoped short-lived access token store for `/api/v2` authentication and permission checks,
//! with optional persistence via `mcsl_core::repository::DaemonStore`.

use std::collections::HashMap;
use std::sync::Mutex;

use mcsl_core::repository::DaemonStore;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

const AUTH_TOKENS_KV_KEY: &str = "auth_tokens";

/// Issued access token metadata and effective permission snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TokenRecord {
    pub token: String,
    pub permissions: Vec<String>,
    pub expires_at_ms: i64,
    #[serde(default)]
    pub persistent: bool,
}

impl TokenRecord {
    pub const fn is_expired(&self, now_ms: i64) -> bool {
        now_ms >= self.expires_at_ms
    }

    pub fn allows(&self, permission: &str) -> bool {
        self.permissions.iter().any(|p| p == "*" || p == permission)
    }
}

/// Thread-safe token issuer/verifier with optional JSON KV persistence.
#[derive(Default)]
pub struct AuthManager {
    tokens: Mutex<HashMap<String, TokenRecord>>,
}

impl AuthManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Register an explicit token string (e.g. a configured bootstrap root token).
    pub fn register_token(
        &self,
        token: impl Into<String>,
        permissions: Vec<String>,
        expires_at_ms: i64,
    ) -> TokenRecord {
        let token = token.into();
        let record = TokenRecord {
            token: token.clone(),
            permissions,
            expires_at_ms,
            persistent: false,
        };
        let mut guard = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.insert(token, record.clone());
        record
    }

    /// Issue a new random scoped token valid for `ttl_ms` milliseconds.
    pub fn issue(&self, permissions: Vec<String>, ttl_ms: i64, now_ms: i64) -> TokenRecord {
        let token = format!("mcsl_{}", Uuid::new_v4().simple());
        let record = TokenRecord {
            token: token.clone(),
            permissions,
            expires_at_ms: now_ms + ttl_ms.max(1_000),
            persistent: true,
        };
        let mut guard = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.insert(token, record.clone());
        record
    }

    /// Revoke an existing token. Returns `true` if a token was removed.
    pub fn revoke(&self, token: &str) -> bool {
        self.tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(token)
            .is_some()
    }

    /// Return all non-expired tokens (pruning expired entries).
    pub fn list_active(&self, now_ms: i64) -> Vec<TokenRecord> {
        let mut guard = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.retain(|_, rec| !rec.is_expired(now_ms));
        guard.values().cloned().collect()
    }

    /// Verify a token string, returning its record if valid and unexpired.
    pub fn verify(&self, token: &str, now_ms: i64) -> Option<TokenRecord> {
        let mut guard = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let rec = guard.get(token)?;
        if rec.is_expired(now_ms) {
            guard.remove(token);
            return None;
        }
        Some(rec.clone())
    }

    /// Persist all non-expired persistent tokens into `store` under `auth_tokens`.
    pub fn save_to_store(&self, store: &dyn DaemonStore, now_ms: i64) {
        let mut guard = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.retain(|_, rec| !rec.is_expired(now_ms));
        let persistent: Vec<&TokenRecord> = guard.values().filter(|r| r.persistent).collect();
        if let Ok(json) = serde_json::to_string(&persistent) {
            let _ = store.set_kv(AUTH_TOKENS_KV_KEY, &json);
        }
    }

    /// Load previously persisted non-expired tokens from `store`.
    pub fn load_from_store(&self, store: &dyn DaemonStore, now_ms: i64) {
        let Some(raw) = store.get_kv(AUTH_TOKENS_KV_KEY) else {
            return;
        };
        let Ok(records) = serde_json::from_str::<Vec<TokenRecord>>(&raw) else {
            return;
        };
        let mut guard = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        for mut rec in records {
            if !rec.is_expired(now_ms) {
                rec.persistent = true;
                guard.insert(rec.token.clone(), rec);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mcsl_core::repository::RepositoryError;
    use std::sync::Mutex as StdMutex;

    #[derive(Default)]
    struct KvOnlyStore {
        inner: mcsl_core::repository::InMemoryStore,
        kv: StdMutex<HashMap<String, String>>,
    }

    impl mcsl_core::repository::InstanceRepository for KvOnlyStore {
        fn get(&self, id: Uuid) -> Option<mcsl_core::domain::InstanceRecord> {
            self.inner.get(id)
        }
        fn list(&self) -> Vec<mcsl_core::domain::InstanceRecord> {
            self.inner.list()
        }
        fn insert(
            &self,
            record: mcsl_core::domain::InstanceRecord,
        ) -> Result<mcsl_core::domain::InstanceRecord, RepositoryError> {
            self.inner.insert(record)
        }
        fn update_cas(
            &self,
            expected_version: i64,
            record: mcsl_core::domain::InstanceRecord,
        ) -> Result<mcsl_core::domain::InstanceRecord, RepositoryError> {
            self.inner.update_cas(expected_version, record)
        }
        fn remove(&self, id: Uuid) -> Result<mcsl_core::domain::InstanceRecord, RepositoryError> {
            self.inner.remove(id)
        }
    }

    impl mcsl_core::repository::OperationRepository for KvOnlyStore {
        fn get(&self, id: Uuid) -> Option<mcsl_core::domain::OperationRecord> {
            self.inner.get(id)
        }
        fn list(&self) -> Vec<mcsl_core::domain::OperationRecord> {
            self.inner.list()
        }
        fn upsert(
            &self,
            record: mcsl_core::domain::OperationRecord,
        ) -> Result<mcsl_core::domain::OperationRecord, RepositoryError> {
            self.inner.upsert(record)
        }
    }

    impl mcsl_core::repository::LeaseLockRepository for KvOnlyStore {
        fn acquire(
            &self,
            resource_key: &str,
            owner: &str,
            ttl_ms: i64,
            now_ms: i64,
        ) -> Result<mcsl_core::domain::LeaseLock, RepositoryError> {
            self.inner.acquire(resource_key, owner, ttl_ms, now_ms)
        }
        fn renew(
            &self,
            resource_key: &str,
            owner: &str,
            fencing_token: i64,
            ttl_ms: i64,
            now_ms: i64,
        ) -> Result<mcsl_core::domain::LeaseLock, RepositoryError> {
            self.inner
                .renew(resource_key, owner, fencing_token, ttl_ms, now_ms)
        }
        fn release(
            &self,
            resource_key: &str,
            owner: &str,
            fencing_token: i64,
            now_ms: i64,
        ) -> Result<(), RepositoryError> {
            self.inner
                .release(resource_key, owner, fencing_token, now_ms)
        }
    }

    impl DaemonStore for KvOnlyStore {
        fn set_kv(&self, key: &str, value: &str) -> Result<(), RepositoryError> {
            self.kv
                .lock()
                .unwrap()
                .insert(key.to_owned(), value.to_owned());
            Ok(())
        }
        fn get_kv(&self, key: &str) -> Option<String> {
            self.kv.lock().unwrap().get(key).cloned()
        }
    }

    #[test]
    fn issues_verifies_checks_permissions_and_expires() {
        let auth = AuthManager::new();
        let rec = auth.issue(vec!["mcsl.daemon.ping".into()], 5_000, 1_000);
        assert!(rec.allows("mcsl.daemon.ping"));
        assert!(!rec.allows("mcsl.file.delete"));

        assert!(auth.verify(&rec.token, 5_999).is_some());
        assert!(auth.verify(&rec.token, 6_000).is_none());
        assert!(auth.verify("unknown", 2_000).is_none());
    }

    #[test]
    fn persists_active_tokens_and_prunes_expired_entries() {
        let store = KvOnlyStore::default();
        let auth = AuthManager::new();
        let valid = auth.issue(vec!["mcsl.instance.list".into()], 10_000, 1_000);
        let expired = auth.issue(vec!["mcsl.instance.list".into()], 1_000, 1_000);
        auth.save_to_store(&store, 5_000);

        let restored = AuthManager::new();
        restored.load_from_store(&store, 5_000);
        assert!(restored.verify(&valid.token, 5_000).is_some());
        assert!(restored.verify(&expired.token, 5_000).is_none());
        assert!(restored.revoke(&valid.token));
        assert!(restored.verify(&valid.token, 5_000).is_none());
    }
}
