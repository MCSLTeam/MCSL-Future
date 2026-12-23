//! Axum HTTP metadata endpoints and `/api/v2` WebSocket transport for `mcsl-daemon`.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use mcsl_core::scoped_fs::ScopedFs;
use mcsl_protocol::PROTOCOL_VERSION;
use mcsl_protocol::frame::{BinaryFrameKind, DEFAULT_MAX_CHUNK_SIZE, decode_frame};
use serde::Deserialize;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tracing::{debug, warn};
use uuid::Uuid;

use crate::dispatcher::{ConnectionContext, DaemonState, dispatch_text_with_context, now_ms};
use crate::scheduler::{Lane, LaneCapacities, OutboundFrame, channel};

/// Build the Axum [`Router`] exposing `/`, `/info`, `/extensions/{plugin_id}/{*path}`, and `/api/v2`.
pub fn build_router(state: Arc<DaemonState>) -> Router {
    Router::new()
        .route("/", get(root_info))
        .route("/info", get(root_info))
        .route(
            "/extensions/{plugin_id}/{*path}",
            get(serve_extension_asset),
        )
        .route("/api/daemon/slp/{instance_id}", get(instance_slp_ping))
        .route(
            "/api/daemon/components/{instance_id}",
            get(list_instance_components),
        )
        .route(
            "/api/daemon/components/{instance_id}/toggle",
            post(toggle_instance_component),
        )
        .route("/api/v2", get(ws_upgrade))
        .with_state(state)
}

fn instance_cwd_for(state: &DaemonState, instance_id: Uuid) -> Option<PathBuf> {
    let settings = state.instance_meta.get_settings(instance_id);
    if let Some(cwd) = settings
        .get("cwd")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(PathBuf::from(cwd));
    }
    state
        .data_root
        .as_ref()
        .map(|root| root.join("instances").join(instance_id.to_string()))
}

fn parse_server_port(cwd: &std::path::Path) -> u16 {
    let Ok(content) = std::fs::read_to_string(cwd.join("server.properties")) else {
        return 25565;
    };
    for line in content.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("server-port=")
            && let Ok(port) = rest.trim().parse::<u16>()
            && port > 0
        {
            return port;
        }
    }
    25565
}

fn encode_varint(value: i32, out: &mut Vec<u8>) {
    let mut v = value as u32;
    loop {
        let mut temp = (v & 0x7f) as u8;
        v >>= 7;
        if v != 0 {
            temp |= 0x80;
        }
        out.push(temp);
        if v == 0 {
            break;
        }
    }
}

async fn read_varint(stream: &mut TcpStream) -> std::io::Result<i32> {
    let mut num_read = 0u32;
    let mut result = 0i32;
    loop {
        let mut buf = [0u8; 1];
        stream.read_exact(&mut buf).await?;
        let read = buf[0];
        let val = (read & 0x7f) as i32;
        result |= val << (7 * num_read);
        num_read += 1;
        if num_read > 5 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "varint too big",
            ));
        }
        if (read & 0x80) == 0 {
            break;
        }
    }
    Ok(result)
}

fn flatten_motd(desc: Option<&Value>) -> String {
    let mut out = String::new();
    if let Some(val) = desc {
        match val {
            Value::String(s) => out.push_str(s),
            Value::Object(map) => {
                if let Some(t) = map.get("text").and_then(Value::as_str) {
                    out.push_str(t);
                }
                if let Some(extra) = map.get("extra").and_then(Value::as_array) {
                    for item in extra {
                        out.push_str(&flatten_motd(Some(item)));
                    }
                }
            }
            Value::Array(arr) => {
                for item in arr {
                    out.push_str(&flatten_motd(Some(item)));
                }
            }
            _ => {}
        }
    }
    // Strip legacy Minecraft § formatting codes.
    let mut clean = String::with_capacity(out.len());
    let mut chars = out.chars();
    while let Some(ch) = chars.next() {
        if ch == '§' {
            let _ = chars.next();
            continue;
        }
        clean.push(ch);
    }
    clean.trim().to_owned()
}

