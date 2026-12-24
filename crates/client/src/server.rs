//! Axum HTTP management endpoints (IAM/JWT/RBAC, encrypted node CRUD) and zero-parsing
//! `/proxy/{daemon_id}/api/v2` WebSocket relay for `mcsl-client`.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::ws::{Message as AxumMsg, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, RawQuery, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use mcsl_protocol::PROTOCOL_VERSION;
use rust_embed::Embed;
use serde::Deserialize;
use serde_json::json;
use tokio_tungstenite::connect_async_tls_with_config;
use tokio_tungstenite::tungstenite::Message as TungMsg;
use tracing::{debug, warn};
use uuid::Uuid;

use crate::auth::{AuthError, ClientAuth, JwtClaims, Role};
use crate::registry::{DaemonNode, NodeRegistry};
use crate::tofu::build_tofu_connector;
use crate::vault::CredentialVault;

const SESSION_COOKIE_NAME: &str = "mcsl_session";

/// Shared state for the `mcsl-client` control plane and relay server.
pub struct ClientState {
    pub registry: Arc<NodeRegistry>,
    pub auth: Arc<ClientAuth>,
    pub vault: Arc<CredentialVault>,
}

impl Default for ClientState {
    fn default() -> Self {
        Self::new()
    }
}

impl ClientState {
    /// Ephemeral default state (auth disabled on `/proxy` for embedded test fixtures).
    pub fn new() -> Self {
        Self {
            registry: Arc::new(NodeRegistry::new()),
            auth: Arc::new(ClientAuth::in_memory(false)),
            vault: Arc::new(CredentialVault::in_memory()),
        }
    }

    pub fn with_registry(registry: Arc<NodeRegistry>) -> Self {
        Self {
            registry,
            auth: Arc::new(ClientAuth::in_memory(false)),
            vault: Arc::new(CredentialVault::in_memory()),
        }
    }

    pub fn with_components(
        registry: Arc<NodeRegistry>,
        auth: Arc<ClientAuth>,
        vault: Arc<CredentialVault>,
    ) -> Self {
        Self {
            registry,
            auth,
            vault,
        }
    }
}

#[derive(Embed)]
#[folder = "../../apps/web/dist"]
struct WebAssets;

/// Build the Axum [`Router`] for `mcsl-client`, embedding `apps/web/dist` via `rust-embed`.
pub fn build_router(state: Arc<ClientState>) -> Router {
    Router::new()
        .route("/info", get(root_info))
        .route("/api/client/auth/status", get(auth_status))
        .route("/api/client/auth/setup", post(auth_setup))
        .route("/api/client/auth/login", post(auth_login))
        .route("/api/client/auth/logout", post(auth_logout))
        .route("/api/client/auth/me", get(auth_me))
        .route("/api/client/users", get(list_users).post(create_user))
        .route("/api/client/users/{id}", delete(delete_user))
        .route("/api/client/nodes", get(list_nodes).post(upsert_node))
        .route(
            "/api/client/nodes/{id}",
            axum::routing::put(update_node).delete(delete_node),
        )
        .route("/api/client/mirrors/{provider}", get(mirror_root))
        .route("/api/client/mirrors/{provider}/{*rest}", get(mirror_sub))
        .route("/api/client/alist/list", get(alist_list_proxy))
        .route("/api/client/alist/get", get(alist_get_proxy))
        .route("/proxy/{daemon_id}/api/v2", get(ws_proxy))
        .route(
            "/ext/{daemon_id}/{plugin_id}/{*path}",
            get(proxy_extension_asset),
        )
        .route(
            "/api/client/daemon/{daemon_id}/{*rest}",
            get(proxy_daemon_helper).post(proxy_daemon_helper),
        )
        .fallback(serve_static)
        .with_state(state)
}

fn content_type_for(path: &str) -> &'static str {
    if path.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if path.ends_with(".js") || path.ends_with(".mjs") {
        "text/javascript; charset=utf-8"
    } else if path.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if path.ends_with(".svg") {
        "image/svg+xml"
    } else if path.ends_with(".png") {
        "image/png"
    } else if path.ends_with(".json") || path.ends_with(".webmanifest") {
        "application/json"
    } else if path.ends_with(".woff2") {
        "font/woff2"
    } else {
        "application/octet-stream"
    }
}

