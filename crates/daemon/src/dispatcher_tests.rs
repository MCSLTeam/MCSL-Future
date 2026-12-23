use super::*;

#[test]
fn dispatches_discover_ping_and_unknown_method() {
    let state = DaemonState::new();

    let discover: Value = serde_json::from_str(&dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":"1","method":"rpc.discover","params":{}}"#,
    ))
    .unwrap();
    assert_eq!(discover["result"]["methods"].as_array().unwrap().len(), 106);

    let ping: Value = serde_json::from_str(&dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":2,"method":"mcsl.daemon.ping","params":{}}"#,
    ))
    .unwrap();
    assert!(ping["result"]["time"].as_i64().unwrap() > 0);

    let unknown: Value = serde_json::from_str(&dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":"3","method":"mcsl.nonexistent","params":{}}"#,
    ))
    .unwrap();
    assert_eq!(unknown["error"]["code"], error_code::METHOD_NOT_FOUND);
}

#[test]
fn handles_instance_create_catalog_and_remove() {
    let state = DaemonState::new();

    let created: Value = serde_json::from_str(&dispatch_text(
            &state,
            r#"{"jsonrpc":"2.0","id":"c1","method":"mcsl.instance.create","params":{"name":"paper-1"}}"#,
        ))
        .unwrap();
    let instance_id = created["result"]["instance"]["id"].as_str().unwrap();

    let catalog: Value = serde_json::from_str(&dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":"c2","method":"mcsl.instance.catalog.get","params":{}}"#,
    ))
    .unwrap();
    assert_eq!(catalog["result"]["instances"].as_array().unwrap().len(), 1);

    let removed: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"c3","method":"mcsl.instance.remove","params":{{"instance_id":"{instance_id}"}}}}"#
            ),
        ))
        .unwrap();
    assert_eq!(removed["result"]["instance_id"], instance_id);
}

#[test]
fn handles_scoped_fs_rpcs_and_event_replay() {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("mcsl_daemon_fs_{nanos}"));
    fs::create_dir_all(&root).unwrap();

    let state = DaemonState::new().with_data_root(&root).unwrap();

    let written: Value = serde_json::from_str(&dispatch_text(
            &state,
            r#"{"jsonrpc":"2.0","id":"f1","method":"mcsl.file.write","params":{"path":"server.properties","content":"motd=MCSL"}}"#,
        ))
        .unwrap();
    assert_eq!(written["result"]["bytes_written"], 9);

    let read: Value = serde_json::from_str(&dispatch_text(
            &state,
            r#"{"jsonrpc":"2.0","id":"f2","method":"mcsl.file.read","params":{"path":"server.properties"}}"#,
        ))
        .unwrap();
    assert_eq!(read["result"]["content"], "motd=MCSL");

    let traversal: Value = serde_json::from_str(&dispatch_text(
            &state,
            r#"{"jsonrpc":"2.0","id":"f3","method":"mcsl.file.read","params":{"path":"../etc/passwd"}}"#,
        ))
        .unwrap();
    assert_eq!(
        traversal["error"]["data"]["daemon_error_code"],
        daemon_error_code::PATH_OUT_OF_BOUNDARY
    );

    let _ = dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":"e1","method":"mcsl.instance.create","params":{"name":"lobby"}}"#,
    );
    let replay: Value = serde_json::from_str(&dispatch_text(
            &state,
            r#"{"jsonrpc":"2.0","id":"e2","method":"mcsl.event.replay","params":{"event":"mcsl.event.instance.catalog.changed","after_sequence":0}}"#,
        ))
        .unwrap();
    assert_eq!(replay["result"]["events"].as_array().unwrap().len(), 1);
    assert_eq!(replay["result"]["gap_detected"], false);

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn enforces_rbac_permissions_and_prevents_escalation() {
    let state = DaemonState::new();
    let restricted = ConnectionContext::from_permissions(
        "limited",
        vec![
            "mcsl.daemon.ping".to_owned(),
            "mcsl.auth.token.issue".to_owned(),
        ],
    );

    let allowed: Value = serde_json::from_str(
        &dispatch_text_with_context(
            &state,
            r#"{"jsonrpc":"2.0","id":"a1","method":"mcsl.daemon.ping","params":{}}"#,
            &restricted,
        )
        .response,
    )
    .unwrap();
    assert!(allowed["result"]["time"].as_i64().unwrap() > 0);

    let denied: Value = serde_json::from_str(
        &dispatch_text_with_context(
            &state,
            r#"{"jsonrpc":"2.0","id":"a2","method":"mcsl.file.delete","params":{"path":"a.txt"}}"#,
            &restricted,
        )
        .response,
    )
    .unwrap();
    assert_eq!(denied["error"]["code"], error_code::PERMISSION_DENIED);
    assert_eq!(
        denied["error"]["data"]["daemon_error_code"],
        daemon_error_code::PERMISSION_DENIED
    );

    let escalated: Value = serde_json::from_str(
            &dispatch_text_with_context(
                &state,
                r#"{"jsonrpc":"2.0","id":"a3","method":"mcsl.auth.token.issue","params":{"permissions":["*"]}}"#,
                &restricted,
            )
            .response,
        )
        .unwrap();
    assert_eq!(escalated["error"]["code"], error_code::PERMISSION_DENIED);
}

