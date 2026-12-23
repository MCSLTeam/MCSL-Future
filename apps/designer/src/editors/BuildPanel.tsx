import { useMemo, useRef, useState } from "react";

import { buildMpxPackageFromSources } from "../lib/package-builder.ts";
import { buildDaemonBundle } from "../lib/zip-writer.ts";
import { validateMpxPackage, type MpxPackageDiagnostic } from "../lib/mpx-validator.ts";
import { parsePluginRuntimeUiSchema } from "../lib/schema.ts";
import type { DesignerProject, DesignerResource } from "../project.ts";
import { t } from "../i18n.ts";
import { Preview } from "../components/Preview.tsx";
import { buttonStyle } from "./UiEditor.tsx";

export function BuildPanel({
  project,
  onChange,
}: {
  project: DesignerProject;
  onChange: (patch: Partial<DesignerProject>) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const daemonInput = useRef<HTMLInputElement>(null);
  const daemonFolderInput = useRef<HTMLInputElement>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [built, setBuilt] = useState<{ bytes: Uint8Array; fileName: string } | null>(null);
  const [buildDiagnostics, setBuildDiagnostics] = useState<readonly string[]>([]);
  const [validation, setValidation] = useState<
    | { ok: true; summary: string; diagnostics: readonly string[]; warnings: readonly string[] }
    | { ok: false; diagnostics: readonly MpxPackageDiagnostic[] }
    | null
  >(null);

  const previewSchema = useMemo(() => {
    const parsed = parsePluginRuntimeUiSchema(project.uiAuthoringJson5 === "" ? "{}" : JSON.stringify(tryCompileUi(project.uiAuthoringJson5)));
    return parsed.ok ? parsed.schema : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.uiAuthoringJson5]);

  async function addResource(file: File | undefined) {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = guessMime(file.name);
    onChange({
      resources: [
        ...project.resources,
        { name: `resources/${file.name}`, mime, bytes } satisfies DesignerResource,
      ],
    });
  }

  async function addDaemonBundle(file: File | undefined) {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    onChange({ daemonPluginName: file.name, daemonPluginBytes: bytes });
    setBundleError(null);
  }

  async function addDaemonFolder(files: readonly File[] | undefined) {
    if (!files || files.length === 0) return;
    const entries = await Promise.all(
      files.map(async (file) => ({
        path: file.webkitRelativePath || file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
      })),
    );
    const bundle = buildDaemonBundle(entries);
    if (!bundle.ok) {
      setBundleError(`${bundle.code}: ${bundle.message}`);
      return;
    }
    setBundleError(null);
    onChange({
      daemonPluginName: `${entries.find((entry) => entry.path === "mcsl-plugin.json") ? "daemon-bundle" : "bundle"}.zip`,
      daemonPluginBytes: bundle.bytes,
    });
  }

  async function build() {
    setBusy(true);
    setBuildDiagnostics([]);
    setBuilt(null);
    setValidation(null);
    try {
      const resources = project.resources.map((resource) => ({
        path: resource.name.startsWith("resources/") ? resource.name : `resources/${resource.name}`,
        bytes: resource.bytes,
        mime: resource.mime,
      }));

      const result = await buildMpxPackageFromSources({
        package: {
          id: project.packageId,
          version: project.version,
          publisher: project.publisher,
          displayName: project.displayName,
        },
        runtime: {
          ui: project.uiRuntimeVersion || undefined,
          daemonApi: project.daemonApiVersion || undefined,
          javascript: project.javascriptVersion || undefined,
        },
        uiAuthoringJson5: project.uiAuthoringJson5,
        themeJson: project.themeJson5,
        daemonPlugin: project.daemonPluginBytes,
        resources,
        permissions: project.permissions,
        extensionPoints: project.extensionPoints,
        commands: project.commands,
        dependencies: project.dependencies,
        updates: project.updates,
      });

      if (!result.ok) {
        setBuildDiagnostics(result.diagnostics);
        return;
      }

      setBuilt({ bytes: result.bytes, fileName: `${project.packageId}-${project.version}.mpx` });
      const check = await validateMpxPackage(result.bytes);
      if (check.ok) {
        const summary = [
          `manifest schema: ${check.package.manifest.schema}`,
          `targets: client=${check.package.manifest.targets?.client !== undefined}, daemon=${check.package.manifest.targets?.daemon !== undefined}`,
          `files: ${Object.keys(check.package.fileDigests).length}`,
          `uncompressed: ${check.package.totalUncompressedBytes} bytes`,
        ];
        setValidation({ ok: true, summary: summary.join(" · "), diagnostics: [], warnings: [] });
      } else {
        setValidation({ ok: false, diagnostics: check.diagnostics });
      }
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!built) return;
    const blob = new Blob([new Uint8Array(built.bytes)], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = built.fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section>
        <h3 style={{ margin: "0 0 10px", fontSize: 14 }}>{t("build.resources")}</h3>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {project.resources.map((resource, index) => (
            <div key={index} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <code style={{ color: "#a5f3fc" }}>{resource.name}</code>
              <span style={{ color: "#71717a", fontSize: 12 }}>{(resource.bytes.byteLength / 1024).toFixed(1)} KB · {resource.mime}</span>
              <button
                onClick={() => onChange({ resources: project.resources.filter((_, i) => i !== index) })}
                style={{ marginLeft: "auto", background: "#7f1d1d", color: "#fecaca", border: "none", borderRadius: 6, padding: "4px 8px", cursor: "pointer" }}
              >
                remove
              </button>
            </div>
          ))}
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => fileInput.current?.click()} style={buttonStyle("secondary")}>
              {t("action.addResource")}
            </button>
            <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" style={{ display: "none" }} onChange={(e) => addResource(e.target.files?.[0])} />
            <button onClick={() => daemonInput.current?.click()} style={buttonStyle("secondary")}>
              {project.daemonPluginName ? `${t("build.daemonBundle")}: ${project.daemonPluginName}` : t("action.addBundle")}
            </button>
            <input ref={daemonInput} type="file" accept=".zip" style={{ display: "none" }} onChange={(e) => addDaemonBundle(e.target.files?.[0])} />
            <button onClick={() => daemonFolderInput.current?.click()} style={buttonStyle("secondary")}>
              {t("action.buildFolder")}
            </button>
            <input
              ref={daemonFolderInput}
              type="file"
              multiple
              webkitdirectory=""
              style={{ display: "none" }}
              onChange={(e) => addDaemonFolder(Array.from(e.target.files ?? []))}
            />
          </div>
          {bundleError ? (
            <div style={{ background: "#450a0a55", border: "1px solid #7f1d1d66", color: "#fca5a5", borderRadius: 8, padding: "8px 12px", fontSize: 13 }}>
              {bundleError}
            </div>
          ) : null}
          {project.daemonPluginBytes ? (
            <button onClick={() => onChange({ daemonPluginBytes: undefined, daemonPluginName: undefined })} style={buttonStyle("danger")}>
              {t("action.removeBundle")} ({(project.daemonPluginBytes.byteLength / 1024).toFixed(1)} KB)
            </button>
          ) : null}
        </div>
      </section>

      <section style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <button onClick={build} disabled={busy} style={buttonStyle("primary")}>
          {busy ? t("action.building") : t("action.build")}
        </button>
        {built ? (
          <>
            <button onClick={download} style={buttonStyle("primary")}>
              {t("action.download")} {built.fileName}
            </button>
            <code style={{ fontSize: 12, color: "#a1a1aa" }}>{(built.bytes.byteLength / 1024).toFixed(1)} KB</code>
          </>
        ) : null}
      </section>

      {buildDiagnostics.length > 0 ? (
        <section>
          <h3 style={{ margin: "0 0 8px", fontSize: 13, color: "#f87171" }}>{t("build.diagnostics")}</h3>
          {buildDiagnostics.map((diagnostic, i) => (
            <div key={i} style={{ color: "#fca5a5", fontSize: 12, fontFamily: "monospace", padding: "2px 0" }}>
              {diagnostic}
            </div>
          ))}
        </section>
      ) : null}

      {validation ? (
        validation.ok ? (
          <section style={{ background: "#052e1655", border: "1px solid #16653466", borderRadius: 8, padding: 12 }}>
            <div style={{ color: "#86efac", fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
              ✓ {t("build.validationOk")}
            </div>
            <div style={{ color: "#a1a1aa", fontSize: 12, fontFamily: "monospace" }}>{validation.summary}</div>
          </section>
        ) : (
          <section style={{ background: "#450a0a55", border: "1px solid #7f1d1d66", borderRadius: 8, padding: 12 }}>
            <div style={{ color: "#f87171", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
              ✗ {t("build.validationFailed")}
            </div>
            {validation.diagnostics.map((diagnostic, i) => (
              <div key={i} style={{ color: "#fca5a5", fontSize: 12, fontFamily: "monospace", padding: "2px 0" }}>
                <span style={{ color: "#f87171" }}>{diagnostic.code}</span> @ {diagnostic.path}: {diagnostic.message}
              </div>
            ))}
          </section>
        )
      ) : null}

      {previewSchema ? (
        <section>
          <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>{t("build.summary")}</h3>
          <div style={{ background: "#101012", border: "1px solid #2c2c31", borderRadius: 10, padding: 16, maxHeight: 420, overflow: "auto" }}>
            <Preview schema={previewSchema} state={{ title: project.displayName, version: project.version }} />
          </div>
        </section>
      ) : null}
    </div>
  );
}

function guessMime(name: string): "image/png" | "image/jpeg" | "image/webp" {
  const lower = name.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function tryCompileUi(json5: string): unknown {
  try {
    // JSON5 is valid JSON superset; the builder compiles properly, this is
    // only for a lightweight preview parse.
    return JSON.parse(json5);
  } catch {
    return null;
  }
}