async fn serve_static(uri: Uri) -> impl IntoResponse {
    let raw = uri.path().trim_start_matches('/');
    let path = if raw.is_empty() { "index.html" } else { raw };

    // Do not fall back to SPA index.html for unknown API/proxy paths.
    if path.starts_with("api/") || path.starts_with("proxy/") {
        return (StatusCode::NOT_FOUND, "Not Found").into_response();
    }

    if let Some(file) = WebAssets::get(path) {
        return (
            [(header::CONTENT_TYPE, content_type_for(path))],
            file.data.into_owned(),
        )
            .into_response();
    }

    match WebAssets::get("index.html") {
        Some(index) => (
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            index.data.into_owned(),
        )
            .into_response(),
        None => (
            StatusCode::NOT_FOUND,
            "Embedded WebUI not built (run pnpm --filter @mcslteam/mcsl-web build)",
        )
            .into_response(),
    }
}

fn extract_bearer_or_cookie(
    headers: &HeaderMap,
    query: Option<&HashMap<String, String>>,
) -> Option<String> {
    if let Some(auth) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .filter(|s| !s.is_empty())
    {
        return Some(auth.to_owned());
    }
    if let Some(tok) = query
        .and_then(|q| q.get("client_token"))
        .filter(|s| !s.is_empty())
    {
        return Some(tok.clone());
    }
    if let Some(cookies) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) {
        for part in cookies.split(';') {
            let trimmed = part.trim();
            if let Some(val) = trimmed.strip_prefix(&format!("{SESSION_COOKIE_NAME}="))
                && !val.is_empty()
            {
                return Some(val.to_owned());
            }
        }
    }
    None
}

fn session_cookie(token: &str, max_age_secs: u64) -> HeaderValue {
    let val = format!(
        "{SESSION_COOKIE_NAME}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={max_age_secs}"
    );
    HeaderValue::from_str(&val).unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn auth_error_response(err: AuthError) -> Response {
    let status = match err {
        AuthError::AlreadyInitialized | AuthError::UserExists | AuthError::LastAdmin => {
            StatusCode::CONFLICT
        }
        AuthError::InvalidCredentials => StatusCode::UNAUTHORIZED,
        AuthError::InvalidUsername | AuthError::WeakPassword => StatusCode::BAD_REQUEST,
        AuthError::UserNotFound => StatusCode::NOT_FOUND,
        AuthError::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
    };
    (status, Json(json!({ "error": err.to_string() }))).into_response()
}

fn require_user(
    state: &ClientState,
    headers: &HeaderMap,
    query: Option<&HashMap<String, String>>,
) -> Result<Option<JwtClaims>, Response> {
    if !state.auth.require_auth() {
        return Ok(None);
    }
    let Some(tok) = extract_bearer_or_cookie(headers, query) else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "authentication_required" })),
        )
            .into_response());
    };
    let Some(claims) = state.auth.verify_jwt(&tok) else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "invalid_or_expired_session" })),
        )
            .into_response());
    };
    Ok(Some(claims))
}

fn require_role(
    state: &ClientState,
    headers: &HeaderMap,
    check: fn(Role) -> bool,
) -> Result<(), Response> {
    if let Some(claims) = require_user(state, headers, None)?
        && !check(claims.role)
    {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "insufficient_permissions" })),
        )
            .into_response());
    }
    Ok(())
}

async fn root_info(State(state): State<Arc<ClientState>>) -> impl IntoResponse {
    let node_count = state.registry.list().len();
    Json(json!({
        "service": "mcsl-client",
        "client_version": env!("CARGO_PKG_VERSION"),
        "protocol_version": PROTOCOL_VERSION,
        "node_count": node_count,
        "auth_required": state.auth.require_auth(),
        "initialized": state.auth.has_users(),
        "proxy_pattern": "/proxy/{daemon_id}/api/v2",
    }))
}

async fn auth_status(State(state): State<Arc<ClientState>>) -> impl IntoResponse {
    Json(json!({
        "initialized": state.auth.has_users(),
        "require_auth": state.auth.require_auth(),
    }))
}