async fn mc_slp_ping(host: &str, port: u16) -> Result<Value, String> {
    let addr = format!("{host}:{port}");
    let start = Instant::now();
    let mut stream = tokio::time::timeout(Duration::from_secs(2), TcpStream::connect(&addr))
        .await
        .map_err(|_| "connection timeout".to_owned())?
        .map_err(|e| e.to_string())?;

    // Handshake packet (ID 0x00, protocol 760, host, port, next state = 1 status).
    let mut handshake = Vec::new();
    encode_varint(0x00, &mut handshake);
    encode_varint(760, &mut handshake);
    encode_varint(host.len() as i32, &mut handshake);
    handshake.extend_from_slice(host.as_bytes());
    handshake.extend_from_slice(&port.to_be_bytes());
    encode_varint(1, &mut handshake);

    let mut packet = Vec::new();
    encode_varint(handshake.len() as i32, &mut packet);
    packet.extend_from_slice(&handshake);
    // Status request packet (length 1, ID 0x00).
    packet.extend_from_slice(&[0x01, 0x00]);

    tokio::time::timeout(Duration::from_secs(2), stream.write_all(&packet))
        .await
        .map_err(|_| "write timeout".to_owned())?
        .map_err(|e| e.to_string())?;

    let status_json = tokio::time::timeout(Duration::from_secs(2), async {
        let _pkt_len = read_varint(&mut stream).await?;
        let pkt_id = read_varint(&mut stream).await?;
        if pkt_id != 0x00 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("unexpected packet id {pkt_id}"),
            ));
        }
        let str_len = read_varint(&mut stream).await?;
        if !(0..=1_048_576).contains(&str_len) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "invalid status string length",
            ));
        }
        let mut buf = vec![0u8; str_len as usize];
        stream.read_exact(&mut buf).await?;
        Ok::<Vec<u8>, std::io::Error>(buf)
    })
    .await
    .map_err(|_| "read timeout".to_owned())?
    .map_err(|e| e.to_string())?;

    let latency_ms = start.elapsed().as_millis() as u64;
    let parsed: Value = serde_json::from_slice(&status_json).map_err(|e| e.to_string())?;
    let players_online = parsed
        .pointer("/players/online")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let players_max = parsed
        .pointer("/players/max")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let players_sample: Vec<String> = parsed
        .pointer("/players/sample")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|p| p.get("name").and_then(Value::as_str).map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let version_name = parsed
        .pointer("/version/name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    let protocol = parsed.pointer("/version/protocol").and_then(Value::as_i64);
    let motd = flatten_motd(parsed.get("description"));

    Ok(json!({
        "online": true,
        "host": host,
        "port": port,
        "latency_ms": latency_ms,
        "motd": motd,
        "version_name": version_name,
        "protocol": protocol,
        "players_online": players_online,
        "players_max": players_max,
        "players_sample": players_sample,
    }))
}

async fn instance_slp_ping(
    Path(instance_id): Path<Uuid>,
    State(state): State<Arc<DaemonState>>,
) -> Response {
    let Some(cwd) = instance_cwd_for(&state, instance_id) else {
        return Json(
            json!({ "online": false, "port": 25565, "error": "instance dir unavailable" }),
        )
        .into_response();
    };
    let port = parse_server_port(&cwd);
    match mc_slp_ping("127.0.0.1", port).await {
        Ok(data) => Json(data).into_response(),
        Err(err) => Json(json!({
            "online": false,
            "host": "127.0.0.1",
            "port": port,
            "error": err,
        }))
        .into_response(),
    }
}