#[test]
fn registry_update_verifies_ed25519_signatures_when_trust_roots_configured() {
    let state = DaemonState::new();
    let (sk, pk_b64) = mcsl_plugin_sdk::generate_keypair();
    state
        .trust_roots
        .lock()
        .unwrap()
        .add_root(mcsl_plugin_sdk::TrustRoot {
            key_id: "root-1".into(),
            label: "Official Test Root".into(),
            public_key_b64: pk_b64,
        })
        .unwrap();

    let manifest = json!({
        "id": "mcsl.signed",
        "name": "Signed Demo",
        "version": "1.0.0",
        "protocol_version": "2.0.0"
    });
    let entry = json!({
        "manifest": manifest,
        "download_url": "https://example.invalid/signed.zip",
        "sha256": "abc",
        "verified": true,
        "categories": ["utility"]
    });

    // Missing signature must be rejected when trust roots are configured.
    let missing = dispatch_text(
        &state,
        &json!({
            "jsonrpc": "2.0", "id": "s1",
            "method": "mcsl.registry.update",
            "params": { "entry": entry }
        })
        .to_string(),
    );
    assert!(missing.contains("MISSING_SIGNATURE"), "{missing}");

    // Valid signature passes.
    let payload = serde_json::to_vec(
        &serde_json::from_value::<mcsl_plugin_sdk::PluginManifest>(manifest.clone()).unwrap(),
    )
    .unwrap();
    let sig = mcsl_plugin_sdk::sign_payload("root-1", &sk, &payload);
    let ok = dispatch_text(
        &state,
        &json!({
            "jsonrpc": "2.0", "id": "s2",
            "method": "mcsl.registry.update",
            "params": { "entry": entry, "signature": sig }
        })
        .to_string(),
    );
    assert!(ok.contains("\"result\""), "{ok}");

    // Tampered manifest with old signature is rejected.
    let mut tampered = entry;
    tampered["manifest"]["version"] = json!("1.0.1");
    let bad = dispatch_text(
        &state,
        &json!({
            "jsonrpc": "2.0", "id": "s3",
            "method": "mcsl.registry.update",
            "params": { "entry": tampered, "signature": sig }
        })
        .to_string(),
    );
    assert!(bad.contains("INVALID_SIGNATURE"), "{bad}");
}

