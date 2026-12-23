use std::path::Path;
use std::process::Command;
use std::sync::Arc;

use futures_util::{SinkExt, StreamExt};
use mcsl_client::auth::ClientAuth;
use mcsl_client::registry::{DaemonNode, NodeRegistry};
use mcsl_client::server::{ClientState, build_router as build_client_router};
use mcsl_client::tls::{TlsListener, load_tls_acceptor};
use mcsl_client::tofu::TofuServerCertVerifier;
use mcsl_client::vault::CredentialVault;
use mcsl_daemon::dispatcher::DaemonState;
use mcsl_daemon::server::build_router as build_daemon_router;
use rustls::ClientConfig;
use rustls::pki_types::ServerName;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_rustls::TlsConnector;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

fn generate_self_signed_cert(dir: &Path, prefix: &str) -> (std::path::PathBuf, std::path::PathBuf) {
    let cert = dir.join(format!("{prefix}.crt"));
    let key = dir.join(format!("{prefix}.key"));
    let status = Command::new("openssl")
        .args([
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-subj",
            "/CN=127.0.0.1",
            "-addext",
            "subjectAltName=IP:127.0.0.1",
            "-keyout",
            key.to_str().unwrap(),
            "-out",
            cert.to_str().unwrap(),
        ])
        .status()
        .expect("openssl must be installed to run tls_e2e");
    assert!(status.success(), "openssl cert generation failed");
    (cert, key)
}

