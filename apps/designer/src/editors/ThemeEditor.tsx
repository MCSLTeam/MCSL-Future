import { useMemo } from "react";

import { compilePluginTheme, pluginThemeCssVariables, parsePluginRuntimeTheme } from "../lib/theme-runtime.ts";

function formatCssVariables(variables: Readonly<Record<string, string>>): string {
  return Object.entries(variables)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join("\n");
}
import type { DesignerProject } from "../project.ts";
import { t } from "../i18n.ts";
import { CodeEditor } from "../components/CodeEditor.tsx";

export function ThemeEditor({
  project,
  onChange,
}: {
  project: DesignerProject;
  onChange: (patch: Partial<DesignerProject>) => void;
}) {
  const compile = useMemo(() => compilePluginTheme(project.themeJson5), [project.themeJson5]);

  const runtime = useMemo(() => {
    if (!compile.ok) return null;
    const parsed = parsePluginRuntimeTheme(compile.runtimeJson);
    return parsed.ok ? parsed.theme : null;
  }, [compile]);

  const diagnostics = compile.ok ? [] : compile.diagnostics.map((d) => ({ code: d.code, message: `${d.path}: ${d.message}` }));
  const cssVars = runtime ? formatCssVariables(pluginThemeCssVariables(runtime)) : "";

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
      <div>
        <h3 style={{ margin: "0 0 8px" }}>{t("theme.editor.title")}</h3>
        <CodeEditor
          value={project.themeJson5}
          onChange={(themeJson5) => onChange({ themeJson5 })}
          rows={20}
          diagnostics={diagnostics}
        />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h3 style={{ margin: 0 }}>{t("theme.tokens")}</h3>
        {runtime ? (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {Object.entries(runtime.colors).map(([name, value]) => (
                <div key={name} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 6,
                      background: value,
                      border: "1px solid #3f3f46",
                    }}
                  />
                  <code style={{ color: "#a1a1aa", minWidth: 110 }}>{name}</code>
                  <code style={{ color: "#e4e4e7" }}>{value}</code>
                </div>
              ))}
            </div>
            <details>
              <summary style={{ cursor: "pointer", fontSize: 12, color: "#a1a1aa" }}>{t("theme.cssVariables")}</summary>
              <pre
                style={{
                  background: "#09090b",
                  border: "1px solid #2c2c31",
                  borderRadius: 8,
                  padding: 10,
                  fontSize: 12,
                  color: "#a5f3fc",
                  overflow: "auto",
                }}
              >
                {cssVars}
              </pre>
            </details>
            <div
              style={{
                flex: 1,
                background: runtime.colors.background ?? "#101012",
                border: "1px solid #2c2c31",
                borderRadius: 10,
                padding: 16,
                minHeight: 200,
              }}
            >
              <p style={{ color: runtime.colors.textPrimary ?? "#fafafa", fontSize: 15, margin: "0 0 6px" }}>
                Theme preview — text, {runtime.colors.accent ?? "#10b981"} accent
              </p>
              <p style={{ color: runtime.colors.textMuted ?? "#a1a1aa", fontSize: 13, margin: 0 }}>
                Muted secondary text on {runtime.colors.surface ?? "#18181b"} surface
              </p>
              <div style={{ marginTop: 12, display: "flex", gap: 8 }}>
                <span style={{ background: runtime.colors.success ?? "#22c55e", color: "#fff", borderRadius: 6, padding: "4px 10px", fontSize: 12 }}>
                  success
                </span>
                <span style={{ background: runtime.colors.warning ?? "#f59e0b", color: "#fff", borderRadius: 6, padding: "4px 10px", fontSize: 12 }}>
                  warning
                </span>
                <span style={{ background: runtime.colors.danger ?? "#ef4444", color: "#fff", borderRadius: 6, padding: "4px 10px", fontSize: 12 }}>
                  danger
                </span>
              </div>
            </div>
          </>
        ) : (
          <p style={{ color: "#52525b", fontSize: 13 }}>{t("theme.previewHint")}</p>
        )}
      </div>
    </div>
  );
}