#[test]
fn handles_providers_registry_and_frontend_extensions() {
    let state = DaemonState::new();
    let providers: Value = serde_json::from_str(&dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":"p1","method":"mcsl.provider.list","params":{}}"#,
    ))
    .unwrap();
    assert_eq!(
        providers["result"]["providers"].as_array().unwrap().len(),
        5
    );

    let one: Value = serde_json::from_str(&dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":"p2","method":"mcsl.provider.get","params":{"id":"fastmirror"}}"#,
    ))
    .unwrap();
    assert_eq!(one["result"]["provider"]["display_name"], "FastMirror");

    let upserted: Value = serde_json::from_str(
            &dispatch_text(
                &state,
                r#"{"jsonrpc":"2.0","id":"r1","method":"mcsl.registry.update","params":{"entry":{"manifest":{"id":"mcsl.demo","name":"Demo","version":"1.0.0","protocol_version":"2.0.0"},"download_url":"https://example.invalid/demo.zip","sha256":"abc","verified":true,"categories":["utility"]}}}"#,
            ),
        )
        .unwrap();
    assert_eq!(upserted["result"]["entry"]["manifest"]["id"], "mcsl.demo");

    let list: Value = serde_json::from_str(&dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":"r2","method":"mcsl.registry.list","params":{}}"#,
    ))
    .unwrap();
    assert_eq!(list["result"]["entries"].as_array().unwrap().len(), 1);

    state
        .extensions
        .register_frontend_extension(mcsl_plugin_sdk::FrontendExtension {
            plugin_id: "mcsl.demo".into(),
            title: "Demo Ext".into(),
            entry_url: "https://example.invalid/ext.js".into(),
            mount: mcsl_plugin_sdk::ExtensionMount::Page,
            version: "1.0.0".into(),
            integrity: None,
        });
    let ext: Value = serde_json::from_str(
            &dispatch_text(
                &state,
                r#"{"jsonrpc":"2.0","id":"e1","method":"mcsl.extension.frontend.get","params":{"plugin_id":"mcsl.demo"}}"#,
            ),
        )
        .unwrap();
    assert_eq!(ext["result"]["extension"]["title"], "Demo Ext");
}

#[test]
fn handles_all_workflow_domains() {
    let state = DaemonState::new();
    let inst_id = Uuid::new_v4();

    // Downloads
    let dl: Value = serde_json::from_str(&dispatch_text(
            &state,
            r#"{"jsonrpc":"2.0","id":"d1","method":"mcsl.download.create","params":{"url":"https://example.invalid/core.jar","destination":"server.jar"}}"#,
        ))
        .unwrap();
    let dl_id = dl["result"]["download"]["id"].as_str().unwrap();
    let dl_cancel: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"d2","method":"mcsl.download.cancel","params":{{"id":"{dl_id}"}}}}"#
            ),
        ))
        .unwrap();
    assert_eq!(dl_cancel["result"]["download"]["status"], "cancelled");
    let dl_retry: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"d3","method":"mcsl.download.retry","params":{{"id":"{dl_id}"}}}}"#
            ),
        ))
        .unwrap();
    assert_eq!(dl_retry["result"]["download"]["retries"], 1);

    // Provisioning
    let prov: Value = serde_json::from_str(&dispatch_text(
            &state,
            r#"{"jsonrpc":"2.0","id":"p1","method":"mcsl.provisioning.resolve","params":{"source":"fastmirror","version":"1.21.4"}}"#,
        ))
        .unwrap();
    let prov_id = prov["result"]["plan"]["id"].as_str().unwrap();
    let prov_exec: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"p2","method":"mcsl.provisioning.execute","params":{{"id":"{prov_id}"}}}}"#
            ),
        ))
        .unwrap();
    assert_eq!(prov_exec["result"]["plan"]["status"], "completed");

    // Backup + Restore confirm/execute safety gate
    let bk: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"b1","method":"mcsl.backup.create","params":{{"instance_id":"{inst_id}","label":"pre-upgrade"}}}}"#
            ),
        ))
        .unwrap();
    let bk_id = bk["result"]["backup"]["id"].as_str().unwrap();
    let rp: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"b2","method":"mcsl.backup.restore.plan","params":{{"backup_id":"{bk_id}"}}}}"#
            ),
        ))
        .unwrap();
    let rp_id = rp["result"]["plan"]["id"].as_str().unwrap();
    let token = rp["result"]["plan"]["confirm_token"].as_str().unwrap();
    let blocked: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"b3","method":"mcsl.backup.restore.execute","params":{{"plan_id":"{rp_id}"}}}}"#
            ),
        ))
        .unwrap();
    assert!(blocked.get("error").is_some());
    let confirmed: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"b4","method":"mcsl.backup.restore.confirm","params":{{"plan_id":"{rp_id}","confirm_token":"{token}"}}}}"#
            ),
        ))
        .unwrap();
    assert_eq!(confirmed["result"]["plan"]["confirmed"], true);
    let executed: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"b5","method":"mcsl.backup.restore.execute","params":{{"plan_id":"{rp_id}"}}}}"#
            ),
        ))
        .unwrap();
    assert_eq!(executed["result"]["plan"]["executed"], true);

    // Schedule
    let sc: Value = serde_json::from_str(&dispatch_text(
            &state,
            r#"{"jsonrpc":"2.0","id":"s1","method":"mcsl.schedule.create","params":{"name":"Nightly","cron":"0 3 * * *","action":"backup"}}"#,
        ))
        .unwrap();
    let sc_id = sc["result"]["schedule"]["id"].as_str().unwrap();
    let triggered: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"s2","method":"mcsl.schedule.trigger","params":{{"id":"{sc_id}"}}}}"#
            ),
        ))
        .unwrap();
    assert_eq!(triggered["result"]["triggered"], true);

    // Automation + Intent confirm/execute safety gate
    let valid: Value = serde_json::from_str(&dispatch_text(
            &state,
            r#"{"jsonrpc":"2.0","id":"a1","method":"mcsl.automation.validate","params":{"definition":{"actions":["notify"]}}}"#,
        ))
        .unwrap();
    assert_eq!(valid["result"]["valid"], true);
    let applied: Value = serde_json::from_str(&dispatch_text(
            &state,
            r#"{"jsonrpc":"2.0","id":"a2","method":"mcsl.automation.apply","params":{"name":"Auto","definition":{"actions":["notify"]}}}"#,
        ))
        .unwrap();
    let intent_id = applied["result"]["intent"]["id"].as_str().unwrap();
    let intent_token = applied["result"]["intent"]["confirm_token"]
        .as_str()
        .unwrap();
    let i_conf: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"a3","method":"mcsl.automation.intent.confirm","params":{{"intent_id":"{intent_id}","confirm_token":"{intent_token}"}}}}"#
            ),
        ))
        .unwrap();
    assert_eq!(i_conf["result"]["intent"]["confirmed"], true);
    let i_exec: Value = serde_json::from_str(&dispatch_text(
            &state,
            &format!(
                r#"{{"jsonrpc":"2.0","id":"a4","method":"mcsl.automation.intent.execute","params":{{"intent_id":"{intent_id}"}}}}"#
            ),
        ))
        .unwrap();
    assert_eq!(i_exec["result"]["intent"]["executed"], true);
}