#[tokio::test]
async fn tls_listener_handshake_and_wss_tofu_pinning_e2e() {
    let dir = std::env::temp_dir().join(format!("mcsl_tls_e2e_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let (cert_a, key_a) = generate_self_signed_cert(&dir, "cert_a");
    let (cert_b, key_b) = generate_self_signed_cert(&dir, "cert_b");

    // 1. Start TLS-enabled daemon A with cert_a.
    let daemon_state = Arc::new(
        DaemonState::new()
            .with_data_root(&dir)
            .unwrap()
            .with_root_token("tls-secret"),
    );
    let daemon_id = daemon_state.node_id;
    let d_acceptor_a = load_tls_acceptor(&cert_a, &key_a).unwrap();
    let d_tcp_a = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let d_addr_a = d_tcp_a.local_addr().unwrap();
    let daemon_router_a = build_daemon_router(Arc::clone(&daemon_state));
    let _d_task_a = tokio::spawn(async move {
        let _ = axum::serve(TlsListener::new(d_tcp_a, d_acceptor_a), daemon_router_a).await;
    });

    // 2. Register daemon A (wss://) in mcsl-client with vaulted token & TLS listener.
    let reg = Arc::new(NodeRegistry::new());
    reg.upsert(DaemonNode::new(
        daemon_id,
        "TLS Daemon",
        format!("wss://{d_addr_a}/api/v2"),
    ));
    let auth = Arc::new(ClientAuth::in_memory(false));
    let vault = Arc::new(CredentialVault::in_memory());
    vault.set(daemon_id, "tls-secret").unwrap();
    let client_state = Arc::new(ClientState::with_components(Arc::clone(&reg), auth, vault));

    let c_acceptor = load_tls_acceptor(&cert_a, &key_a).unwrap();
    let c_tcp_tls = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let c_addr_tls = c_tcp_tls.local_addr().unwrap();
    let client_router_tls = build_client_router(Arc::clone(&client_state));
    let _c_tls_task = tokio::spawn(async move {
        let _ = axum::serve(TlsListener::new(c_tcp_tls, c_acceptor), client_router_tls).await;
    });

    // 3. Perform a real HTTPS GET /info handshake through TlsListener.
    let probe_reg = Arc::new(NodeRegistry::new());
    let probe_id = Uuid::new_v4();
    probe_reg.upsert(DaemonNode::new(
        probe_id,
        "Probe",
        format!("https://{c_addr_tls}"),
    ));
    let verifier = Arc::new(TofuServerCertVerifier::new(
        Arc::clone(&probe_reg),
        probe_id,
    ));
    let tls_cfg = ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .dangerous()
    .with_custom_certificate_verifier(verifier)
    .with_no_client_auth();
    let connector = TlsConnector::from(Arc::new(tls_cfg));
    let tcp = TcpStream::connect(c_addr_tls).await.unwrap();
    let server_name = ServerName::try_from("127.0.0.1").unwrap();
    let mut tls_stream = connector.connect(server_name, tcp).await.unwrap();
    tls_stream
        .write_all(
            format!("GET /info HTTP/1.1\r\nHost: {c_addr_tls}\r\nConnection: close\r\n\r\n")
                .as_bytes(),
        )
        .await
        .unwrap();
    let mut resp = String::new();
    tls_stream.read_to_string(&mut resp).await.unwrap();
    assert!(
        resp.starts_with("HTTP/1.1 200 OK"),
        "unexpected resp: {resp}"
    );
    assert!(resp.contains("\"service\":\"mcsl-client\""));
    assert!(
        probe_reg
            .get(probe_id)
            .unwrap()
            .tofu_fingerprint
            .as_deref()
            .is_some_and(|fp| fp.starts_with("sha256:"))
    );

    // 4. Plain local client listener proxies wss:// to TLS daemon A (pins cert_a).
    let c_tcp_ws = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let c_addr_ws = c_tcp_ws.local_addr().unwrap();
    let _c_ws_task = tokio::spawn(async move {
        let _ = axum::serve(c_tcp_ws, build_client_router(client_state)).await;
    });

    let proxy_url = format!("ws://{c_addr_ws}/proxy/{daemon_id}/api/v2");
    let (mut ws, _) = connect_async(&proxy_url).await.unwrap();
    ws.send(Message::Text(
        json!({ "jsonrpc": "2.0", "id": 1, "method": "rpc.discover", "params": {} })
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    let reply = ws.next().await.unwrap().unwrap().into_text().unwrap();
    let val: Value = serde_json::from_str(&reply).unwrap();
    assert_eq!(val["id"], 1);
    assert!(val["result"]["methods"].is_array());
    let pinned_fp = reg.get(daemon_id).unwrap().tofu_fingerprint.unwrap();
    assert!(pinned_fp.starts_with("sha256:"));
    let _ = ws.close(None).await;

    // 4b. POST /api/client/nodes with the same id & endpoint must preserve pinned TOFU fingerprint.
    let mut overwrite_stream = TcpStream::connect(c_addr_ws).await.unwrap();
    let overwrite_body = json!({
        "id": daemon_id,
        "name": "TLS Daemon Renamed",
        "endpoint_url": format!("wss://{d_addr_a}/api/v2"),
    })
    .to_string();
    overwrite_stream
        .write_all(
            format!(
                "POST /api/client/nodes HTTP/1.1\r\nHost: {c_addr_ws}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{overwrite_body}",
                overwrite_body.len()
            )
            .as_bytes(),
        )
        .await
        .unwrap();
    let mut overwrite_resp = String::new();
    overwrite_stream
        .read_to_string(&mut overwrite_resp)
        .await
        .unwrap();
    assert!(
        overwrite_resp.starts_with("HTTP/1.1 201"),
        "unexpected overwrite resp: {overwrite_resp}"
    );
    assert_eq!(
        reg.get(daemon_id).unwrap().tofu_fingerprint.as_deref(),
        Some(pinned_fp.as_str()),
        "upsert_node must preserve TOFU fingerprint for unchanged endpoint"
    );

    // 5. Rotate upstream daemon to cert_b on a new listener and verify TOFU rejects mismatch.
    let d_acceptor_b = load_tls_acceptor(&cert_b, &key_b).unwrap();
    let d_tcp_b = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let d_addr_b = d_tcp_b.local_addr().unwrap();
    let _d_task_b = tokio::spawn(async move {
        let _ = axum::serve(
            TlsListener::new(d_tcp_b, d_acceptor_b),
            build_daemon_router(daemon_state),
        )
        .await;
    });
    let mut updated = reg.get(daemon_id).unwrap();
    updated.endpoint_url = format!("wss://{d_addr_b}/api/v2");
    reg.upsert(updated);

    let (mut ws2, _) = connect_async(&proxy_url).await.unwrap();
    let msg = ws2.next().await;
    assert!(
        matches!(msg, Some(Ok(Message::Close(_))) | None),
        "expected relay close on TOFU mismatch, got: {msg:?}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}