#[derive(Debug, Deserialize)]
struct CredentialsReq {
    username: String,
    password: String,
}

async fn auth_setup(
    State(state): State<Arc<ClientState>>,
    Json(req): Json<CredentialsReq>,
) -> Response {
    match state.auth.setup_admin(&req.username, &req.password) {
        Ok((user, token)) => (
            StatusCode::CREATED,
            [(
                header::SET_COOKIE,
                session_cookie(&token, crate::auth::DEFAULT_JWT_TTL_SECS),
            )],
            Json(json!({ "user": user, "token": token })),
        )
            .into_response(),
        Err(err) => auth_error_response(err),
    }
}

async fn auth_login(
    State(state): State<Arc<ClientState>>,
    Json(req): Json<CredentialsReq>,
) -> Response {
    match state.auth.login(&req.username, &req.password) {
        Ok((user, token)) => (
            StatusCode::OK,
            [(
                header::SET_COOKIE,
                session_cookie(&token, crate::auth::DEFAULT_JWT_TTL_SECS),
            )],
            Json(json!({ "user": user, "token": token })),
        )
            .into_response(),
        Err(err) => auth_error_response(err),
    }
}

async fn auth_logout() -> Response {
    (
        StatusCode::OK,
        [(header::SET_COOKIE, session_cookie("", 0))],
        Json(json!({ "ok": true })),
    )
        .into_response()
}

async fn auth_me(State(state): State<Arc<ClientState>>, headers: HeaderMap) -> Response {
    match require_user(&state, &headers, None) {
        Ok(Some(claims)) => Json(json!({
            "user": {
                "id": claims.sub,
                "username": claims.username,
                "role": claims.role,
            }
        }))
        .into_response(),
        Ok(None) => Json(json!({
            "user": {
                "id": "local",
                "username": "local-admin",
                "role": "admin",
            }
        }))
        .into_response(),
        Err(resp) => resp,
    }
}

#[derive(Debug, Deserialize)]
struct CreateUserReq {
    username: String,
    password: String,
    role: Role,
}

async fn list_users(State(state): State<Arc<ClientState>>, headers: HeaderMap) -> Response {
    if let Err(resp) = require_role(&state, &headers, Role::can_manage_users) {
        return resp;
    }
    Json(json!({ "users": state.auth.list_users() })).into_response()
}

async fn create_user(
    State(state): State<Arc<ClientState>>,
    headers: HeaderMap,
    Json(req): Json<CreateUserReq>,
) -> Response {
    if let Err(resp) = require_role(&state, &headers, Role::can_manage_users) {
        return resp;
    }
    match state
        .auth
        .create_user(&req.username, &req.password, req.role)
    {
        Ok(user) => (StatusCode::CREATED, Json(json!({ "user": user }))).into_response(),
        Err(err) => auth_error_response(err),
    }
}

