import { useRef, useState } from "react";

import {
  extractMpxPackageFiles,
  validateMpxPackage,
  type MpxPackageDiagnostic,
  type ValidatedMpxPackage,
} from "../lib/mpx-validator.ts";
import { parsePluginRuntimeUiSchema } from "../lib/schema.ts";
import { parsePluginRuntimeTheme } from "../lib/theme-runtime.ts";
import { Preview } from "../components/Preview.tsx";
import { t } from "../i18n.ts";
import { buttonStyle } from "./UiEditor.tsx";

export function LoadPanel({
  onLoadProject,
}: {
  onLoadProject: (input: LoadedProjectInput) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{
    ok: boolean;
    diagnostics: readonly MpxPackageDiagnostic[];
    validated?: ValidatedMpxPackage;
    fileName?: string;
    bytes?: Uint8Array;
    uiJson?: string;
    themeJson?: string;
  } | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setReport(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const validation = await validateMpxPackage(bytes);
      if (!validation.ok) {
        setReport({ ok: false, diagnostics: validation.diagnostics, fileName: file.name });
        return;
      }
      const extracted = await extractMpxPackageFiles(bytes, [
        "manifest.json",
        ...clientPayloadPaths(validation.package),
      ]);
      if (!extracted.ok) {
        setReport({ ok: false, diagnostics: extracted.diagnostics, fileName: file.name });
        return;
      }
      const uiJson = extracted.files.get("client/ui.json")
        ? new TextDecoder().decode(extracted.files.get("client/ui.json"))
        : undefined;
      const themeJson = extracted.files.get("client/theme.json")
        ? new TextDecoder().decode(extracted.files.get("client/theme.json"))
        : undefined;
      setReport({ ok: true, diagnostics: [], validated: validation.package, fileName: file.name, bytes, uiJson, themeJson });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <button onClick={() => input.current?.click()} disabled={busy} style={buttonStyle("primary")}>
          {busy ? t("action.validate") + "…" : t("action.load")}
        </button>
        <input ref={input} type="file" accept=".mpx,application/zip" style={{ display: "none" }} onChange={(e) => pick(e.target.files?.[0])} />
        <span style={{ fontSize: 12, color: "#71717a" }}>
          {t("load.hint")}
        </span>
      </section>

      {report && !report.ok ? (
        <section style={{ background: "#450a0a55", border: "1px solid #7f1d1d66", borderRadius: 8, padding: 12 }}>
          <div style={{ color: "#f87171", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>✗ {t("load.invalid")}</div>
          {report.diagnostics.map((diagnostic, i) => (
            <div key={i} style={{ color: "#fca5a5", fontSize: 12, fontFamily: "monospace", padding: "2px 0" }}>
              <span style={{ color: "#f87171" }}>{diagnostic.code}</span> @ {diagnostic.path}: {diagnostic.message}
            </div>
          ))}
        </section>
      ) : null}

      {report?.ok && report.validated ? (
        <>
          <PackageSummary validated={report.validated} fileName={report.fileName ?? ""} />
          <section style={{ display: "flex", gap: 10 }}>
            <button
              onClick={() => {
                if (!report.validated || !report.bytes) return;
                onLoadProject(buildProjectFromPackage(report.validated, report.bytes, report.uiJson, report.themeJson));
              }}
              style={buttonStyle("primary")}
            >
              {t("load.openInEditors")}
            </button>
            <a href={makeBlobUrl(report.bytes!)} download={report.fileName} style={buttonStyle("secondary")}>
              {t("load.redownload")}
            </a>
          </section>
          {report.uiJson ? <UiPreview uiJson={report.uiJson} /> : null}
          {report.themeJson ? <ThemeTokens themeJson={report.themeJson} /> : null}
        </>
      ) : null}
    </div>
  );
}

function PackageSummary({ validated, fileName }: { validated: ValidatedMpxPackage; fileName: string }) {
  const manifest = validated.manifest;
  return (
    <section style={{ background: "#052e1655", border: "1px solid #16653466", borderRadius: 8, padding: 12 }}>
      <div style={{ color: "#86efac", fontSize: 13, fontWeight: 600, marginBottom: 8 }}>✓ {t("load.valid")} · {fileName}</div>
      <pre style={{ margin: 0, color: "#a1a1aa", fontSize: 12, fontFamily: "monospace", lineHeight: 1.6, overflow: "auto" }}>
{JSON.stringify(
  {
    package: manifest.package,
    targets: {
      client: manifest.targets?.client ?? null,
      daemon: manifest.targets?.daemon ?? null,
    },
    permissions: manifest.permissions,
    extensionPoints: manifest.extensionPoints ?? [],
    commands: manifest.commands ?? [],
    resources: manifest.resources ?? [],
    integrity: manifest.integrity,
  },
  null,
  2,
)}
      </pre>
    </section>
  );
}

function UiPreview({ uiJson }: { uiJson: string }) {
  const parsed = parsePluginRuntimeUiSchema(uiJson);
  return (
    <section>
      <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>{t("load.uiPreview")}</h3>
      <div style={{ background: "#101012", border: "1px solid #2c2c31", borderRadius: 10, padding: 16, maxHeight: 420, overflow: "auto" }}>
        {parsed.ok ? <Preview schema={parsed.schema} state={{}} /> : <p style={{ color: "#f87171", fontSize: 13 }}>{parsed.diagnostics.map((d) => d.message).join("; ")}</p>}
      </div>
    </section>
  );
}

function ThemeTokens({ themeJson }: { themeJson: string }) {
  const parsed = parsePluginRuntimeTheme(themeJson);
  if (!parsed.ok) return null;
  return (
    <section>
      <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>{t("load.themeTokens")}</h3>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {Object.entries(parsed.theme.colors).map(([name, value]) => (
          <span key={name} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#a1a1aa" }}>
            <span style={{ width: 16, height: 16, borderRadius: 4, background: value, border: "1px solid #3f3f46" }} />
            {name}
          </span>
        ))}
      </div>
    </section>
  );
}

function clientPayloadPaths(validated: ValidatedMpxPackage): string[] {
  const paths: string[] = [];
  const client = validated.manifest.targets?.client;
  if (client?.ui) paths.push(client.ui.path);
  if (client?.theme) paths.push(client.theme.path);
  return paths;
}

function makeBlobUrl(bytes: Uint8Array): string {
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/zip" }));
}

export interface LoadedProjectInput {
  packageId: string;
  version: string;
  publisher: string;
  displayName: string;
  manifest: Record<string, unknown>;
  uiJson?: string;
  themeJson?: string;
}

export function buildProjectFromPackage(
  validated: ValidatedMpxPackage,
  _bytes: Uint8Array,
  uiJson?: string,
  themeJson?: string,
): LoadedProjectInput {
  const manifest = validated.manifest as unknown as Record<string, unknown>;
  const packageMeta = manifest.package as { id?: string; version?: string; publisher?: string; displayName?: string } | undefined;
  return {
    packageId: packageMeta?.id ?? "",
    version: packageMeta?.version ?? "",
    publisher: packageMeta?.publisher ?? "",
    displayName: packageMeta?.displayName ?? "",
    manifest,
    uiJson,
    themeJson,
  };
}
