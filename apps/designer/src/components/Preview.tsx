/**
 * Compact UI Schema preview renderer for the designer.
 *
 * Renders a normalized `mcsl.ui.v1` runtime schema (from
 * `parsePluginRuntimeUiSchema`) against a mock state, resolving
 * `{state.x}` / `{format.*(state.x)}` bindings and dispatching
 * OnClick / OnChanged as handler names or command-binding objects.
 */

import {
  readStatePath,
  type PluginUiNode,
  type PluginUiOption,
  type PluginUiSchema,
  type PluginUiTabItem,
} from "../lib/schema.ts";
import type { PluginThemeRuntime } from "../lib/theme-runtime.ts";

export interface PreviewEvent {
  readonly kind: "click" | "changed";
  readonly handler?: string;
  readonly command?: { readonly command: string; readonly params?: Record<string, unknown> };
  readonly value?: unknown;
}

export interface PreviewProps {
  readonly schema: PluginUiSchema;
  readonly state: unknown;
  readonly theme?: PluginThemeRuntime;
  readonly onEvent?: (event: PreviewEvent) => void;
}

const INLINE_BINDING = /\{state\.([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*)\}/g;
const INLINE_FORMAT =
  /\{format\.(percent|number|bytes)\(state\.([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*)\)\}/g;

export function Preview({ schema, state, theme, onEvent }: PreviewProps) {
  const root = renderNode(schema.root, state, theme, onEvent, 0, "root");
  return <div className="preview-root">{root}</div>;
}

function renderNode(
  node: PluginUiNode,
  state: unknown,
  theme: PluginThemeRuntime | undefined,
  onEvent: PreviewProps["onEvent"],
  depth: number,
  keySeed: string,
): React.ReactNode {
  if (depth > 24) return null;
  if (node.props.Hidden === true || resolveValue(node.props.Hidden, state) === true) return null;
  const props = node.props;

  switch (node.type) {
    case "View": {
      const direction = String(props.Direction ?? "Vertical");
      const gap = Number(spacingOf(props.Gap, theme));
      const padding = Number(spacingOf(props.Padding, theme)) || undefined;
      const align = String(props.Align ?? "Stretch");
      const justify = String(props.Justify ?? "Start");
      return (
        <div
          key={String(props.Id ?? keySeed)}
          style={{
            display: "flex",
            flexDirection: direction === "Horizontal" ? "row" : "column",
            gap,
            padding,
            alignItems: align === "Center" ? "center" : align === "End" ? "flex-end" : "stretch",
            justifyContent: justify === "Center" ? "center" : justify === "End" ? "flex-end" : "flex-start",
          }}
        >
          {node.children.map((child, index) => renderNode(child, state, theme, onEvent, depth + 1, `${keySeed}.c${index}`))}
        </div>
      );
    }
    case "Text": {
      const variant = String(props.Variant ?? "Body");
      const text = String(resolveBindings(props.Text, state) ?? "");
      const styles: React.CSSProperties = {
        color: theme?.colors.textPrimary ?? "#fafafa",
        margin: 0,
      };
      if (variant === "Title") styles.fontSize = 20, styles.fontWeight = 700;
      else if (variant === "Subtitle") styles.fontSize = 14, styles.color = theme?.colors.textMuted ?? "#a1a1aa";
      else if (variant === "Label") styles.fontSize = 12, styles.fontWeight = 600, styles.textTransform = "uppercase", styles.letterSpacing = "0.05em", styles.color = theme?.colors.textMuted ?? "#a1a1aa";
      else styles.fontSize = 14;
      return <p key={String(props.Id ?? keySeed)} style={styles}>{text}</p>;
    }
    case "Button": {
      const disabled = resolveValue(props.Disabled, state) === true;
      const text = String(resolveBindings(props.Text, state) ?? "");
      return (
        <button
          key={String(props.Id ?? keySeed)}
          disabled={disabled}
          onClick={() => emitAction(props.OnClick, onEvent, "click", state)}
          style={{
            background: theme?.colors.accent ?? "#10b981",
            color: "#ffffff",
            border: "none",
            borderRadius: 6,
            padding: "6px 14px",
            fontSize: 14,
            cursor: disabled ? "not-allowed" : "pointer",
            opacity: disabled ? 0.5 : 1,
          }}
        >
          {text}
        </button>
      );
    }
    case "TextBox":
      return (
        <input
          key={String(props.Id ?? keySeed)}
          value={String(resolveValue(props.Value, state) ?? "")}
          placeholder={String(props.Placeholder ?? "")}
          disabled={resolveValue(props.Disabled, state) === true}
          onChange={(e) => emitAction(props.OnChanged, onEvent, "changed", state, e.target.value)}
          style={inputStyle(theme)}
        />
      );
    case "TextArea":
      return (
        <textarea
          key={String(props.Id ?? keySeed)}
          value={String(resolveValue(props.Value, state) ?? "")}
          placeholder={String(props.Placeholder ?? "")}
          disabled={resolveValue(props.Disabled, state) === true}
          onChange={(e) => emitAction(props.OnChanged, onEvent, "changed", state, e.target.value)}
          rows={3}
          style={{ ...inputStyle(theme), resize: "vertical" }}
        />
      );
    case "ToggleSwitch": {
      const checked = resolveValue(props.IsOn, state) === true;
      return (
        <label key={String(props.Id ?? keySeed)} style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={checked}
            disabled={resolveValue(props.Disabled, state) === true}
            onChange={(e) => emitAction(props.OnChanged, onEvent, "changed", state, e.target.checked)}
          />
          <span
            style={{
              width: 32,
              height: 18,
              borderRadius: 9,
              background: checked ? theme?.colors.accent ?? "#10b981" : "#3f3f46",
              position: "relative",
              display: "inline-block",
            }}
          >
            <span
              style={{
                position: "absolute",
                top: 2,
                left: checked ? 16 : 2,
                width: 14,
                height: 14,
                borderRadius: 7,
                background: "#fff",
                transition: "left .15s",
              }}
            />
          </span>
        </label>
      );
    }
    case "CheckBox": {
      const checked = resolveValue(props.IsChecked, state) === true;
      return (
        <label key={String(props.Id ?? keySeed)} style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 14, color: theme?.colors.textPrimary ?? "#fafafa" }}>
          <input
            type="checkbox"
            checked={checked}
            disabled={resolveValue(props.Disabled, state) === true}
            onChange={(e) => emitAction(props.OnChanged, onEvent, "changed", state, e.target.checked)}
          />
          {String(resolveBindings(props.Label, state) ?? "")}
        </label>
      );
    }
    case "Select": {
      const options = Array.isArray(props.Options) ? (props.Options as unknown as PluginUiOption[]) : [];
      const value = String(resolveValue(props.Value, state) ?? "");
      return (
        <select
          key={String(props.Id ?? keySeed)}
          value={value}
          disabled={resolveValue(props.Disabled, state) === true}
          onChange={(e) => emitAction(props.OnChanged, onEvent, "changed", state, e.target.value)}
          style={{ ...inputStyle(theme), minWidth: 120 }}
        >
          {props.Placeholder ? <option value="">{String(props.Placeholder)}</option> : null}
          {options.map((option) => (
            <option key={option.Value} value={option.Value}>
              {option.Text}
            </option>
          ))}
        </select>
      );
    }
    case "Card": {
      return (
        <div
          key={String(props.Id ?? keySeed)}
          style={{
            background: theme?.colors.surface ?? "#18181b",
            border: "1px solid #27272a",
            borderRadius: 12,
            padding: 16,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {props.Title !== undefined ? (
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: theme?.colors.textPrimary ?? "#fafafa" }}>
              {String(resolveBindings(props.Title, state) ?? "")}
            </h3>
          ) : null}
          {props.Description !== undefined ? (
            <p style={{ margin: 0, fontSize: 13, color: theme?.colors.textMuted ?? "#a1a1aa" }}>
              {String(resolveBindings(props.Description, state) ?? "")}
            </p>
          ) : null}
          {node.children.map((child, index) => renderNode(child, state, theme, onEvent, depth + 1, `${keySeed}.c${index}`))}
        </div>
      );
    }
    case "Tabs": {
      const items = Array.isArray(props.Items) ? (props.Items as unknown as PluginUiTabItem[]) : [];
      const value = String(resolveValue(props.Value, state) ?? items[0]?.Value ?? "");
      const active = items.find((item) => item.Value === value) ?? items[0];
      return (
        <div key={String(props.Id ?? keySeed)}>
          <div style={{ display: "flex", gap: 4, borderBottom: "1px solid #27272a", marginBottom: 8 }}>
            {items.map((item) => (
              <button
                key={item.Value}
                onClick={() => emitAction(props.OnChanged, onEvent, "changed", state, item.Value)}
                style={{
                  background: item.Value === value ? theme?.colors.surface ?? "#27272a" : "transparent",
                  color: item.Value === value ? theme?.colors.textPrimary ?? "#fafafa" : theme?.colors.textMuted ?? "#a1a1aa",
                  border: "none",
                  borderBottom: item.Value === value ? `2px solid ${theme?.colors.accent ?? "#10b981"}` : "2px solid transparent",
                  padding: "6px 12px",
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                {item.Text}
              </button>
            ))}
          </div>
          {active ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {active.Children.map((child, index) => renderNode(child, state, theme, onEvent, depth + 1, `${keySeed}.t${index}`))}
            </div>
          ) : null}
        </div>
      );
    }
    default:
      return null;
  }
}

function inputStyle(theme: PluginThemeRuntime | undefined): React.CSSProperties {
  return {
    background: theme?.colors.background ?? "#09090b",
    color: theme?.colors.textPrimary ?? "#fafafa",
    border: "1px solid #3f3f46",
    borderRadius: 6,
    padding: "6px 10px",
    fontSize: 14,
    fontFamily: "inherit",
  };
}

function spacingOf(value: unknown, theme: PluginThemeRuntime | undefined): number {
  const token = typeof value === "string" ? value.replace("Spacing.", "") : "Md";
  const map: Record<string, number> = { None: 0, Xs: 2, Sm: 4, Md: 8, Lg: 16, Xl: 24 };
  return map[token] ?? (theme?.spacing[token.toLowerCase() as keyof PluginThemeRuntime["spacing"]] ?? 8);
}

function resolveValue(value: unknown, state: unknown): unknown {
  if (typeof value === "string") return resolveBindings(value, state);
  return value;
}

function resolveBindings(value: unknown, state: unknown): unknown {
  if (typeof value !== "string") return value;
  let out = value;
  out = out.replace(INLINE_FORMAT, (_all, formatter: string, path: string) => {
    const raw = readStatePath(state, path.split("."));
    const num = typeof raw === "number" ? raw : 0;
    if (formatter === "percent") return `${Math.round(num * 100)}%`;
    if (formatter === "number") return num.toLocaleString();
    return formatBytes(num);
  });
  out = out.replace(INLINE_BINDING, (_all, path: string) => {
    const raw = readStatePath(state, path.split("."));
    return raw === undefined ? "" : String(raw);
  });
  return out;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function emitAction(
  action: unknown,
  onEvent: PreviewProps["onEvent"],
  kind: PreviewEvent["kind"],
  state: unknown,
  value?: unknown,
): void {
  if (!onEvent) return;
  if (typeof action === "string") {
    onEvent({ kind, handler: action, value });
    return;
  }
  if (action && typeof action === "object" && "Command" in action) {
    const binding = action as { Command: string; Params?: Record<string, unknown> };
    const params: Record<string, unknown> = {};
    for (const [key, paramValue] of Object.entries(binding.Params ?? {})) {
      params[key] = resolveValue(paramValue, state);
    }
    onEvent({ kind, command: { command: binding.Command, params }, value });
  }
}

export function describeEvent(event: PreviewEvent): string {
  if (event.command) return `command '${event.command.command}' ${JSON.stringify(event.command.params ?? {})}`;
  if (event.handler) return `handler '${event.handler}'${event.value !== undefined ? ` value=${JSON.stringify(event.value)}` : ""}`;
  return event.kind;
}