async fn delete_user(
    State(state): State<Arc<ClientState>>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Response {
    if let Err(resp) = require_role(&state, &headers, Role::can_manage_users) {
        return resp;
    }
    match state.auth.delete_user(id) {
        Ok(user) => Json(json!({ "deleted": user })).into_response(),
        Err(err) => auth_error_response(err),
    }
}

#[derive(Debug, Deserialize)]
struct NodeWriteReq {
    id: Option<Uuid>,
    name: String,
    endpoint_url: String,
    token: Option<String>,
}

async fn list_nodes(State(state): State<Arc<ClientState>>, headers: HeaderMap) -> Response {
    if let Err(resp) = require_user(&state, &headers, None) {
        return resp;
    }
    let nodes: Vec<_> = state
        .registry
        .list()
        .into_iter()
        .map(|node| {
            let has_credential = state.vault.has(node.id);
            json!({
                "id": node.id,
                "name": node.name,
                "endpoint_url": node.endpoint_url,
                "tofu_fingerprint": node.tofu_fingerprint,
                "has_credential": has_credential,
            })
        })
        .collect();
    Json(json!({ "nodes": nodes })).into_response()
}

async fn upsert_node(
    State(state): State<Arc<ClientState>>,
    headers: HeaderMap,
    Json(req): Json<NodeWriteReq>,
) -> Response {
    if let Err(resp) = require_role(&state, &headers, Role::can_manage_nodes) {
        return resp;
    }
    if req.name.trim().is_empty()
        || (!req.endpoint_url.starts_with("ws://") && !req.endpoint_url.starts_with("wss://"))
    {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "valid name and ws:// or wss:// endpoint_url required" })),
        )
            .into_response();
    }
    let id = req.id.unwrap_or_else(Uuid::new_v4);
    let endpoint = req.endpoint_url.trim();
    let mut node_record = DaemonNode::new(id, req.name.trim(), endpoint);
    // Preserve pinned TOFU fingerprint when overwriting an existing node with the same endpoint.
    if let Some(existing) = state.registry.get(id)
        && existing.endpoint_url == endpoint
    {
        node_record.tofu_fingerprint = existing.tofu_fingerprint;
    }
    let node = state.registry.upsert(node_record);
    if let Some(tok) = req.token.as_deref().filter(|s| !s.is_empty())
        && let Err(e) = state.vault.set(node.id, tok)
    {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response();
    }
    (
        StatusCode::CREATED,
        Json(json!({
            "node": node,
            "has_credential": state.vault.has(node.id),
        })),
    )
        .into_response()
}

async fn update_node(
    State(state): State<Arc<ClientState>>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(req): Json<NodeWriteReq>,
) -> Response {
    if let Err(resp) = require_role(&state, &headers, Role::can_manage_nodes) {
        return resp;
    }
    let Some(mut existing) = state.registry.get(id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "node_not_found" })),
        )
            .into_response();
    };
    if !req.name.trim().is_empty() {
        existing.name = req.name.trim().to_owned();
    }
    if req.endpoint_url.starts_with("ws://") || req.endpoint_url.starts_with("wss://") {
        existing.endpoint_url = req.endpoint_url.trim().to_owned();
    }
    let node = state.registry.upsert(existing);
    if let Some(tok) = req.token.as_deref() {
        if tok.is_empty() {
            state.vault.remove(id);
        } else if let Err(e) = state.vault.set(id, tok) {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e })),
            )
                .into_response();
        }
    }
    Json(json!({
        "node": node,
        "has_credential": state.vault.has(node.id),
    }))
    .into_response()
}

async fn delete_node(
    State(state): State<Arc<ClientState>>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Response {
    if let Err(resp) = require_role(&state, &headers, Role::can_manage_nodes) {
        return resp;
    }
    let Some(removed) = state.registry.remove(id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "node_not_found" })),
        )
            .into_response();
    };
    state.vault.remove(id);
    Json(json!({ "deleted": removed })).into_response()
}

fn percent_encode_query_value(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push(
                char::from_digit((byte >> 4) as u32, 16)
                    .unwrap_or('0')
                    .to_ascii_uppercase(),
            );
            out.push(
                char::from_digit((byte & 0x0f) as u32, 16)
                    .unwrap_or('0')
                    .to_ascii_uppercase(),
            );
        }
    }
    out
}

/// Build the upstream WebSocket URL while stripping control-plane `client_token` (so remote
/// daemons can never capture a user's JWT), preserving any existing query string on the endpoint,
/// and percent-encoding the vaulted upstream daemon token.
pub fn build_upstream_ws_url(
    endpoint_url: &str,
    raw_query: Option<&str>,
    vault_token: Option<&str>,
) -> String {
    let mut params: Vec<String> = Vec::new();
    let mut has_explicit_token = false;
    if let Some(q) = raw_query {
        for pair in q.split('&').filter(|p| !p.is_empty()) {
            let key = pair.split('=').next().unwrap_or(pair);
            if key == "client_token" {
                continue;
            }
            if key == "token" && pair.split_once('=').is_some_and(|(_, v)| !v.is_empty()) {
                has_explicit_token = true;
            }
            params.push(pair.to_owned());
        }
    }
    if !has_explicit_token && let Some(secret) = vault_token.filter(|s| !s.is_empty()) {
        params.push(format!("token={}", percent_encode_query_value(secret)));
    }
    if params.is_empty() {
        return endpoint_url.to_owned();
    }
    let sep = if endpoint_url.contains('?') { '&' } else { '?' };
    format!("{endpoint_url}{sep}{}", params.join("&"))
}

