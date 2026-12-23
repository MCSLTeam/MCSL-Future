/** Designer project state: the authoring sources for one extension. */

import type {
  MpxManifest,
  MpxManifestCommand,
  MpxManifestExtensionDependency,
  MpxManifestExtensionPoint,
  MpxManifestUpdatePolicy,
} from "./lib/mpx-validator.ts";

export interface DesignerResource {
  readonly name: string;
  readonly mime: "image/png" | "image/jpeg" | "image/webp";
  readonly bytes: Uint8Array;
}

export interface DesignerProject {
  readonly packageId: string;
  readonly version: string;
  readonly publisher: string;
  readonly displayName: string;
  readonly uiRuntimeVersion: string;
  readonly daemonApiVersion: string;
  readonly javascriptVersion: string;
  readonly uiAuthoringJson5: string;
  readonly themeJson5: string;
  readonly manifestJson5: string;
  readonly permissions: MpxManifest["permissions"];
  readonly extensionPoints: readonly MpxManifestExtensionPoint[];
  readonly commands: readonly MpxManifestCommand[];
  readonly dependencies: readonly MpxManifestExtensionDependency[];
  readonly updates?: MpxManifestUpdatePolicy;
  readonly resources: readonly DesignerResource[];
  readonly daemonPluginName?: string;
  readonly daemonPluginBytes?: Uint8Array;
  readonly previewStateJson: string;
}

export const DEFAULT_UI_JSON5 = `{
  schema: "mcsl.ui.v1",
  root: {
    type: "Card",
    props: {
      Title: "{state.title}",
      Description: "{state.subtitle}",
    },
    children: [
      {
        type: "View",
        props: { Direction: "Vertical", Gap: "Spacing.Md" },
        children: [
          {
            type: "Text",
            props: { Text: "Status: {state.status}", Variant: "Subtitle" },
          },
          {
            type: "View",
            props: { Direction: "Horizontal", Gap: "Spacing.Sm", Align: "Center" },
            children: [
              {
                type: "Button",
                props: {
                  Text: "Refresh",
                  OnClick: { Command: "refresh", Params: { mode: "{state.mode}" } },
                },
              },
              { type: "ToggleSwitch", props: { IsOn: "{state.autoRefresh}", OnChanged: "setAutoRefresh" } },
              { type: "Text", props: { Text: "Auto refresh", Variant: "Label" } },
            ],
          },
          {
            type: "Select",
            props: {
              Value: "{state.mode}",
              OnChanged: "setMode",
              Options: [
                { Value: "safe", Text: "Safe" },
                { Value: "fast", Text: "Fast" },
              ],
            },
          },
          {
            type: "Tabs",
            props: {
              Value: "overview",
              Items: [
                {
                  Value: "overview",
                  Text: "Overview",
                  Children: [
                    { type: "Text", props: { Text: "CPU {format.percent(state.metrics.cpu)}" } },
                    { type: "Text", props: { Text: "Memory {format.bytes(state.metrics.memory)}" } },
                  ],
                },
                {
                  Value: "events",
                  Text: "Events",
                  Children: [{ type: "Text", props: { Text: "{state.lastEvent}" } }],
                },
              ],
            },
          },
        ],
      },
    ],
  },
}
`;

export const DEFAULT_THEME_JSON5 = `{
  schema: "mcsl.theme.v1",
  colors: {
    accent: "#10b981",
    background: "#09090b",
    surface: "#18181b",
    textPrimary: "#fafafa",
    textMuted: "#a1a1aa",
    success: "#22c55e",
    warning: "#f59e0b",
    danger: "#ef4444",
  },
  spacing: {
    xs: 2,
    sm: 4,
    md: 8,
    lg: 16,
    xl: 24,
  },
}
`;

export const DEFAULT_MANIFEST_JSON5 = `{
  schema: "https://mcsl-team.github.io/schemas/mcsl-extension-1.0.schema.json",
  package: {
    id: "{PACKAGE_ID}",
    version: "{VERSION}",
    publisher: "{PUBLISHER}",
    displayName: "{DISPLAY_NAME}",
  },
  runtime: {
    ui: "[1.0.0,2.0.0)",
    daemonApi: "[1.0.0,2.0.0)",
  },
  permissions: {
    host: ["ui.state"],
    events: [],
    network: [],
  },
  extensionPoints: [],
  commands: [],
  integrity: { algorithm: "sha256", signed: false },
}
`;

export const DEFAULT_PREVIEW_STATE = `{
  "title": "Instance Health Preview",
  "subtitle": "Designer preview — the mock state drives the UI",
  "status": "Ready",
  "autoRefresh": false,
  "mode": "safe",
  "lastEvent": "No event yet.",
  "metrics": { "cpu": 0.27, "memory": 524288000 }
}`;

export function defaultProject(): DesignerProject {
  return {
    packageId: "community.example.status-panel",
    version: "0.1.0",
    publisher: "community.example",
    displayName: "Status Panel",
    uiRuntimeVersion: "[1.0.0,2.0.0)",
    daemonApiVersion: "[1.0.0,2.0.0)",
    javascriptVersion: "",
    uiAuthoringJson5: DEFAULT_UI_JSON5,
    themeJson5: DEFAULT_THEME_JSON5,
    manifestJson5: DEFAULT_MANIFEST_JSON5,
    permissions: {
      host: ["ui.state", "daemon.instance.query"],
      events: [],
      network: [],
      storage: { privateBytes: 1024 },
    },
    extensionPoints: [{ kind: "command", id: "command.daemon", target: "daemon" }],
    commands: [
      { id: "refresh", title: "Refresh", description: "Refreshes the status panel.", target: "daemon" },
    ],
    dependencies: [],
    updates: { channel: "stable", strategy: "manual" },
    resources: [],
    // Daemon-backed commands require a daemon bundle; the designer ships a
    // placeholder bundle so the default project builds + validates green.
    daemonPluginName: "placeholder-bundle.zip",
    daemonPluginBytes: new TextEncoder().encode("designer placeholder daemon bundle"),
    previewStateJson: DEFAULT_PREVIEW_STATE,
  };
}
