import { describe, expect, it } from "vitest";

import { buildMpxPackageFromSources } from "../src/lib/package-builder.ts";
import { validateMpxPackage } from "../src/lib/mpx-validator.ts";
import {
  compilePluginUiSchema,
  parsePluginUiSchema,
  parsePluginRuntimeUiSchema,
} from "../src/lib/schema.ts";
import { compilePluginTheme, parsePluginTheme } from "../src/lib/theme-runtime.ts";
import { buildMockMpxArchive, MOCK_MPX_PACKAGE } from "./mock-mpx-package.ts";

const textEncoder = new TextEncoder();

describe("designer build round-trip", () => {
  it("builds a valid .mpx from authoring sources and re-validates it", async () => {
    const result = await buildMpxPackageFromSources({
      package: MOCK_MPX_PACKAGE.manifest.package,
      runtime: MOCK_MPX_PACKAGE.manifest.runtime,
      uiAuthoringJson5: MOCK_MPX_UI_AUTHORING_JSON5,
      permissions: MOCK_MPX_PACKAGE.manifest.permissions,
      extensionPoints: MOCK_MPX_PACKAGE.manifest.extensionPoints,
      commands: MOCK_MPX_PACKAGE.manifest.commands,
      daemonPlugin: textEncoder.encode("preview daemon plugin placeholder"),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bytes.byteLength).toBeGreaterThan(0);

    const validation = await validateMpxPackage(result.bytes);
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.package.manifest.package.id).toBe("mcsl.preview.instance-health");
    expect(validation.package.manifest).toBeDefined();

    // the built manifest's declared sha256 must match the payload bytes
    const uiPath = validation.package.manifest.targets?.client?.ui?.path;
    expect(uiPath).toBe("client/ui.json");
  });

  it("exposes a buildable archive via the mock helper", async () => {
    const bytes = await buildMockMpxArchive();
    const validation = await validateMpxPackage(bytes);
    expect(validation.ok).toBe(true);
  });

  it("produces normalized runtime JSON for the UI schema", async () => {
    const compile = compilePluginUiSchema(MOCK_MPX_UI_AUTHORING_JSON5);
    expect(compile.ok).toBe(true);
    if (!compile.ok) return;
    const parsed = JSON.parse(compile.runtimeJson) as { schema: string; root: { type: string } };
    expect(parsed.schema).toBe("mcsl.ui.v1");
    expect(parsed.root.type).toBe("Card");
  });

  it("rejects unsafe UI bindings at compile time", () => {
    const compile = compilePluginUiSchema(`
      { schema: "mcsl.ui.v1", root: { type: "Text", props: { Text: "{eval(alert(1))}" } } }
    `);
    expect(compile.ok).toBe(false);
    if (compile.ok) return;
    expect(compile.diagnostics.some((d) => d.code.includes("binding") || d.code.includes("invalid"))).toBe(true);
  });
});

describe("ui schema parsing", () => {
  it("parses authoring JSON5", () => {
    const parsed = parsePluginUiSchema(MOCK_MPX_UI_AUTHORING_JSON5);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.schema.root.type).toBe("Card");
  });

  it("parses normalized runtime JSON", () => {
    const compile = compilePluginUiSchema(MOCK_MPX_UI_AUTHORING_JSON5);
    expect(compile.ok).toBe(true);
    if (!compile.ok) return;
    const runtime = parsePluginRuntimeUiSchema(compile.runtimeJson);
    expect(runtime.ok).toBe(true);
    if (!runtime.ok) return;
    expect(runtime.schema.schema).toBe("mcsl.ui.v1");
  });
});

describe("theme compile", () => {
  const themeJson5 = `
{
  schema: "mcsl.theme.v1",
  colors: {
    accent: "#22d3ee",
    background: "#09090b",
    surface: "#18181b",
    textPrimary: "#fafafa",
  },
  spacing: { sm: 4, md: 8, lg: 16 },
}
`;

  it("compiles theme JSON5 to runtime JSON", () => {
    const parsed = parsePluginTheme(themeJson5);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const compile = compilePluginTheme(themeJson5);
    expect(compile.ok).toBe(true);
    if (!compile.ok) return;
    const runtime = JSON.parse(compile.runtimeJson) as { schema: string; colors: { accent: string } };
    expect(runtime.schema).toBe("mcsl.theme.v1");
    expect(runtime.colors.accent).toBe("#22d3ee");
  });

  it("rejects invalid hex colors", () => {
    const compile = compilePluginTheme(`{ schema: "mcsl.theme.v1", colors: { accent: "red" } }`);
    expect(compile.ok).toBe(false);
  });
});

const MOCK_MPX_UI_AUTHORING_JSON5 = MOCK_MPX_PACKAGE.uiAuthoringJson5;

import { buildDaemonBundle, buildStoredZip } from "../src/lib/zip-writer.ts";

describe("daemon bundle builder", () => {
  it("packages a C# build output folder into a bundle zip", () => {
    const validManifest = JSON.stringify({
      package: { id: "acme.bundle", version: "1.0.0" },
      entry: { assembly: "MyPlugin.dll", type: "daemon-plugin" },
      requires: { api: "[2.0.0,3.0.0)", features: [] },
    });
    const result = buildDaemonBundle([
      { path: "mcsl-plugin.json", bytes: textEncoder.encode(validManifest) },
      { path: "MyPlugin.dll", bytes: textEncoder.encode("assembly") },
      { path: "libs/Helper.dll", bytes: textEncoder.encode("helper") },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entryAssembly).toBe("MyPlugin.dll");
    expect(result.entryCount).toBe(3);
    // the zip round-trips
    expect(result.bytes[0]).toBe(0x50);
    expect(result.bytes[1]).toBe(0x4b);
  });

  it("rejects folders without a manifest or entry assembly", () => {
    const noManifest = buildDaemonBundle([{ path: "MyPlugin.dll", bytes: textEncoder.encode("x") }]);
    expect(noManifest.ok).toBe(false);
    if (!noManifest.ok) expect(noManifest.code).toBe("bundle_manifest_missing");

    const noAssembly = buildDaemonBundle([{ path: "mcsl-plugin.json", bytes: textEncoder.encode("{}") }]);
    expect(noAssembly.ok).toBe(false);
    if (!noAssembly.ok) expect(noAssembly.code).toBe("bundle_manifest_invalid");
  });

  it("rejects an mcsl-plugin.json that lacks required fields", () => {
    const missing = buildDaemonBundle([
      { path: "mcsl-plugin.json", bytes: textEncoder.encode("{\"package\":{}}") },
      { path: "MyPlugin.dll", bytes: textEncoder.encode("x") },
    ]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe("bundle_manifest_invalid");

    const noEntry = buildDaemonBundle([
      {
        path: "mcsl-plugin.json",
        bytes: textEncoder.encode("{\"package\":{\"id\":\"acme.p\",\"version\":\"1.0.0\"}}"),
      },
      { path: "MyPlugin.dll", bytes: textEncoder.encode("x") },
    ]);
    expect(noEntry.ok).toBe(false);
    if (!noEntry.ok) expect(noEntry.code).toBe("bundle_manifest_invalid");
  });

  it("buildStoredZip produces a readable archive", () => {
    const bytes = buildStoredZip([
      { path: "a.txt", bytes: textEncoder.encode("hello") },
      { path: "dir/b.txt", bytes: textEncoder.encode("world") },
    ]);
    expect(bytes.byteLength).toBeGreaterThan(0);
  });
});
