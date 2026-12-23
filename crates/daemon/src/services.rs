//! In-process core domain services for `mcsl-daemon`:
//! Runtime management, Webhooks & Hooks, Audit log, Monitoring, and Instance metadata.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Mutex;

use mcsl_core::domain::{RuntimeKind, RuntimeRecord};
use mcsl_plugin_sdk::{DeclarativeProvider, FrontendExtension, ProviderKind, RegistryEntry};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

/// Static control-plane hook points discoverable via `mcsl.hook.list`.
pub const HOOK_POINTS: [&str; 6] = [
    "instance.created",
    "instance.removed",
    "instance.started",
    "instance.stopped",
    "backup.completed",
    "lock.changed",
];

/// Manages registered runtimes, defaults per kind, and instance→runtime bindings.
#[derive(Default)]
pub struct RuntimeManager {
    inner: Mutex<RuntimeState>,
}

#[derive(Default)]
struct RuntimeState {
    runtimes: HashMap<Uuid, RuntimeRecord>,
    defaults: HashMap<RuntimeKind, Uuid>,
    bindings: HashMap<Uuid, Uuid>,
}

impl RuntimeManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn list(&self, kind: Option<RuntimeKind>) -> Vec<RuntimeRecord> {
        let guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut out: Vec<_> = guard
            .runtimes
            .values()
            .filter(|r| kind.is_none_or(|k| r.kind == k))
            .cloned()
            .collect();
        out.sort_by_key(|r| r.id);
        out
    }

    pub fn get(&self, id: Uuid) -> Option<RuntimeRecord> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .runtimes
            .get(&id)
            .cloned()
    }

    pub fn register(
        &self,
        kind: RuntimeKind,
        version: String,
        executable_path: String,
    ) -> RuntimeRecord {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let id = Uuid::new_v4();
        let is_default = !guard.defaults.contains_key(&kind);
        let record = RuntimeRecord {
            id,
            kind,
            version,
            executable_path,
            is_default,
        };
        if is_default {
            guard.defaults.insert(kind, id);
        }
        guard.runtimes.insert(id, record.clone());
        record
    }

    pub fn remove(&self, id: Uuid) -> Option<RuntimeRecord> {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let removed = guard.runtimes.remove(&id)?;
        if guard.defaults.get(&removed.kind) == Some(&id) {
            guard.defaults.remove(&removed.kind);
        }
        guard.bindings.retain(|_, rid| *rid != id);
        Some(removed)
    }

    pub fn get_default(&self, kind: RuntimeKind) -> Option<RuntimeRecord> {
        let guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let id = guard.defaults.get(&kind)?;
        guard.runtimes.get(id).cloned()
    }

    pub fn set_default(
        &self,
        kind: RuntimeKind,
        runtime_id: Uuid,
    ) -> Result<RuntimeRecord, &'static str> {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let target_kind = guard
            .runtimes
            .get(&runtime_id)
            .map(|r| r.kind)
            .ok_or("runtime not found")?;
        if target_kind != kind {
            return Err("runtime kind mismatch");
        }
        for rec in guard.runtimes.values_mut().filter(|r| r.kind == kind) {
            rec.is_default = rec.id == runtime_id;
        }
        guard.defaults.insert(kind, runtime_id);
        Ok(guard.runtimes[&runtime_id].clone())
    }

    pub fn get_binding(&self, instance_id: Uuid) -> Option<Uuid> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .bindings
            .get(&instance_id)
            .copied()
    }

    pub fn set_binding(
        &self,
        instance_id: Uuid,
        runtime_id: Option<Uuid>,
    ) -> Result<(), &'static str> {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        match runtime_id {
            Some(rid) => {
                if !guard.runtimes.contains_key(&rid) {
                    return Err("runtime not found");
                }
                guard.bindings.insert(instance_id, rid);
            }
            None => {
                guard.bindings.remove(&instance_id);
            }
        }
        Ok(())
    }

    /// Serialize runtimes, defaults, and instance bindings for SQLite KV persistence.
    pub fn export_json(&self) -> String {
        let guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let runtimes: Vec<_> = guard.runtimes.values().cloned().collect();
        let defaults: HashMap<String, Uuid> = guard
            .defaults
            .iter()
            .filter_map(|(k, v)| {
                serde_json::to_value(k)
                    .ok()?
                    .as_str()
                    .map(|s| (s.to_owned(), *v))
            })
            .collect();
        serde_json::to_string(&json!({
            "runtimes": runtimes,
            "defaults": defaults,
            "bindings": guard.bindings,
        }))
        .unwrap_or_else(|_| "{}".into())
    }

    /// Restore previously persisted runtimes, defaults, and instance bindings from JSON.
    pub fn load_json(&self, raw: &str) {
        let Ok(doc) = serde_json::from_str::<Value>(raw) else {
            return;
        };
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(arr) = doc.get("runtimes").and_then(Value::as_array) {
            for item in arr {
                if let Ok(rec) = serde_json::from_value::<RuntimeRecord>(item.clone()) {
                    guard.runtimes.insert(rec.id, rec);
                }
            }
        }
        if let Some(obj) = doc.get("defaults").and_then(Value::as_object) {
            for (k, v) in obj {
                if let (Ok(kind), Some(id)) = (
                    serde_json::from_value::<RuntimeKind>(Value::String(k.clone())),
                    v.as_str().and_then(|s| Uuid::parse_str(s).ok()),
                ) && guard.runtimes.contains_key(&id)
                {
                    guard.defaults.insert(kind, id);
                }
            }
        }
        if let Some(obj) = doc.get("bindings").and_then(Value::as_object) {
            for (k, v) in obj {
                if let (Ok(iid), Some(rid)) = (
                    Uuid::parse_str(k),
                    v.as_str().and_then(|s| Uuid::parse_str(s).ok()),
                ) && guard.runtimes.contains_key(&rid)
                {
                    guard.bindings.insert(iid, rid);
                }
            }
        }
    }

    /// Best-effort detection of runtimes on `PATH` and common JDK install directories,
    /// probing real version strings via `<bin> -version` / `--version`.
    pub fn detect(&self) -> Vec<RuntimeRecord> {
        let candidates = [
            (RuntimeKind::Java, "java"),
            (RuntimeKind::Node, "node"),
            (RuntimeKind::Python, "python3"),
            (RuntimeKind::Dotnet, "dotnet"),
        ];
        let mut seen_paths = HashSet::new();
        let mut found = Vec::new();

        let mut push_if_new = |kind: RuntimeKind, path: std::path::PathBuf| {
            let key = std::fs::canonicalize(&path)
                .unwrap_or_else(|_| path.clone())
                .to_string_lossy()
                .into_owned();
            if !seen_paths.insert(key) {
                return;
            }
            let version = probe_runtime_version(kind, &path).unwrap_or_else(|| "detected".into());
            found.push(RuntimeRecord {
                id: Uuid::new_v4(),
                kind,
                version,
                executable_path: path.to_string_lossy().into_owned(),
                is_default: false,
            });
        };

        if let Some(path_var) = std::env::var_os("PATH") {
            for (kind, bin) in candidates {
                for dir in std::env::split_paths(&path_var) {
                    let full = dir.join(bin);
                    if full.is_file() {
                        push_if_new(kind, full);
                        break;
                    }
                }
            }
        }

        // Scan common JDK installation directories on Linux/macOS.
        for parent in ["/opt", "/usr/lib/jvm"] {
            let Ok(entries) = std::fs::read_dir(parent) else {
                continue;
            };
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_dir() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if parent == "/opt" && !name.starts_with("jdk") && !name.contains("java") {
                    continue;
                }
                let java_bin = p.join("bin").join("java");
                if java_bin.is_file() {
                    push_if_new(RuntimeKind::Java, java_bin);
                }
            }
        }

        found
    }
}