/// Authenticated HTTP proxy serving sandboxed daemon frontend extension assets at
/// `/ext/{daemon_id}/{plugin_id}/{*path}` (enforcing TOFU pinning for `wss://` upstreams).
async fn proxy_extension_asset(
    Path((daemon_id, plugin_id, rel_path)): Path<(Uuid, String, String)>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    State(state): State<Arc<ClientState>>,
) -> Response {
    if let Err(resp) = require_user(&state, &headers, Some(&query)) {
        return resp;
    }
    if plugin_id.is_empty()
        || !plugin_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        || plugin_id.contains("..")
        || rel_path.contains("..")
        || rel_path.contains('\0')
    {
        return (StatusCode::BAD_REQUEST, "invalid extension path").into_response();
    }
    let Some(node) = state.registry.get(daemon_id) else {
        return (StatusCode::NOT_FOUND, "node_not_found").into_response();
    };
    let (use_tls, rest) = if let Some(s) = node.endpoint_url.strip_prefix("wss://") {
        (true, s)
    } else if let Some(s) = node.endpoint_url.strip_prefix("ws://") {
        (false, s)
    } else {
        return (StatusCode::BAD_GATEWAY, "unsupported upstream scheme").into_response();
    };
    let host_port = rest
        .split('/')
        .next()
        .unwrap_or(rest)
        .split('?')
        .next()
        .unwrap_or(rest);
    let host_only = if let Some(bracketed) = host_port.strip_prefix('[') {
        bracketed.split(']').next().unwrap_or(host_port)
    } else {
        host_port.split(':').next().unwrap_or(host_port)
    };
    let req_path = format!(
        "/extensions/{plugin_id}/{}",
        rel_path.trim_start_matches('/')
    );
    let raw_req =
        format!("GET {req_path} HTTP/1.1\r\nHost: {host_port}\r\nConnection: close\r\n\r\n");

    let raw_resp = match fetch_upstream_http(
        Arc::clone(&state.registry),
        daemon_id,
        host_port,
        host_only,
        use_tls,
        raw_req.as_bytes(),
    )
    .await
    {
        Ok(bytes) => bytes,
        Err(err) => {
            warn!(daemon_id = %daemon_id, error = %err, "failed to proxy extension asset");
            return (StatusCode::BAD_GATEWAY, err).into_response();
        }
    };

    let Some(split_pos) = raw_resp.windows(4).position(|w| w == b"\r\n\r\n") else {
        return (StatusCode::BAD_GATEWAY, "invalid upstream HTTP response").into_response();
    };
    let head_str = String::from_utf8_lossy(&raw_resp[..split_pos]);
    let body = raw_resp[split_pos + 4..].to_vec();
    let status_code = head_str
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .and_then(|c| StatusCode::from_u16(c).ok())
        .unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = head_str
        .lines()
        .skip(1)
        .find_map(|line| {
            let (k, v) = line.split_once(':')?;
            k.trim()
                .eq_ignore_ascii_case("content-type")
                .then(|| v.trim().to_owned())
        })
        .unwrap_or_else(|| content_type_for(&rel_path).to_owned());

    (
        status_code,
        [
            (header::CONTENT_TYPE, content_type),
            (
                header::CONTENT_SECURITY_POLICY,
                "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data:".to_owned(),
            ),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
            (header::CACHE_CONTROL, "no-store".to_owned()),
        ],
        body,
    )
        .into_response()
}

fn is_allowed_daemon_helper_path(rest: &str) -> bool {
    let parts: Vec<&str> = rest.trim_matches('/').split('/').collect();
    match parts.as_slice() {
        ["slp", id] => Uuid::parse_str(id).is_ok(),
        ["components", id] => Uuid::parse_str(id).is_ok(),
        ["components", id, "toggle"] => Uuid::parse_str(id).is_ok(),
        ["files", id] => Uuid::parse_str(id).is_ok(),
        ["instances", id, "rename"] => Uuid::parse_str(id).is_ok(),
        ["fs", id, "extract"] => Uuid::parse_str(id).is_ok(),
        ["fs", id, "compress"] => Uuid::parse_str(id).is_ok(),
        _ => false,
    }
}

