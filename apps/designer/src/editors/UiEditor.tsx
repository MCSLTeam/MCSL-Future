import { useMemo, useState } from "react";

import { compilePluginUiSchema, parsePluginRuntimeUiSchema } from "../lib/schema.ts";
import type { DesignerProject } from "../project.ts";
import { t } from "../i18n.ts";
import { CodeEditor } from "../components/CodeEditor.tsx";
import { Preview, describeEvent, type PreviewEvent } from "../components/Preview.tsx";

export function UiEditor({
  project,
  onChange,
}: {
  project: DesignerProject;
  onChange: (patch: Partial<DesignerProject>) => void;
}) {
  const [previewState, setPreviewState] = useState<Record<string, unknown>>(() =>
    safeParseState(project.previewStateJson),
  );
  const [events, setEvents] = useState<PreviewEvent[]>([]);

  const compile = useMemo(() => compilePluginUiSchema(project.uiAuthoringJson5), [project.uiAuthoringJson5]);

  const runtime = useMemo(() => {
    if (!compile.ok) return null;
    const parsed = parsePluginRuntimeUiSchema(compile.runtimeJson);
    return parsed.ok ? parsed.schema : null;
  }, [compile]);

  const diagnostics = compile.ok ? [] : compile.diagnostics.map((d) => ({ code: d.code, message: `${d.path}: ${d.message}` }));

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
      <div>
        <h3 style={{ margin: "0 0 8px" }}>{t("ui.editor.title")}</h3>
        <CodeEditor
          value={project.uiAuthoringJson5}
          onChange={(uiAuthoringJson5) => onChange({ uiAuthoringJson5 })}
          rows={26}
          diagnostics={diagnostics}
        />
        {compile.ok ? (
          <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: "pointer", fontSize: 12, color: "#a1a1aa" }}>{t("ui.runtimeJson")}</summary>
            <pre
              style={{
                background: "#09090b",
                border: "1px solid #2c2c31",
                borderRadius: 8,
                padding: 10,
                fontSize: 11.5,
                overflow: "auto",
                maxHeight: 320,
                color: "#a5f3fc",
              }}
            >
              {compile.runtimeJson}
            </pre>
          </details>
        ) : null}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h3 style={{ margin: 0 }}>{t("ui.preview")}</h3>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <label style={{ fontSize: 12, color: "#a1a1aa" }}>{t("ui.mockState")}</label>
          <button
            onClick={() => {
              const parsed = safeParseStateRaw(project.previewStateJson);
              if (parsed) {
                setPreviewState(parsed);
                setEvents([]);
              }
            }}
            style={buttonStyle("secondary")}
          >
            {t("action.apply")}
          </button>
          <button
            onClick={() => {
              setEvents([]);
              onChange({ previewStateJson: JSON.stringify(previewState, null, 2) });
            }}
            style={buttonStyle("secondary")}
          >
            {t("action.saveState")}
          </button>
        </div>
        <textarea
          value={project.previewStateJson}
          onChange={(e) => onChange({ previewStateJson: e.target.value })}
          rows={5}
          spellCheck={false}
          style={{
            width: "100%",
            background: "#09090b",
            color: "#e4e4e7",
            border: "1px solid #2c2c31",
            borderRadius: 8,
            padding: 8,
            fontFamily: "monospace",
            fontSize: 11.5,
            resize: "vertical",
            outline: "none",
          }}
        />
        <div
          style={{
            flex: 1,
            background: "#101012",
            border: "1px solid #2c2c31",
            borderRadius: 10,
            padding: 16,
            minHeight: 320,
            overflow: "auto",
          }}
        >
          {runtime ? (
            <Preview
              schema={runtime}
              state={previewState}
              onEvent={(event) => setEvents((prev) => [...prev.slice(-8), event])}
            />
          ) : (
            <p style={{ color: "#52525b", fontSize: 13 }}>
              {t("ui.previewHint")}
            </p>
          )}
        </div>
        {events.length > 0 ? (
          <div style={{ fontSize: 12, color: "#a1a1aa", display: "flex", flexDirection: "column", gap: 2 }}>
            {events.map((event, i) => (
              <code key={i} style={{ color: "#6ee7b7" }}>
                {event.kind} → {describeEvent(event)}
              </code>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function safeParseState(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function safeParseStateRaw(json: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function buttonStyle(variant: "primary" | "secondary" | "danger" = "primary"): React.CSSProperties {
  const base: React.CSSProperties = {
    border: "none",
    borderRadius: 6,
    padding: "6px 12px",
    fontSize: 13,
    cursor: "pointer",
    fontFamily: "inherit",
  };
  if (variant === "primary") {
    return { ...base, background: "#10b981", color: "#fff" };
  }
  if (variant === "danger") {
    return { ...base, background: "#7f1d1d", color: "#fecaca" };
  }
  return { ...base, background: "#27272a", color: "#e4e4e7", border: "1px solid #3f3f46" };
}