fn probe_runtime_version(kind: RuntimeKind, path: &std::path::Path) -> Option<String> {
    let flag = match kind {
        RuntimeKind::Java => "-version",
        RuntimeKind::Node | RuntimeKind::Python | RuntimeKind::Dotnet => "--version",
    };
    let output = std::process::Command::new(path).arg(flag).output().ok()?;
    let text = if !output.stderr.is_empty() {
        String::from_utf8_lossy(&output.stderr).into_owned()
    } else {
        String::from_utf8_lossy(&output.stdout).into_owned()
    };
    let first = text.lines().map(str::trim).find(|l| !l.is_empty())?;
    // Extract quoted Java version (e.g. `openjdk version "17.0.14" ...`) when present.
    if kind == RuntimeKind::Java
        && let Some(start) = first.find('"')
        && let Some(end) = first[start + 1..].find('"')
    {
        return Some(first[start + 1..start + 1 + end].to_owned());
    }
    Some(first.trim_start_matches('v').to_owned())
}

/// Connection-scoped event subscription tracker.
#[derive(Debug, Default)]
pub struct SubscriptionLedger {
    events: HashSet<String>,
}

impl SubscriptionLedger {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn subscribe(&mut self, event: impl Into<String>) -> bool {
        self.events.insert(event.into())
    }