fn scan_component_dir(dir: &std::path::Path) -> Vec<Value> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let filename = entry.file_name().to_string_lossy().into_owned();
        let lower = filename.to_ascii_lowercase();
        let (enabled, display_name) = if lower.ends_with(".jar.disabled") {
            (false, filename[..filename.len() - 13].to_owned())
        } else if lower.ends_with(".jar") {
            (true, filename[..filename.len() - 4].to_owned())
        } else {
            continue;
        };
        out.push(json!({
            "name": display_name,
            "filename": filename,
            "enabled": enabled,
            "size_bytes": meta.len(),
        }));
    }
    out.sort_by(|a, b| {
        a.get("filename")
            .and_then(Value::as_str)
            .cmp(&b.get("filename").and_then(Value::as_str))
    });
    out
}

async fn list_instance_components(
    Path(instance_id): Path<Uuid>,
    State(state): State<Arc<DaemonState>>,
) -> Response {
    let Some(cwd) = instance_cwd_for(&state, instance_id) else {
        return Json(json!({ "mods": [], "plugins": [] })).into_response();
    };
    Json(json!({
        "mods": scan_component_dir(&cwd.join("mods")),
        "plugins": scan_component_dir(&cwd.join("plugins")),
    }))
    .into_response()
}

#[derive(Deserialize)]
struct ToggleComponentReq {
    kind: String,
    filename: String,
}

async fn toggle_instance_component(
    Path(instance_id): Path<Uuid>,
    State(state): State<Arc<DaemonState>>,
    Json(body): Json<ToggleComponentReq>,
) -> Response {
    if !matches!(body.kind.as_str(), "mods" | "plugins") {
        return (StatusCode::BAD_REQUEST, "invalid component kind").into_response();
    }
    if body.filename.is_empty()
        || body.filename.contains('/')
        || body.filename.contains('\\')
        || body.filename.contains("..")
        || body.filename.contains('\0')
    {
        return (StatusCode::BAD_REQUEST, "invalid filename").into_response();
    }
    let Some(cwd) = instance_cwd_for(&state, instance_id) else {
        return (StatusCode::NOT_FOUND, "instance dir unavailable").into_response();
    };
    let dir = cwd.join(&body.kind);
    let Ok(scoped) = ScopedFs::new(&dir) else {
        return (StatusCode::NOT_FOUND, "component directory not found").into_response();
    };
    let Ok(src) = scoped.resolve(&body.filename) else {
        return (StatusCode::FORBIDDEN, "forbidden path").into_response();
    };
    if !src.is_file() {
        return (StatusCode::NOT_FOUND, "component file not found").into_response();
    }
    let lower = body.filename.to_ascii_lowercase();
    let (next_filename, enabled) = if lower.ends_with(".jar.disabled") {
        (body.filename[..body.filename.len() - 9].to_owned(), true)
    } else if lower.ends_with(".jar") {
        (format!("{}.disabled", body.filename), false)
    } else {
        return (StatusCode::BAD_REQUEST, "unsupported component extension").into_response();
    };
    let Ok(dst) = scoped.resolve(&next_filename) else {
        return (StatusCode::FORBIDDEN, "forbidden target path").into_response();
    };
    if let Err(err) = std::fs::rename(&src, &dst) {
        return (StatusCode::INTERNAL_SERVER_ERROR, err.to_string()).into_response();
    }
    Json(json!({ "filename": next_filename, "enabled": enabled })).into_response()
}

fn extension_content_type(path: &str) -> &'static str {
    if path.ends_with(".html") || path.ends_with(".htm") {
        "text/html; charset=utf-8"
    } else if path.ends_with(".js") || path.ends_with(".mjs") {
        "text/javascript; charset=utf-8"
    } else if path.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if path.ends_with(".json") {
        "application/json"
    } else if path.ends_with(".svg") {
        "image/svg+xml"
    } else if path.ends_with(".png") {
        "image/png"
    } else if path.ends_with(".woff2") {
        "font/woff2"
    } else {
        "application/octet-stream"
    }
}

