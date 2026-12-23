use std::sync::Arc;

use futures_util::{SinkExt, StreamExt};
use mcsl_client::auth::ClientAuth;
use mcsl_client::registry::NodeRegistry;
use mcsl_client::server::{ClientState, build_router as build_client_router};
use mcsl_client::vault::CredentialVault;
use mcsl_daemon::dispatcher::DaemonState;
use mcsl_daemon::server::build_router as build_daemon_router;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

async fn http_req(
    addr: std::net::SocketAddr,
    method: &str,
    path: &str,
    bearer: Option<&str>,
    body: Option<&Value>,
) -> (u16, String) {
    let mut stream = TcpStream::connect(addr).await.unwrap();
    let payload = body
        .map(|b| serde_json::to_string(b).unwrap())
        .unwrap_or_default();
    let mut req = format!("{method} {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n");
    if let Some(tok) = bearer {
        req.push_str(&format!("Authorization: Bearer {tok}\r\n"));
    }
    if body.is_some() {
        req.push_str(&format!(
            "Content-Type: application/json\r\nContent-Length: {}\r\n",
            payload.len()
        ));
    }
    req.push_str("\r\n");
    req.push_str(&payload);
    stream.write_all(req.as_bytes()).await.unwrap();
    let mut resp = String::new();
    stream.read_to_string(&mut resp).await.unwrap();
    let (head, body_part) = resp.split_once("\r\n\r\n").unwrap();
    let status: u16 = head
        .lines()
        .next()
        .unwrap()
        .split_whitespace()
        .nth(1)
        .unwrap()
        .parse()
        .unwrap();
    (status, body_part.to_owned())
}

#[tokio::test]
async fn client_iam_rbac_vault_and_authenticated_proxy_flow() {
    let dir = std::env::temp_dir().join(format!("mcsl_iam_e2e_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let daemon_state = Arc::new(
        DaemonState::new()
            .with_data_root(&dir)
            .unwrap()
            .with_root_token("daemon-secret-xyz"),
    );
    let daemon_id = daemon_state.node_id;
    let d_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let d_addr = d_listener.local_addr().unwrap();
    let _d_task = tokio::spawn(async move {
        let _ = axum::serve(d_listener, build_daemon_router(daemon_state)).await;
    });

    let reg = Arc::new(NodeRegistry::open(dir.join("nodes.json")).unwrap());
    let auth = Arc::new(ClientAuth::open(&dir, true).unwrap());
    let vault = Arc::new(CredentialVault::open(&dir).unwrap());
    let client_state = Arc::new(ClientState::with_components(reg, auth, vault));
    let c_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let c_addr = c_listener.local_addr().unwrap();
    let _c_task = tokio::spawn(async move {
        let _ = axum::serve(c_listener, build_client_router(client_state)).await;
    });

    // 1. Auth status is uninitialized; protected endpoints return 401.
    let (st, body) = http_req(c_addr, "GET", "/api/client/auth/status", None, None).await;
    assert_eq!(st, 200);
    let status_json: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(status_json["initialized"], false);
    assert_eq!(status_json["require_auth"], true);

    let (st, _) = http_req(c_addr, "GET", "/api/client/nodes", None, None).await;
    assert_eq!(st, 401);

    // 2. Setup admin account and verify duplicate setup is rejected (409).
    let (st, body) = http_req(
        c_addr,
        "POST",
        "/api/client/auth/setup",
        None,
        Some(&json!({ "username": "admin", "password": "AdminPassword!1" })),
    )
    .await;
    assert_eq!(st, 201);
    let setup_json: Value = serde_json::from_str(&body).unwrap();
    let admin_jwt = setup_json["token"].as_str().unwrap().to_owned();

    let (st, _) = http_req(
        c_addr,
        "POST",
        "/api/client/auth/setup",
        None,
        Some(&json!({ "username": "admin2", "password": "AdminPassword!2" })),
    )
    .await;
    assert_eq!(st, 409);

    // 3. Create viewer user and enforce RBAC (403 on user & node mutations).
    let (st, _) = http_req(
        c_addr,
        "POST",
        "/api/client/users",
        Some(&admin_jwt),
        Some(&json!({ "username": "viewer1", "password": "ViewerPassword!1", "role": "viewer" })),
    )
    .await;
    assert_eq!(st, 201);

    let (st, body) = http_req(
        c_addr,
        "POST",
        "/api/client/auth/login",
        None,
        Some(&json!({ "username": "viewer1", "password": "ViewerPassword!1" })),
    )
    .await;
    assert_eq!(st, 200);
    let viewer_jwt = serde_json::from_str::<Value>(&body).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_owned();

    let (st, _) = http_req(c_addr, "GET", "/api/client/users", Some(&viewer_jwt), None).await;
    assert_eq!(st, 403);
    let (st, _) = http_req(
        c_addr,
        "POST",
        "/api/client/nodes",
        Some(&viewer_jwt),
        Some(&json!({ "id": daemon_id, "name": "nope", "endpoint_url": format!("ws://{d_addr}/api/v2") })),
    )
    .await;
    assert_eq!(st, 403);

    // 4. Admin registers daemon with encrypted token; list_nodes never leaks plaintext token.
    let (st, body) = http_req(
        c_addr,
        "POST",
        "/api/client/nodes",
        Some(&admin_jwt),
        Some(&json!({
            "id": daemon_id,
            "name": "local",
            "endpoint_url": format!("ws://{d_addr}/api/v2"),
            "token": "daemon-secret-xyz"
        })),
    )
    .await;
    assert_eq!(st, 201);
    assert!(!body.contains("daemon-secret-xyz"));
    assert!(serde_json::from_str::<Value>(&body).unwrap()["has_credential"] == true);

    let (st, list_body) =
        http_req(c_addr, "GET", "/api/client/nodes", Some(&viewer_jwt), None).await;
    assert_eq!(st, 200);
    assert!(!list_body.contains("daemon-secret-xyz"));

    // 5. Proxy rejects unauthenticated WS, accepts authenticated WS, and auto-injects vaulted token!
    let unauth_ws = format!("ws://{c_addr}/proxy/{daemon_id}/api/v2");
    assert!(connect_async(&unauth_ws).await.is_err());

    let authed_ws = format!("ws://{c_addr}/proxy/{daemon_id}/api/v2?client_token={viewer_jwt}");
    let (mut ws, _) = connect_async(&authed_ws)
        .await
        .expect("vault-injected proxy WS should connect");
    ws.send(Message::Text(
        r#"{"jsonrpc":"2.0","id":"1","method":"rpc.discover","params":{}}"#.into(),
    ))
    .await
    .unwrap();
    let msg = ws.next().await.unwrap().unwrap();
    let Message::Text(text) = msg else {
        panic!("expected text response");
    };
    let val: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(val["id"], "1");
    assert!(val["result"]["methods"].as_array().unwrap().len() >= 100);

    let _ = std::fs::remove_dir_all(&dir);
}