    pub fn unsubscribe(&mut self, event: &str) -> bool {
        self.events.remove(event)
    }

    pub fn list(&self) -> Vec<String> {
        let mut out: Vec<_> = self.events.iter().cloned().collect();
        out.sort();
        out
    }
}

/// Registered outbound webhook definition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WebhookRecord {
    pub id: Uuid,
    pub url: String,
    pub events: Vec<String>,
    pub enabled: bool,
}

#[derive(Default)]
pub struct WebhookManager {
    items: Mutex<HashMap<Uuid, WebhookRecord>>,
}

impl WebhookManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn list(&self) -> Vec<WebhookRecord> {
        let guard = self
            .items
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut out: Vec<_> = guard.values().cloned().collect();
        out.sort_by_key(|w| w.id);
        out
    }

    pub fn upsert(&self, record: WebhookRecord) -> WebhookRecord {
        self.items
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(record.id, record.clone());
        record
    }

    pub fn delete(&self, id: Uuid) -> Option<WebhookRecord> {
        self.items
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&id)
    }

    pub fn export_json(&self) -> String {
        serde_json::to_string(&self.list()).unwrap_or_else(|_| "[]".into())
    }

    pub fn load_json(&self, raw: &str) {
        if let Ok(items) = serde_json::from_str::<Vec<WebhookRecord>>(raw) {
            let mut guard = self
                .items
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            guard.clear();
            for item in items {
                guard.insert(item.id, item);
            }
        }
    }

    /// Asynchronously POST `payload` to enabled webhooks subscribed to `event_name` with timeout and retries.
    pub fn dispatch_event(&self, event_name: &str, payload: Value) {
        let targets: Vec<String> = self
            .items
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .values()
            .filter(|w| {
                w.enabled && (w.events.is_empty() || w.events.iter().any(|e| e == event_name))
            })
            .map(|w| w.url.clone())
            .collect();
        if targets.is_empty() {
            return;
        }
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let event = event_name.to_owned();
        handle.spawn(async move {
            let Ok(client) = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(5))
                .build()
            else {
                return;
            };
            let body = json!({ "event": event, "payload": payload });
            for url in targets {
                for attempt in 0..3 {
                    match client.post(&url).json(&body).send().await {
                        Ok(resp) if resp.status().is_success() => break,
                        Ok(_) | Err(_) if attempt < 2 => {
                            tokio::time::sleep(std::time::Duration::from_millis(
                                250 * (attempt + 1) as u64,
                            ))
                            .await;
                        }
                        _ => {
                            tracing::warn!(webhook_url = %url, event = %body["event"], "webhook delivery failed");
                        }
                    }
                }
            }
        });
    }
}

/// Structured audit entry recorded for mutating control-plane actions.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AuditEntry {
    pub id: Uuid,
    pub timestamp_ms: i64,
    pub principal: String,
    pub action: String,
    pub target: Option<String>,
    pub details: Value,
}

pub struct AuditLog {
    capacity: usize,
    entries: Mutex<VecDeque<AuditEntry>>,
}

impl Default for AuditLog {
    fn default() -> Self {
        Self::new(500)
    }
}

impl AuditLog {
    pub fn new(capacity: usize) -> Self {
        Self {
            capacity: capacity.max(1),
            entries: Mutex::new(VecDeque::new()),
        }
    }

    pub fn record(
        &self,
        timestamp_ms: i64,
        principal: impl Into<String>,
        action: impl Into<String>,
        target: Option<String>,
        details: Value,
    ) {
        let mut guard = self
            .entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if guard.len() == self.capacity {
            guard.pop_front();
        }
        guard.push_back(AuditEntry {
            id: Uuid::new_v4(),
            timestamp_ms,
            principal: principal.into(),
            action: action.into(),
            target,
            details,
        });
    }