async fn serve_extension_asset(
    Path((plugin_id, rel_path)): Path<(String, String)>,
    State(state): State<Arc<DaemonState>>,
) -> Response {
    if plugin_id.is_empty()
        || !plugin_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        || plugin_id.contains("..")
    {
        return (StatusCode::BAD_REQUEST, "invalid plugin_id").into_response();
    }
    let Some(root) = &state.data_root else {
        return (StatusCode::NOT_FOUND, "extensions directory unavailable").into_response();
    };
    let ext_root = root.join("extensions").join(&plugin_id);
    let Ok(scoped) = ScopedFs::new(&ext_root) else {
        return (StatusCode::NOT_FOUND, "extension not found").into_response();
    };
    let clean_rel = rel_path.trim_start_matches('/');
    let target = if clean_rel.is_empty() {
        "index.html"
    } else {
        clean_rel
    };
    match scoped.resolve(target) {
        Ok(abs) if abs.is_file() => match std::fs::read(&abs) {
            Ok(bytes) => (
                [
                    (header::CONTENT_TYPE, extension_content_type(target)),
                    (
                        header::CONTENT_SECURITY_POLICY,
                        "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data:",
                    ),
                    (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                    (header::CACHE_CONTROL, "no-store"),
                ],
                bytes,
            )
                .into_response(),
            Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, "failed to read asset").into_response(),
        },
        Ok(_) => (StatusCode::NOT_FOUND, "asset not found").into_response(),
        Err(_) => (StatusCode::FORBIDDEN, "forbidden path").into_response(),
    }
}

async fn root_info(State(state): State<Arc<DaemonState>>) -> impl IntoResponse {
    Json(json!({
        "service": "mcsl-daemon",
        "node_id": state.node_id,
        "daemon_version": env!("CARGO_PKG_VERSION"),
        "protocol_version": PROTOCOL_VERSION,
        "start_timestamp": state.start_timestamp_ms,
        "server_time": now_ms(),
        "ws_endpoint": "/api/v2",
    }))
}

fn extract_token(query: &HashMap<String, String>, headers: &HeaderMap) -> Option<String> {
    if let Some(tok) = query.get("token").filter(|s| !s.is_empty()) {
        return Some(tok.clone());
    }
    headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

async fn ws_upgrade(
    ws: WebSocketUpgrade,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
) -> impl IntoResponse {
    let ctx = if state.require_auth {
        let Some(token) = extract_token(&query, &headers) else {
            return (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "missing_token" })),
            )
                .into_response();
        };
        let Some(record) = state.auth.verify(&token, now_ms()) else {
            return (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "invalid_or_expired_token" })),
            )
                .into_response();
        };
        ConnectionContext::from_permissions("token", record.permissions)
    } else {
        ConnectionContext::full_access()
    };

    ws.on_upgrade(move |socket| handle_socket(socket, state, ctx))
        .into_response()
}