async fn alist_list_proxy(
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    State(state): State<Arc<ClientState>>,
) -> Response {
    if let Err(resp) = require_user(&state, &headers, Some(&query)) {
        return resp;
    }
    let Some(host) = query.get("host").map(|s| s.trim().trim_end_matches('/')) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "host required" })),
        )
            .into_response();
    };
    let path = query.get("path").map(String::as_str).unwrap_or("/");
    crate::mirrors::proxy_alist(host, "/api/fs/list", path).await
}

async fn alist_get_proxy(
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    State(state): State<Arc<ClientState>>,
) -> Response {
    if let Err(resp) = require_user(&state, &headers, Some(&query)) {
        return resp;
    }
    let Some(host) = query.get("host").map(|s| s.trim().trim_end_matches('/')) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "host required" })),
        )
            .into_response();
    };
    let path = query.get("path").map(String::as_str).unwrap_or("/");
    crate::mirrors::proxy_alist(host, "/api/fs/get", path).await
}

/// Authenticated allowlisted HTTP proxy for daemon helper endpoints (`slp`, `components`, `files`, `instances/rename`, `fs/extract|compress`).
/// Keeps MFP v2 `catalog.rs` frozen at 106 RPC methods while enforcing auth & TOFU pinning.
async fn proxy_daemon_helper(
    method: axum::http::Method,
    Path((daemon_id, rest)): Path<(Uuid, String)>,
    RawQuery(raw_query): RawQuery,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    State(state): State<Arc<ClientState>>,
    body_bytes: axum::body::Bytes,
) -> Response {
    if let Err(resp) = require_user(&state, &headers, Some(&query)) {
        return resp;
    }
    let clean_rest = rest.trim_start_matches('/');
    if !is_allowed_daemon_helper_path(clean_rest) {
        return (StatusCode::FORBIDDEN, "helper endpoint not allowlisted").into_response();
    }
    let Some(node) = state.registry.get(daemon_id) else {
        return (StatusCode::NOT_FOUND, "node_not_found").into_response();
    };
    let (use_tls, rem) = if let Some(s) = node.endpoint_url.strip_prefix("wss://") {
        (true, s)
    } else if let Some(s) = node.endpoint_url.strip_prefix("ws://") {
        (false, s)
    } else {
        return (StatusCode::BAD_GATEWAY, "unsupported upstream scheme").into_response();
    };
    let host_port = rem
        .split('/')
        .next()
        .unwrap_or(rem)
        .split('?')
        .next()
        .unwrap_or(rem);
    let host_only = if let Some(bracketed) = host_port.strip_prefix('[') {
        bracketed.split(']').next().unwrap_or(host_port)
    } else {
        host_port.split(':').next().unwrap_or(host_port)
    };

    let req_path = match raw_query.as_deref() {
        Some(q) if !q.is_empty() && method == axum::http::Method::GET => {
            format!("/api/daemon/{clean_rest}?{q}")
        }
        _ => format!("/api/daemon/{clean_rest}"),
    };
    let mut raw_req = if method == axum::http::Method::POST {
        format!(
            "POST {req_path} HTTP/1.1\r\nHost: {host_port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body_bytes.len()
        )
        .into_bytes()
    } else {
        format!("GET {req_path} HTTP/1.1\r\nHost: {host_port}\r\nConnection: close\r\n\r\n")
            .into_bytes()
    };
    if method == axum::http::Method::POST {
        raw_req.extend_from_slice(&body_bytes);
    }

    let raw_resp = match fetch_upstream_http(
        Arc::clone(&state.registry),
        daemon_id,
        host_port,
        host_only,
        use_tls,
        &raw_req,
    )
    .await
    {
        Ok(bytes) => bytes,
        Err(err) => {
            warn!(daemon_id = %daemon_id, path = %req_path, error = %err, "failed to proxy daemon helper");
            return (StatusCode::BAD_GATEWAY, err).into_response();
        }
    };

    let Some(split_pos) = raw_resp.windows(4).position(|w| w == b"\r\n\r\n") else {
        return (StatusCode::BAD_GATEWAY, "invalid upstream HTTP response").into_response();
    };
    let head_str = String::from_utf8_lossy(&raw_resp[..split_pos]);
    let resp_body = raw_resp[split_pos + 4..].to_vec();
    let status_code = head_str
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .and_then(|c| StatusCode::from_u16(c).ok())
        .unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = head_str
        .lines()
        .skip(1)
        .find_map(|line| {
            let (k, v) = line.split_once(':')?;
            k.trim()
                .eq_ignore_ascii_case("content-type")
                .then(|| v.trim().to_owned())
        })
        .unwrap_or_else(|| "application/json".to_owned());

    (
        status_code,
        [
            (header::CONTENT_TYPE, content_type),
            (header::CACHE_CONTROL, "no-store".to_owned()),
        ],
        resp_body,
    )
        .into_response()
}