    pub fn query(&self, action_filter: Option<&str>, limit: usize) -> Vec<AuditEntry> {
        let guard = self
            .entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard
            .iter()
            .rev()
            .filter(|e| action_filter.is_none_or(|f| e.action == f))
            .take(limit.max(1))
            .cloned()
            .collect()
    }
}

/// Stores per-instance settings and event rules JSON documents.
#[derive(Default)]
pub struct InstanceMetaStore {
    settings: Mutex<HashMap<Uuid, Value>>,
    event_rules: Mutex<HashMap<Uuid, Value>>,
}

impl InstanceMetaStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get_settings(&self, instance_id: Uuid) -> Value {
        self.settings
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(&instance_id)
            .cloned()
            .unwrap_or_else(|| json!({}))
    }

    pub fn set_settings(&self, instance_id: Uuid, value: Value) -> Value {
        self.settings
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(instance_id, value.clone());
        value
    }

    pub fn get_event_rules(&self, instance_id: Uuid) -> Value {
        self.event_rules
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(&instance_id)
            .cloned()
            .unwrap_or_else(|| json!([]))
    }

    pub fn set_event_rules(&self, instance_id: Uuid, value: Value) -> Value {
        self.event_rules
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(instance_id, value.clone());
        value
    }

    /// Serialize all per-instance settings and event rules for SQLite KV persistence.
    pub fn export_json(&self) -> String {
        let settings = self
            .settings
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        let event_rules = self
            .event_rules
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        serde_json::to_string(&json!({
            "settings": settings,
            "event_rules": event_rules,
        }))
        .unwrap_or_else(|_| "{}".into())
    }

    /// Restore previously persisted settings and event rules from JSON.
    pub fn load_json(&self, raw: &str) {
        let Ok(doc) = serde_json::from_str::<Value>(raw) else {
            return;
        };
        if let Some(map) = doc.get("settings").and_then(Value::as_object) {
            let mut guard = self
                .settings
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            for (k, v) in map {
                if let Ok(id) = Uuid::parse_str(k) {
                    guard.insert(id, v.clone());
                }
            }
        }
        if let Some(map) = doc.get("event_rules").and_then(Value::as_object) {
            let mut guard = self
                .event_rules
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            for (k, v) in map {
                if let Ok(id) = Uuid::parse_str(k) {
                    guard.insert(id, v.clone());
                }
            }
        }
    }
}

/// Manages declarative providers, frontend extensions, and plugin registry entries.
#[derive(Default)]
pub struct ExtensionRegistry {
    inner: Mutex<ExtensionState>,
}

#[derive(Default)]
struct ExtensionState {
    providers: HashMap<String, DeclarativeProvider>,
    extensions: HashMap<String, FrontendExtension>,
    entries: HashMap<String, RegistryEntry>,
}

impl ExtensionRegistry {
    pub fn new() -> Self {
        let mut providers = HashMap::new();
        for (id, display_name, description) in [
            (
                "fastmirror",
                "FastMirror",
                "FastMirror Minecraft core mirror",
            ),
            ("mcslsync", "MCSLSync", "MCSLSync official core index"),
            ("mslapi", "MSLAPI", "MSL API download source"),
            ("polarsmirror", "PolarsMirror", "PolarsMirror core mirror"),
            ("rainyun", "RainYun", "RainYun mirror download source"),
        ] {
            providers.insert(
                id.to_string(),
                DeclarativeProvider {
                    id: id.to_string(),
                    plugin_id: "mcsl.builtin.downloads".to_string(),
                    kind: ProviderKind::DownloadSource,
                    display_name: display_name.to_string(),
                    description: description.to_string(),
                    fields: Vec::new(),
                    metadata: json!({ "builtin": true }),
                },
            );
        }
        Self {
            inner: Mutex::new(ExtensionState {
                providers,
                extensions: HashMap::new(),
                entries: HashMap::new(),
            }),
        }
    }

    pub fn list_providers(&self, kind: Option<ProviderKind>) -> Vec<DeclarativeProvider> {
        let guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut out: Vec<_> = guard
            .providers
            .values()
            .filter(|p| kind.is_none_or(|k| p.kind == k))
            .cloned()
            .collect();
        out.sort_by(|a, b| a.id.cmp(&b.id));
        out
    }

