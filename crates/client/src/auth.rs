//! Client control-plane IAM: Argon2id password hashing, HS256 JWT issuance/verification,
//! and RBAC user management persisted atomically to disk.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::{SystemTime, UNIX_EPOCH};

use argon2::Argon2;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

pub const DEFAULT_JWT_TTL_SECS: u64 = 24 * 60 * 60;

/// Current Unix timestamp in seconds.
pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Admin,
    Operator,
    Viewer,
}

impl Role {
    pub fn can_manage_users(self) -> bool {
        matches!(self, Self::Admin)
    }

    pub fn can_manage_nodes(self) -> bool {
        matches!(self, Self::Admin | Self::Operator)
    }

    pub fn can_access_proxy(self) -> bool {
        true
    }
}

/// Persisted user record (password stored strictly as Argon2id PHC string).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserRecord {
    pub id: Uuid,
    pub username: String,
    pub password_hash: String,
    pub role: Role,
    pub created_at_secs: u64,
}

/// Secret-free user projection safe to return over HTTP APIs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UserView {
    pub id: Uuid,
    pub username: String,
    pub role: Role,
    pub created_at_secs: u64,
}

impl From<&UserRecord> for UserView {
    fn from(u: &UserRecord) -> Self {
        Self {
            id: u.id,
            username: u.username.clone(),
            role: u.role,
            created_at_secs: u.created_at_secs,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JwtClaims {
    pub sub: String,
    pub username: String,
    pub role: Role,
    pub iat: u64,
    pub exp: u64,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum AuthError {
    #[error("setup has already been completed")]
    AlreadyInitialized,
    #[error("invalid username or password")]
    InvalidCredentials,
    #[error("invalid username (3-64 ASCII chars: letters, digits, '_', '-', '.')")]
    InvalidUsername,
    #[error("password must be at least 8 characters")]
    WeakPassword,
    #[error("user already exists")]
    UserExists,
    #[error("user not found")]
    UserNotFound,
    #[error("cannot delete the last admin account")]
    LastAdmin,
    #[error("internal authentication error: {0}")]
    Internal(String),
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

fn load_or_create_jwt_secret(path: &Path) -> std::io::Result<Vec<u8>> {
    if path.exists() {
        let raw = std::fs::read_to_string(path)?;
        let decoded = B64
            .decode(raw.trim())
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string()))?;
        if decoded.len() >= 32 {
            return Ok(decoded);
        }
    }
    let mut secret = vec![0u8; 32];
    OsRng.fill_bytes(&mut secret);
    write_private_file(path, B64.encode(&secret).as_bytes())?;
    Ok(secret)
}

fn generate_random_password(len: usize) -> String {
    const CHARSET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    let mut bytes = vec![0u8; len];
    OsRng.fill_bytes(&mut bytes);
    bytes
        .into_iter()
        .map(|b| CHARSET[(b as usize) % CHARSET.len()] as char)
        .collect()
}

fn validate_username(username: &str) -> Result<String, AuthError> {
    let trimmed = username.trim();
    if trimmed.len() < 3
        || trimmed.len() > 64
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
    {
        return Err(AuthError::InvalidUsername);
    }
    Ok(trimmed.to_owned())
}

fn hash_password(password: &str) -> Result<String, AuthError> {
    if password.len() < 8 {
        return Err(AuthError::WeakPassword);
    }
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| AuthError::Internal(e.to_string()))
}

fn verify_password(password: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

/// Thread-safe client IAM store managing users, Argon2id hashes, and HS256 JWTs.
pub struct ClientAuth {
    jwt_secret: Vec<u8>,
    jwt_ttl_secs: u64,
    users: RwLock<HashMap<Uuid, UserRecord>>,
    persist_path: Option<PathBuf>,
    require_auth: bool,
}

impl Default for ClientAuth {
    fn default() -> Self {
        Self::in_memory(true)
    }
}

impl ClientAuth {
    /// Ephemeral in-memory IAM manager (for tests and `--no-auth` mode).
    pub fn in_memory(require_auth: bool) -> Self {
        let mut secret = vec![0u8; 32];
        OsRng.fill_bytes(&mut secret);
        Self {
            jwt_secret: secret,
            jwt_ttl_secs: DEFAULT_JWT_TTL_SECS,
            users: RwLock::new(HashMap::new()),
            persist_path: None,
            require_auth,
        }
    }

    /// Open or create a persistent IAM store backed by `data_dir/users.json` and `jwt.secret`.
    pub fn open(data_dir: impl AsRef<Path>, require_auth: bool) -> std::io::Result<Self> {
        let dir = data_dir.as_ref();
        std::fs::create_dir_all(dir)?;
        let jwt_secret = load_or_create_jwt_secret(&dir.join("jwt.secret"))?;
        let persist_path = dir.join("users.json");
        let mut users = HashMap::new();
        if persist_path.exists() {
            let raw = std::fs::read_to_string(&persist_path)?;
            if !raw.trim().is_empty() {
                let items: Vec<UserRecord> = serde_json::from_str(&raw).map_err(|e| {
                    std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string())
                })?;
                for u in items {
                    users.insert(u.id, u);
                }
            }
        }
        Ok(Self {
            jwt_secret,
            jwt_ttl_secs: DEFAULT_JWT_TTL_SECS,
            users: RwLock::new(users),
            persist_path: Some(persist_path),
            require_auth,
        })
    }

    pub const fn require_auth(&self) -> bool {
        self.require_auth
    }

    pub fn has_users(&self) -> bool {
        !self
            .users
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .is_empty()
    }

    fn persist(&self, guard: &HashMap<Uuid, UserRecord>) {
        let Some(path) = &self.persist_path else {
            return;
        };
        let mut items: Vec<_> = guard.values().cloned().collect();
        items.sort_by_key(|u| (u.created_at_secs, u.username.clone()));
        if let Ok(json) = serde_json::to_vec_pretty(&items) {
            let _ = write_private_file(path, &json);
        }
    }

    /// Bootstrap the first admin account (fails if any user already exists).
    pub fn setup_admin(
        &self,
        username: &str,
        password: &str,
    ) -> Result<(UserView, String), AuthError> {
        let username = validate_username(username)?;
        let password_hash = hash_password(password)?;
        let record = UserRecord {
            id: Uuid::new_v4(),
            username,
            password_hash,
            role: Role::Admin,
            created_at_secs: now_secs(),
        };
        {
            let mut guard = self
                .users
                .write()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if !guard.is_empty() {
                return Err(AuthError::AlreadyInitialized);
            }
            guard.insert(record.id, record.clone());
            self.persist(&guard);
        }
        let token = self.issue_jwt(&record)?;
        Ok((UserView::from(&record), token))
    }

    /// Automatically create a default `admin` super-admin with a random password if auth is
    /// enabled and no users exist yet. Returns `Some((username, password))` only on first boot.
    pub fn ensure_default_admin(&self) -> Result<Option<(String, String)>, AuthError> {
        if !self.require_auth || self.has_users() {
            return Ok(None);
        }
        let password = generate_random_password(20);
        match self.setup_admin("admin", &password) {
            Ok((user, _)) => Ok(Some((user.username, password))),
            Err(AuthError::AlreadyInitialized) => Ok(None),
            Err(err) => Err(err),
        }
    }

    /// Verify credentials and issue a signed HS256 JWT.
    pub fn login(&self, username: &str, password: &str) -> Result<(UserView, String), AuthError> {
        let normalized = username.trim();
        let record = self
            .users
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .values()
            .find(|u| u.username.eq_ignore_ascii_case(normalized))
            .cloned()
            .ok_or(AuthError::InvalidCredentials)?;
        if !verify_password(password, &record.password_hash) {
            return Err(AuthError::InvalidCredentials);
        }
        let token = self.issue_jwt(&record)?;
        Ok((UserView::from(&record), token))
    }

    pub fn issue_jwt(&self, user: &UserRecord) -> Result<String, AuthError> {
        let iat = now_secs();
        let claims = JwtClaims {
            sub: user.id.to_string(),
            username: user.username.clone(),
            role: user.role,
            iat,
            exp: iat + self.jwt_ttl_secs,
        };
        encode(
            &Header::new(Algorithm::HS256),
            &claims,
            &EncodingKey::from_secret(&self.jwt_secret),
        )
        .map_err(|e| AuthError::Internal(e.to_string()))
    }

    pub fn verify_jwt(&self, token: &str) -> Option<JwtClaims> {
        let mut validation = Validation::new(Algorithm::HS256);
        validation.validate_exp = true;
        let data = decode::<JwtClaims>(
            token,
            &DecodingKey::from_secret(&self.jwt_secret),
            &validation,
        )
        .ok()?;
        // Ensure the user still exists so deleting a user immediately revokes their JWT.
        let id = Uuid::parse_str(&data.claims.sub).ok()?;
        let guard = self
            .users
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let user = guard.get(&id)?;
        let mut claims = data.claims;
        claims.role = user.role;
        claims.username = user.username.clone();
        Some(claims)
    }

    pub fn list_users(&self) -> Vec<UserView> {
        let guard = self
            .users
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut items: Vec<_> = guard.values().map(UserView::from).collect();
        items.sort_by_key(|u| (u.created_at_secs, u.username.clone()));
        items
    }

    pub fn create_user(
        &self,
        username: &str,
        password: &str,
        role: Role,
    ) -> Result<UserView, AuthError> {
        let username = validate_username(username)?;
        let password_hash = hash_password(password)?;
        let record = UserRecord {
            id: Uuid::new_v4(),
            username,
            password_hash,
            role,
            created_at_secs: now_secs(),
        };
        let mut guard = self
            .users
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if guard
            .values()
            .any(|u| u.username.eq_ignore_ascii_case(&record.username))
        {
            return Err(AuthError::UserExists);
        }
        guard.insert(record.id, record.clone());
        self.persist(&guard);
        Ok(UserView::from(&record))
    }

    pub fn update_password(&self, id: Uuid, new_password: &str) -> Result<(), AuthError> {
        let new_hash = hash_password(new_password)?;
        let mut guard = self
            .users
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some(user) = guard.get_mut(&id) else {
            return Err(AuthError::UserNotFound);
        };
        user.password_hash = new_hash;
        self.persist(&guard);
        Ok(())
    }

    pub fn delete_user(&self, id: Uuid) -> Result<UserView, AuthError> {
        let mut guard = self
            .users
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some(target) = guard.get(&id) else {
            return Err(AuthError::UserNotFound);
        };
        if target.role == Role::Admin
            && guard.values().filter(|u| u.role == Role::Admin).count() <= 1
        {
            return Err(AuthError::LastAdmin);
        }
        let removed = guard.remove(&id).ok_or(AuthError::UserNotFound)?;
        self.persist(&guard);
        Ok(UserView::from(&removed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setup_login_jwt_rbac_and_persistence_work_end_to_end() {
        let dir = std::env::temp_dir().join(format!("mcsl_iam_{}", Uuid::new_v4()));
        let (admin, token) = {
            let iam = ClientAuth::open(&dir, true).unwrap();
            assert!(!iam.has_users());
            let (admin, tok) = iam.setup_admin("admin", "StrongPass!1").unwrap();
            assert_eq!(admin.role, Role::Admin);
            assert!(matches!(
                iam.setup_admin("admin2", "StrongPass!2"),
                Err(AuthError::AlreadyInitialized)
            ));
            assert!(matches!(
                iam.login("admin", "wrong-password"),
                Err(AuthError::InvalidCredentials)
            ));
            let (_, login_tok) = iam.login("admin", "StrongPass!1").unwrap();
            let claims = iam.verify_jwt(&login_tok).unwrap();
            assert_eq!(claims.username, "admin");
            assert_eq!(claims.role, Role::Admin);
            assert!(iam.verify_jwt(&format!("{tok}x")).is_none());

            let viewer = iam
                .create_user("viewer", "ViewerPass!1", Role::Viewer)
                .unwrap();
            assert!(!viewer.role.can_manage_nodes());
            assert!(matches!(
                iam.delete_user(admin.id),
                Err(AuthError::LastAdmin)
            ));
            (admin, tok)
        };

        // Reopen and confirm users + JWT secret survived restart.
        let reopened = ClientAuth::open(&dir, true).unwrap();
        assert!(reopened.has_users());
        assert_eq!(reopened.list_users().len(), 2);
        assert!(reopened.verify_jwt(&token).is_some());
        let viewer_id = reopened
            .list_users()
            .into_iter()
            .find(|u| u.username == "viewer")
            .unwrap()
            .id;
        reopened.delete_user(viewer_id).unwrap();
        assert_eq!(reopened.list_users().len(), 1);
        assert!(admin.role.can_manage_users());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ensure_default_admin_bootstraps_once_with_random_password() {
        let dir = std::env::temp_dir().join(format!("mcsl_auto_admin_{}", Uuid::new_v4()));
        let auth = ClientAuth::open(&dir, true).unwrap();
        let (username, password) = auth.ensure_default_admin().unwrap().expect("should create");
        assert_eq!(username, "admin");
        assert!(password.len() >= 16);
        assert!(auth.ensure_default_admin().unwrap().is_none());
        let (user, tok) = auth.login(&username, &password).unwrap();
        assert_eq!(user.role, Role::Admin);
        assert!(auth.verify_jwt(&tok).is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