async fn fetch_upstream_http(
    registry: Arc<NodeRegistry>,
    daemon_id: Uuid,
    host_port: &str,
    host_only: &str,
    use_tls: bool,
    request_bytes: &[u8],
) -> Result<Vec<u8>, String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let tcp = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        tokio::net::TcpStream::connect(host_port),
    )
    .await
    .map_err(|_| "upstream connect timed out".to_owned())?
    .map_err(|e| format!("upstream connect error: {e}"))?;

    const MAX_EXT_ASSET_BYTES: u64 = 16 * 1024 * 1024;
    let mut out = Vec::new();
    if use_tls {
        let verifier = Arc::new(crate::tofu::TofuServerCertVerifier::new(
            registry, daemon_id,
        ));
        let cfg = rustls::ClientConfig::builder_with_provider(Arc::new(
            rustls::crypto::aws_lc_rs::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(verifier)
        .with_no_client_auth();
        let connector = tokio_rustls::TlsConnector::from(Arc::new(cfg));
        let server_name = rustls::pki_types::ServerName::try_from(host_only.to_owned())
            .map_err(|e| format!("invalid upstream server name: {e}"))?;
        let mut tls = connector
            .connect(server_name, tcp)
            .await
            .map_err(|e| format!("upstream TLS handshake failed: {e}"))?;
        tls.write_all(request_bytes)
            .await
            .map_err(|e| e.to_string())?;
        tls.take(MAX_EXT_ASSET_BYTES)
            .read_to_end(&mut out)
            .await
            .map_err(|e| e.to_string())?;
    } else {
        let mut stream = tcp;
        stream
            .write_all(request_bytes)
            .await
            .map_err(|e| e.to_string())?;
        stream
            .take(MAX_EXT_ASSET_BYTES)
            .read_to_end(&mut out)
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(out)
}

async fn mirror_root(
    Path(provider): Path<String>,
    headers: HeaderMap,
    State(state): State<Arc<ClientState>>,
) -> Response {
    if let Err(resp) = require_user(&state, &headers, None) {
        return resp;
    }
    crate::mirrors::proxy_mirror(&provider, &[]).await
}

async fn mirror_sub(
    Path((provider, rest)): Path<(String, String)>,
    headers: HeaderMap,
    State(state): State<Arc<ClientState>>,
) -> Response {
    if let Err(resp) = require_user(&state, &headers, None) {
        return resp;
    }
    let parts: Vec<&str> = rest
        .trim_matches('/')
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    crate::mirrors::proxy_mirror(&provider, &parts).await
}

async fn ws_proxy(
    Path(daemon_id): Path<Uuid>,
    RawQuery(raw_query): RawQuery,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
    State(state): State<Arc<ClientState>>,
) -> impl IntoResponse {
    if let Err(resp) = require_user(&state, &headers, Some(&query)) {
        return resp;
    }

    let Some(node) = state.registry.get(daemon_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({
                "error": "node_not_found",
                "daemon_id": daemon_id,
            })),
        )
            .into_response();
    };

    let vault_token = state.vault.get(daemon_id);
    let upstream_url = build_upstream_ws_url(
        &node.endpoint_url,
        raw_query.as_deref(),
        vault_token.as_deref(),
    );

    let registry = Arc::clone(&state.registry);
    ws.on_upgrade(move |client_socket| {
        relay_socket(client_socket, registry, daemon_id, upstream_url)
    })
    .into_response()
}