#[tokio::test]
async fn shutdown_request_triggers_watch_and_monitoring_returns_real_metrics() {
    let state = DaemonState::new();
    let mut rx = state.shutdown_tx.subscribe();
    assert!(!*rx.borrow());

    let mon: Value = serde_json::from_str(&dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":"m1","method":"mcsl.monitoring.current.get","params":{}}"#,
    ))
    .unwrap();
    assert!(mon["result"]["memory_total_bytes"].as_u64().unwrap() > 0);
    assert!(mon["result"]["process_count"].as_u64().unwrap() > 0);

    let resp: Value = serde_json::from_str(&dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":"sd1","method":"mcsl.daemon.shutdown.request","params":{}}"#,
    ))
    .unwrap();
    assert_eq!(resp["result"]["accepted"], true);
    rx.changed().await.unwrap();
    assert!(*rx.borrow());
}

#[tokio::test]
async fn webhook_dispatch_posts_json_to_listener() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server_task = tokio::spawn(async move {
        let (mut sock, _) = listener.accept().await.unwrap();
        let mut buf = vec![0u8; 4096];
        let n = sock.read(&mut buf).await.unwrap();
        let req = String::from_utf8_lossy(&buf[..n]).into_owned();
        let _ = sock
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
            .await;
        req
    });

    let state = DaemonState::new();
    state.webhooks.upsert(WebhookRecord {
        id: Uuid::new_v4(),
        url: format!("http://{addr}/hook"),
        events: vec!["instance.created".into()],
        enabled: true,
    });
    let _ = dispatch_text(
        &state,
        r#"{"jsonrpc":"2.0","id":"c1","method":"mcsl.instance.create","params":{"name":"hooked"}}"#,
    );

    let req = tokio::time::timeout(Duration::from_secs(5), server_task)
        .await
        .expect("webhook received")
        .unwrap();
    assert!(req.starts_with("POST /hook"));
    assert!(req.contains("instance.created"));
    assert!(req.contains("hooked"));
}
