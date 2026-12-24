//! Allowlisted server-side HTTP proxy for WPF-compatible resource download mirrors
//! (`FastMirror`, `MCSLSync`, `MSLAPI`, `PolarsMirror`, `RainYun`) so the WebUI avoids browser CORS blocks.

use std::error::Error as StdError;
use std::sync::OnceLock;
use std::time::Duration;

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

const MIRROR_TIMEOUT: Duration = Duration::from_secs(15);

fn shared_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(MIRROR_TIMEOUT)
                .user_agent(concat!("MCSL-Future/", env!("CARGO_PKG_VERSION")))
                .build()
                .map_err(|err| format_error_chain(&err))
        })
        .as_ref()
        .map_err(Clone::clone)
}

fn format_error_chain(err: &dyn StdError) -> String {
    let mut out = err.to_string();
    let mut src = err.source();
    while let Some(cause) = src {
        out.push_str(": ");
        out.push_str(&cause.to_string());
        src = cause.source();
    }
    out
}

fn valid_segment(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '+'))
        && !s.contains("..")
}

async fn fetch_json(url: String) -> Response {
    let client = match shared_client() {
        Ok(c) => c,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("http client init failed: {err}") })),
            )
                .into_response();
        }
    };
    let resp = match client.get(&url).send().await {
        Ok(r) => r,
        Err(err) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": format!("mirror request failed: {}", format_error_chain(&err)) })),
            )
                .into_response();
        }
    };
    if !resp.status().is_success() {
        return (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("mirror returned HTTP {}", resp.status().as_u16()) })),
        )
            .into_response();
    }
    match resp.json::<Value>().await {
        Ok(body) => (StatusCode::OK, Json(body)).into_response(),
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("invalid mirror JSON: {}", format_error_chain(&err)) })),
        )
            .into_response(),
    }
}

fn bad_segment() -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({ "error": "invalid mirror path segment" })),
    )
        .into_response()
}

pub async fn proxy_mirror(provider: &str, rest: &[&str]) -> Response {
    match (provider, rest) {
        ("fastmirror", []) => fetch_json("https://download.fastmirror.net/api/v3".into()).await,
        ("fastmirror", [core, mc_ver]) => {
            if !valid_segment(core) || !valid_segment(mc_ver) {
                return bad_segment();
            }
            fetch_json(format!(
                "https://download.fastmirror.net/api/v3/{core}/{mc_ver}?offset=0&limit=50"
            ))
            .await
        }
        ("mcslsync", []) => fetch_json("https://sync.mcsl.com.cn/api/core".into()).await,
        ("mcslsync", [core]) => {
            if !valid_segment(core) {
                return bad_segment();
            }
            fetch_json(format!("https://sync.mcsl.com.cn/api/core/{core}")).await
        }
        ("mcslsync", [core, mc_ver]) => {
            if !valid_segment(core) || !valid_segment(mc_ver) {
                return bad_segment();
            }
            fetch_json(format!("https://sync.mcsl.com.cn/api/core/{core}/{mc_ver}")).await
        }
        ("mcslsync", [core, mc_ver, build]) => {
            if !valid_segment(core) || !valid_segment(mc_ver) || !valid_segment(build) {
                return bad_segment();
            }
            fetch_json(format!(
                "https://sync.mcsl.com.cn/api/core/{core}/{mc_ver}/{build}"
            ))
            .await
        }
        ("mslapi", []) => {
            fetch_json("https://api.mslmc.cn/v3/query/available_server_types".into()).await
        }
        ("mslapi", ["desc", core]) => {
            if !valid_segment(core) {
                return bad_segment();
            }
            fetch_json(format!(
                "https://api.mslmc.cn/v3/query/servers_description/{core}"
            ))
            .await
        }
        ("mslapi", [core]) => {
            if !valid_segment(core) {
                return bad_segment();
            }
            fetch_json(format!(
                "https://api.mslmc.cn/v3/query/available_versions/{core}"
            ))
            .await
        }
        ("mslapi", [core, mc_ver]) => {
            if !valid_segment(core) || !valid_segment(mc_ver) {
                return bad_segment();
            }
            fetch_json(format!(
                "https://api.mslmc.cn/v3/download/server/{core}/{mc_ver}"
            ))
            .await
        }
        ("polars", []) => {
            fetch_json("https://mirror.polars.cc/api/query/minecraft/core".into()).await
        }
        ("polars", [core_id]) => {
            if !core_id.chars().all(|c| c.is_ascii_digit()) || core_id.is_empty() {
                return bad_segment();
            }
            fetch_json(format!(
                "https://mirror.polars.cc/api/query/minecraft/core/{core_id}"
            ))
            .await
        }
        ("rainyun", []) => {
            fetch_json("https://mirrors.rainyun.com/api/fs/list?path=/minecraft".into()).await
        }
        ("rainyun", [core]) => {
            if !valid_segment(core) {
                return bad_segment();
            }
            fetch_json(format!(
                "https://mirrors.rainyun.com/api/fs/list?path=/minecraft/{core}"
            ))
            .await
        }
        ("rainyun", ["get", core, file]) => {
            if !valid_segment(core) || !valid_segment(file) {
                return bad_segment();
            }
            fetch_json(format!(
                "https://mirrors.rainyun.com/api/fs/get?path=/minecraft/{core}/{file}"
            ))
            .await
        }
        _ => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "unknown mirror route" })),
        )
            .into_response(),
    }
}

/// Proxy a user-configured AList server's `/api/fs/list` or `/api/fs/get` endpoint.
pub async fn proxy_alist(host: &str, api_path: &str, fs_path: &str) -> Response {
    if !host.starts_with("https://") && !host.starts_with("http://") {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "AList host must start with http:// or https://" })),
        )
            .into_response();
    }
    let clean_path = if fs_path.starts_with('/') {
        fs_path.to_owned()
    } else {
        format!("/{fs_path}")
    };
    let url = format!("{host}{api_path}?path={clean_path}");
    fetch_json(url).await
}
