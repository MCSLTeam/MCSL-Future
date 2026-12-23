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
        .route("/proxy/{daemon_id}/api/v2", get(ws_proxy))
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