/// Transparently bidirectionally relay WebSocket text/binary/control frames without parsing payloads.
///
/// For `wss://` upstreams, enforces live `rustls` TOFU certificate fingerprint pinning via [`NodeRegistry`].
async fn relay_socket(
    mut client_socket: WebSocket,
    registry: Arc<NodeRegistry>,
    daemon_id: Uuid,
    upstream_url: String,
) {
    let connector = upstream_url
        .starts_with("wss://")
        .then(|| build_tofu_connector(registry, daemon_id));

    let upstream = match connect_async_tls_with_config(&upstream_url, None, false, connector).await
    {
        Ok((stream, _resp)) => stream,
        Err(err) => {
            warn!(daemon_id = %daemon_id, url = %upstream_url, error = %err, "failed to connect to upstream daemon");
            let _ = client_socket.send(AxumMsg::Close(None)).await;
            return;
        }
    };

    let (mut client_tx, mut client_rx) = client_socket.split();
    let (mut upstream_tx, mut upstream_rx) = upstream.split();

    let c2u = async {
        while let Some(msg) = client_rx.next().await {
            let Ok(msg) = msg else { break };
            let fwd = match msg {
                AxumMsg::Text(t) => TungMsg::Text(t.as_str().into()),
                AxumMsg::Binary(b) => TungMsg::Binary(b.to_vec().into()),
                AxumMsg::Ping(p) => TungMsg::Ping(p.to_vec().into()),
                AxumMsg::Pong(p) => TungMsg::Pong(p.to_vec().into()),
                AxumMsg::Close(_) => {
                    let _ = upstream_tx.send(TungMsg::Close(None)).await;
                    break;
                }
            };
            if upstream_tx.send(fwd).await.is_err() {
                break;
            }
        }
    };

    let u2c = async {
        while let Some(msg) = upstream_rx.next().await {
            let Ok(msg) = msg else { break };
            let fwd = match msg {
                TungMsg::Text(t) => AxumMsg::Text(t.as_str().into()),
                TungMsg::Binary(b) => AxumMsg::Binary(b.to_vec().into()),
                TungMsg::Ping(p) => AxumMsg::Ping(p.to_vec().into()),
                TungMsg::Pong(p) => AxumMsg::Pong(p.to_vec().into()),
                TungMsg::Close(_) => {
                    let _ = client_tx.send(AxumMsg::Close(None)).await;
                    break;
                }
                TungMsg::Frame(_) => continue,
            };
            if client_tx.send(fwd).await.is_err() {
                break;
            }
        }
    };

    tokio::select! {
        () = c2u => debug!(daemon_id = %daemon_id, "client->upstream relay ended"),
        () = u2c => debug!(daemon_id = %daemon_id, "upstream->client relay ended"),
    }
}

#[cfg(test)]
mod tests {
    use super::build_upstream_ws_url;

    #[test]
    fn build_upstream_ws_url_strips_client_jwt_encodes_secret_and_keeps_query() {
        assert_eq!(
            build_upstream_ws_url(
                "wss://daemon.example/api/v2",
                Some("client_token=secret.jwt.here&foo=bar"),
                Some("tok+en/1=2&3"),
            ),
            "wss://daemon.example/api/v2?foo=bar&token=tok%2Ben%2F1%3D2%263"
        );
        assert_eq!(
            build_upstream_ws_url(
                "ws://127.0.0.1:11452/api/v2?region=cn",
                Some("client_token=abc&token=explicit"),
                Some("vault-unused"),
            ),
            "ws://127.0.0.1:11452/api/v2?region=cn&token=explicit"
        );
        assert_eq!(
            build_upstream_ws_url(
                "ws://127.0.0.1:11452/api/v2",
                Some("client_token=only"),
                None
            ),
            "ws://127.0.0.1:11452/api/v2"
        );
    }
}