async fn handle_socket(mut socket: WebSocket, state: Arc<DaemonState>, ctx: ConnectionContext) {
    let (tx, mut rx) = channel(LaneCapacities::default());
    let mut event_rx = state.events.subscribe();
    let mut socket_subs: HashSet<String> = HashSet::new();

    loop {
        tokio::select! {
            maybe_ev = event_rx.recv() => {
                match maybe_ev {
                    Ok(ev) => {
                        if socket_subs.contains(&ev.method)
                            && (ctx.allows(&ev.method) || ctx.allows("mcsl.event.subscribe"))
                            && let Ok(text) = serde_json::to_string(&ev)
                            && tx.try_send(Lane::P1, OutboundFrame::Text(text)).is_err()
                        {
                            warn!("dropping event push on /api/v2 due to P1 backpressure");
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                        debug!(skipped, "event broadcast receiver lagged; client should replay");
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            maybe_out = rx.recv() => {
                match maybe_out {
                    Some(OutboundFrame::Text(text)) => {
                        if socket.send(Message::Text(text.into())).await.is_err() {
                            break;
                        }
                    }
                    Some(OutboundFrame::Binary(bytes)) => {
                        if socket.send(Message::Binary(bytes.into())).await.is_err() {
                            break;
                        }
                    }
                    None => break,
                }
            }
            maybe_in = socket.recv() => {
                match maybe_in {
                    Some(Ok(Message::Text(text))) => {
                        let outcome = dispatch_text_with_context(&state, &text, &ctx);
                        if let Ok(req_val) = serde_json::from_str::<serde_json::Value>(&text)
                            && let Some(method) = req_val.get("method").and_then(|v| v.as_str())
                            && let Some(ev_name) = req_val
                                .get("params")
                                .and_then(|p| p.get("event"))
                                .and_then(|e| e.as_str())
                            && serde_json::from_str::<serde_json::Value>(&outcome.response)
                                .ok()
                                .is_some_and(|resp| resp.get("result").is_some())
                        {
                            if method == "mcsl.event.subscribe" {
                                socket_subs.insert(ev_name.to_owned());
                            } else if method == "mcsl.event.unsubscribe" {
                                socket_subs.remove(ev_name);
                            }
                        }
                        if tx.try_send(Lane::P0, OutboundFrame::Text(outcome.response)).is_err() {
                            warn!("closing slow /api/v2 WebSocket client due to P0 backpressure");
                            break;
                        }
                        if let Some(bin) = outcome.trailing_binary
                            && tx.try_send(Lane::P2, OutboundFrame::Binary(bin)).is_err()
                        {
                            warn!("closing slow /api/v2 WebSocket client due to P2 backpressure on download chunk");
                            break;
                        }
                    }
                    Some(Ok(Message::Binary(bytes))) => {
                        match decode_frame(&bytes, DEFAULT_MAX_CHUNK_SIZE) {
                            Ok(frame) => {
                                debug!(
                                    kind = ?frame.header.kind,
                                    session_id = %frame.header.session_id,
                                    offset = frame.header.offset,
                                    len = frame.payload.len(),
                                    "received valid MFP v2 binary frame"
                                );
                                if frame.header.kind == BinaryFrameKind::UploadChunk {
                                    if !ctx.allows("mcsl.file.upload.chunk")
                                        && !ctx.allows("mcsl.file.upload.start")
                                    {
                                        warn!(
                                            session_id = %frame.header.session_id,
                                            "rejected unauthorized upload chunk binary frame"
                                        );
                                        continue;
                                    }
                                    let ack = state.uploads.write_chunk(
                                        frame.header.session_id,
                                        frame.header.offset,
                                        frame.payload,
                                    );
                                    if let Ok(ack_json) = serde_json::to_string(&ack)
                                        && tx.try_send(Lane::P0, OutboundFrame::Text(ack_json)).is_err()
                                    {
                                        warn!("closing slow /api/v2 WebSocket client due to P0 backpressure on upload ack");
                                        break;
                                    }
                                }
                            }
                            Err(err) => {
                                warn!(error = %err, "rejected invalid MFP v2 binary frame");
                            }
                        }
                    }
                    Some(Ok(Message::Ping(payload))) => {
                        if socket.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(Message::Pong(_))) => {}
                    Some(Err(err)) => {
                        debug!(error = %err, "WebSocket receive error");
                        break;
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flattens_motd_and_strips_color_codes() {
        let rich = json!({
            "text": "§aHello ",
            "extra": [{ "text": "§bMCSL§r!" }]
        });
        assert_eq!(flatten_motd(Some(&rich)), "Hello MCSL!");
        assert_eq!(flatten_motd(Some(&json!("§6Plain"))), "Plain");
    }

    #[test]
    fn encodes_varint_standard_values() {
        let mut buf = Vec::new();
        encode_varint(760, &mut buf);
        assert_eq!(buf, vec![0xf8, 0x05]);
    }
}
