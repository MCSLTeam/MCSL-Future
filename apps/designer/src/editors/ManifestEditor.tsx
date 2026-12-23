import type { DesignerProject } from "../project.ts";
import { t } from "../i18n.ts";
import type { MpxManifestExtensionPoint } from "../lib/mpx-validator.ts";

const HOST_CAPABILITIES = [
  "ui.state",
  "ui.notification",
  "daemon.system.query",
  "daemon.instance.query",
  "daemon.event.subscribe",
  "storage.private",
] as const;

const HOST_EVENTS = [
  "daemon.instance.catalog.changed",
  "daemon.instance.log",
  "daemon.report",
  "daemon.notification",
] as const;

const EXTENSION_POINT_IDS = [
  "provider.java",
  "provider.serverCore",
  "provider.backup",
  "provider.processLauncher",
  "registry.template",
  "registry.serverCore",
  "registry.icon",
  "registry.formatter",
  "registry.command",
  "pipeline.instance.create",
  "hook.instance.lifecycle",
  "override.process.launcher",
  "ui.panel",
  "event.daemon",
  "command.daemon",
] as const;

const COMMAND_ID = /^[A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*$/;
const PACKAGE_ID = /^[a-z0-9][a-z0-9.-]{2,127}$/;
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

export function ManifestEditor({
  project,
  onChange,
}: {
  project: DesignerProject;
  onChange: (patch: Partial<DesignerProject>) => void;
}) {
  const issues: string[] = [];
  if (!PACKAGE_ID.test(project.packageId)) issues.push("package id must match ^[a-z0-9][a-z0-9.-]{2,127}$");
  if (!SEMVER.test(project.version)) issues.push("version must be semver (e.g. 1.0.0)");
  if (!project.publisher.trim()) issues.push("publisher is required");
  if (!project.displayName.trim()) issues.push("displayName is required");
  if (project.commands.some((c) => !COMMAND_ID.test(c.id))) issues.push("command ids must match ^[A-Za-z_][\\w]*(?:\\.[A-Za-z_][\\w]*)*$");

  function toggleCapability(capability: string, checked: boolean) {
    const host = checked
      ? [...project.permissions.host ?? [], capability]
      : (project.permissions.host ?? []).filter((c) => c !== capability);
    onChange({ permissions: { ...project.permissions, host } });
  }

  function toggleEvent(event: string, checked: boolean) {
    const events = checked
      ? [...project.permissions.events ?? [], event]
      : (project.permissions.events ?? []).filter((e) => e !== event);
    onChange({ permissions: { ...project.permissions, events } });
  }

  function toggleExtensionPoint(id: string, kind: string, checked: boolean) {
    const extensionPoints = checked
      ? [...project.extensionPoints, { kind, id, target: defaultTarget(kind) } as MpxManifestExtensionPoint]
      : project.extensionPoints.filter((ep) => ep.id !== id);
    onChange({ extensionPoints });
  }

  function setExtensionPointTarget(id: string, target: "client" | "daemon") {
    onChange({
      extensionPoints: project.extensionPoints.map((ep) => (ep.id === id ? { ...ep, target } : ep)),
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {issues.length > 0 ? (
        <div style={{ background: "#450a0a55", border: "1px solid #7f1d1d66", color: "#fca5a5", borderRadius: 8, padding: "8px 12px", fontSize: 13 }}>
          {issues.map((issue, i) => (
            <div key={i}>• {issue}</div>
          ))}
        </div>
      ) : (
        <div style={{ background: "#052e1655", border: "1px solid #16653466", color: "#86efac", borderRadius: 8, padding: "8px 12px", fontSize: 13 }}>
          {t("manifest.valid")}
        </div>
      )}

      <section>
        <h3 style={{ margin: "0 0 10px", fontSize: 14 }}>{t("manifest.package")}</h3>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Labeled label={t("manifest.packageId")} hint="reverse-domain, lowercase">
            <input value={project.packageId} onChange={(e) => onChange({ packageId: e.target.value })} style={inputStyle} />
          </Labeled>
          <Labeled label={t("manifest.version")} hint="semver">
            <input value={project.version} onChange={(e) => onChange({ version: e.target.value })} style={inputStyle} />
          </Labeled>
          <Labeled label={t("manifest.publisher")}>
            <input value={project.publisher} onChange={(e) => onChange({ publisher: e.target.value })} style={inputStyle} />
          </Labeled>
          <Labeled label={t("manifest.displayName")}>
            <input value={project.displayName} onChange={(e) => onChange({ displayName: e.target.value })} style={inputStyle} />
          </Labeled>
        </div>
      </section>

      <section>
        <h3 style={{ margin: "0 0 10px", fontSize: 14 }}>{t("manifest.runtime")}</h3>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
          <Labeled label={t("manifest.uiRuntime")} hint="range, e.g. [1.0.0,2.0.0)">
            <input value={project.uiRuntimeVersion} onChange={(e) => onChange({ uiRuntimeVersion: e.target.value })} style={inputStyle} />
          </Labeled>
          <Labeled label={t("manifest.daemonApi")} hint="range">
            <input value={project.daemonApiVersion} onChange={(e) => onChange({ daemonApiVersion: e.target.value })} style={inputStyle} />
          </Labeled>
          <Labeled label={t("manifest.javascript")} hint="optional">
            <input value={project.javascriptVersion} onChange={(e) => onChange({ javascriptVersion: e.target.value })} style={inputStyle} />
          </Labeled>
        </div>
      </section>

      <section>
        <h3 style={{ margin: "0 0 10px", fontSize: 14 }}>{t("manifest.permissions")}</h3>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 12, color: "#a1a1aa", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("manifest.hostCapabilities")}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {HOST_CAPABILITIES.map((capability) => (
              <CheckPill
                key={capability}
                label={capability}
                checked={(project.permissions.host ?? []).includes(capability)}
                onChange={(checked) => toggleCapability(capability, checked)}
              />
            ))}
          </div>
          <div style={{ fontSize: 12, color: "#a1a1aa", textTransform: "uppercase", letterSpacing: "0.05em", marginTop: 6 }}>
            {t("manifest.eventPermissions")}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {HOST_EVENTS.map((event) => (
              <CheckPill
                key={event}
                label={event}
                checked={(project.permissions.events ?? []).includes(event)}
                onChange={(checked) => toggleEvent(event, checked)}
              />
            ))}
          </div>
        </div>
      </section>

      <section>
        <h3 style={{ margin: "0 0 10px", fontSize: 14 }}>{t("manifest.extensionPoints")}</h3>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {EXTENSION_POINT_IDS.map((id) => {
            const kind = id.split(".")[0] ?? "";
            const checked = project.extensionPoints.some((ep) => ep.id === id);
            return (
              <CheckPill key={id} label={id} checked={checked} onChange={(c) => toggleExtensionPoint(id, kind, c)} />
            );
          })}
        </div>
        {project.extensionPoints.length > 0 ? (
          <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
            {project.extensionPoints.map((ep) => (
              <div key={ep.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
                <code style={{ color: "#a5f3fc", flex: 1 }}>{ep.id}</code>
                <span style={{ color: "#71717a", fontSize: 12 }}>{t("manifest.target")}</span>
                <select
                  value={ep.target ?? "daemon"}
                  onChange={(e) => setExtensionPointTarget(ep.id, e.target.value as "client" | "daemon")}
                  style={inputStyle}
                >
                  <option value="client">client</option>
                  <option value="daemon">daemon</option>
                </select>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section>
        <h3 style={{ margin: "0 0 10px", fontSize: 14 }}>{t("manifest.commands")}</h3>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {project.commands.map((command, index) => (
            <div key={index} style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                value={command.id}
                placeholder="command.id"
                onChange={(e) => updateCommand(index, { id: e.target.value })}
                style={{ ...inputStyle, flex: 1 }}
              />
              <input
                value={command.title ?? ""}
                placeholder="title"
                onChange={(e) => updateCommand(index, { title: e.target.value })}
                style={{ ...inputStyle, flex: 1 }}
              />
              <input
                value={command.description ?? ""}
                placeholder="description"
                onChange={(e) => updateCommand(index, { description: e.target.value })}
                style={{ ...inputStyle, flex: 2 }}
              />
              <button
                onClick={() => onChange({ commands: project.commands.filter((_, i) => i !== index) })}
                style={{ background: "#7f1d1d", color: "#fecaca", border: "none", borderRadius: 6, padding: "6px 10px", cursor: "pointer" }}
              >
                ✕
              </button>
            </div>
          ))}
          <div>
            <button
              onClick={() =>
                onChange({
                  commands: [...project.commands, { id: "newCommand", title: "New Command", description: "", target: "daemon" }],
                })
              }
              style={{ background: "#27272a", color: "#e4e4e7", border: "1px solid #3f3f46", borderRadius: 6, padding: "6px 12px", cursor: "pointer", fontSize: 13 }}
            >
              {t("action.addCommand")}
            </button>
          </div>
        </div>
      </section>
    </div>
  );

  function updateCommand(index: number, patch: Partial<{ id: string; title: string; description: string }>) {
    const commands = project.commands.map((command, i) => (i === index ? { ...command, ...patch } : command));
    onChange({ commands });
  }
}

function defaultTarget(kind: string): "client" | "daemon" {
  return kind === "ui" || kind === "event" ? "client" : "daemon";
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  background: "#09090b",
  color: "#e4e4e7",
  border: "1px solid #2c2c31",
  borderRadius: 6,
  padding: "7px 10px",
  fontSize: 13,
  fontFamily: "inherit",
  outline: "none",
};

function Labeled({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span style={{ fontSize: 12, color: "#a1a1aa", textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</span>
      {children}
      {hint ? <span style={{ fontSize: 11, color: "#71717a" }}>{hint}</span> : null}
    </label>
  );
}

function CheckPill({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!checked)}
      style={{
        background: checked ? "#065f4644" : "#18181b",
        color: checked ? "#6ee7b7" : "#a1a1aa",
        border: checked ? "1px solid #10b981" : "1px solid #2c2c31",
        borderRadius: 999,
        padding: "4px 12px",
        fontSize: 12,
        fontFamily: "monospace",
        cursor: "pointer",
      }}
    >
      {checked ? "✓ " : ""}
      {label}
    </button>
  );
}
