/** JSON5 code editor: monaco (CDN loader) with a plain textarea fallback. */

import Editor from "@monaco-editor/react";
import { useEffect, useState } from "react";
import { t } from "../i18n.ts";

export interface DiagnosticLine {
  readonly code: string;
  readonly message: string;
}

export function CodeEditor({
  value,
  onChange,
  rows = 18,
  diagnostics = [],
  language = "json5",
}: {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  diagnostics?: readonly DiagnosticLine[];
  language?: string;
}) {
  const [monacoReady, setMonacoReady] = useState(false);
  const [monacoFailed, setMonacoFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Warm up the CDN loader so the editor swaps in quickly.
    import("@monaco-editor/react")
      .then(({ loader }) => loader.init())
      .then(() => {
        if (!cancelled) setMonacoReady(true);
      })
      .catch(() => {
        if (!cancelled) setMonacoFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const ok = diagnostics.length === 0;

  const header = (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "4px 10px",
        background: "#1c1c1f",
        border: "1px solid #2c2c31",
        borderBottom: "none",
        borderRadius: "8px 8px 0 0",
        fontFamily: "monospace",
        fontSize: 11,
        color: ok ? "#34d399" : "#f87171",
        textTransform: "uppercase",
        letterSpacing: "0.06em",
      }}
    >
      {language}
      <span style={{ color: "#52525b" }}>·</span>
      {ok ? t("editor.header.valid") : t("editor.header.issues", diagnostics.length)}
    </div>
  );

  return (
    <div>
      {header}
      {monacoReady && !monacoFailed ? (
        <Editor
          height={rows * 19}
          defaultLanguage={language}
          value={value}
          onChange={(next) => onChange(next ?? "")}
          theme="vs-dark"
          options={{
            minimap: { enabled: false },
            fontSize: 12.5,
            lineNumbers: "on",
            scrollBeyondLastLine: false,
            wordWrap: "on",
            tabSize: 2,
            automaticLayout: true,
          }}
        />
      ) : (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={rows}
          spellCheck={false}
          style={{
            width: "100%",
            background: "#09090b",
            color: "#e4e4e7",
            border: "1px solid #2c2c31",
            borderRadius: "0 0 8px 8px",
            padding: 12,
            fontFamily: '"SF Mono", ui-monospace, Menlo, Consolas, monospace',
            fontSize: 12.5,
            lineHeight: 1.55,
            resize: "vertical",
            outline: "none",
            tabSize: 2,
          }}
        />
      )}
      {diagnostics.length > 0 ? (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          {diagnostics.map((d, i) => (
            <div
              key={i}
              style={{
                background: "#450a0a55",
                border: "1px solid #7f1d1d66",
                color: "#fca5a5",
                borderRadius: 6,
                padding: "6px 10px",
                fontFamily: "monospace",
                fontSize: 12,
              }}
            >
              <span style={{ color: "#f87171" }}>{d.code}</span> — {d.message}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