    pub fn get_provider(&self, id: &str) -> Option<DeclarativeProvider> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .providers
            .get(id)
            .cloned()
    }

    pub fn get_frontend_extension(&self, plugin_id: &str) -> Option<FrontendExtension> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .extensions
            .get(plugin_id)
            .cloned()
    }

    pub fn register_frontend_extension(&self, ext: FrontendExtension) -> FrontendExtension {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .extensions
            .insert(ext.plugin_id.clone(), ext.clone());
        ext
    }

    pub fn list_registry(&self) -> Vec<RegistryEntry> {
        let guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut out: Vec<_> = guard.entries.values().cloned().collect();
        out.sort_by(|a, b| a.manifest.id.cmp(&b.manifest.id));
        out
    }

    pub fn upsert_registry_entry(&self, entry: RegistryEntry) -> RegistryEntry {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .entries
            .insert(entry.manifest.id.clone(), entry.clone());
        entry
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_register_default_and_binding() {
        let mgr = RuntimeManager::new();
        let j17 = mgr.register(RuntimeKind::Java, "17".into(), "/usr/bin/java17".into());
        let j21 = mgr.register(RuntimeKind::Java, "21".into(), "/usr/bin/java21".into());
        assert_eq!(mgr.get_default(RuntimeKind::Java).unwrap().id, j17.id);

        mgr.set_default(RuntimeKind::Java, j21.id).unwrap();
        assert_eq!(mgr.get_default(RuntimeKind::Java).unwrap().id, j21.id);

        let inst = Uuid::new_v4();
        mgr.set_binding(inst, Some(j17.id)).unwrap();
        assert_eq!(mgr.get_binding(inst), Some(j17.id));
        assert!(mgr.remove(j17.id).is_some());
        assert_eq!(mgr.get_binding(inst), None);
    }

    #[test]
    fn audit_log_and_webhooks_roundtrip() {
        let audit = AuditLog::new(2);
        audit.record(1, "admin", "instance.create", None, json!({}));
        audit.record(2, "admin", "file.write", None, json!({}));
        audit.record(3, "admin", "instance.create", None, json!({}));
        assert_eq!(audit.query(None, 10).len(), 2);
        assert_eq!(audit.query(Some("instance.create"), 10).len(), 1);

        let hooks = WebhookManager::new();
        let w = hooks.upsert(WebhookRecord {
            id: Uuid::new_v4(),
            url: "https://example.invalid/hook".into(),
            events: vec!["instance.started".into()],
            enabled: true,
        });
        assert_eq!(hooks.list().len(), 1);
        assert!(hooks.delete(w.id).is_some());
    }

    #[test]
    fn instance_meta_persists_roundtrip() {
        let meta = InstanceMetaStore::new();
        let iid = Uuid::new_v4();
        meta.set_settings(iid, json!({ "type": "mc_fabric", "mc_version": "1.18.2" }));
        meta.set_event_rules(iid, json!([{ "name": "Notify" }]));
        let raw = meta.export_json();

        let restored = InstanceMetaStore::new();
        restored.load_json(&raw);
        assert_eq!(restored.get_settings(iid)["type"], "mc_fabric");
        assert_eq!(restored.get_settings(iid)["mc_version"], "1.18.2");
        assert_eq!(restored.get_event_rules(iid)[0]["name"], "Notify");
    }

    #[test]
    fn runtime_manager_persists_roundtrip() {
        let mgr = RuntimeManager::new();
        let j17 = mgr.register(
            RuntimeKind::Java,
            "17.0.14".into(),
            "/opt/jdk-17/bin/java".into(),
        );
        let j21 = mgr.register(
            RuntimeKind::Java,
            "21.0.5".into(),
            "/opt/jdk-21/bin/java".into(),
        );
        mgr.set_default(RuntimeKind::Java, j21.id).unwrap();
        let iid = Uuid::new_v4();
        mgr.set_binding(iid, Some(j17.id)).unwrap();
        let raw = mgr.export_json();

        let restored = RuntimeManager::new();
        restored.load_json(&raw);
        assert_eq!(restored.list(Some(RuntimeKind::Java)).len(), 2);
        assert_eq!(restored.get_default(RuntimeKind::Java).unwrap().id, j21.id);
        assert_eq!(restored.get_binding(iid), Some(j17.id));
    }
}
