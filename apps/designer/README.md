# MCSL Plugin Designer

Browser-based **developer tooling** for MCSL Future extensions: author the
manifest, UI schema and theme, preview them live, then build a valid `.mpx`
package — all offline, no backend required.

| Product | Role |
| --- | --- |
| `MCSL-Plugin-Registry` | **Public API** — hosts, validates and serves `.mpx` packages. |
| `MCSL-Plugin-Market` | **User site** — browse/install + publisher portal. |
| `MCSL-Plugin-Designer` | **Developer tooling** — author, preview, build, validate. |

## What it does

- **Manifest** — structured editor for package id/version/publisher,
  runtime compatibility ranges, host + event permissions, extension points
  and daemon commands, with live validation.
- **UI Schema** — author `mcsl.ui.v1` in JSON5 with live validation,
  normalized runtime JSON output, and a live preview renderer driven by a
  mock state. `{state.x}` and `{format.*(state.x)}` bindings resolve;
  OnClick/OnChanged emit handlers or command-binding events.
- **Theme** — author `mcsl.theme.v1` design tokens in JSON5, see the
  compiled tokens, generated CSS variables and a token preview.
- **Build** — attach resources (png/jpeg/webp) and an optional daemon
  bundle zip, build the `.mpx` (JSON5 → normalized runtime JSON, manifest
  generation, SHA-256 payload digests), then re-validate the result with
  the **same offline client validator** the WPF/Web clients use. Download
  the package when it passes.
- **Load** — open any existing `.mpx`, validate it, inspect the manifest,
  payloads and UI, and open it in the editors to continue working.

The project auto-saves to `localStorage` between sessions.

## Quickstart

```bash
pnpm install
pnpm dev        # http://localhost:5174
pnpm test       # vitest: build→validate round-trip, schema/theme compile
pnpm build      # tsc --noEmit && vite build
```

## How the build works

```text
manifest fields + UI JSON5 + theme JSON5 + resources + daemon bundle
        │
        ▼
buildMpxPackageFromSources (lib/package-builder.ts)
  - JSON5  → normalized runtime client/ui.json
  - theme  → normalized client/theme.json
  - manifest.json with per-payload SHA-256
        │
        ▼
        .mpx  (zip)
        │
        ▼
validateMpxPackage (lib/mpx-validator.ts)   ← same validator as the clients
  - zip safety, schema conformance, declared/hash checks, command bindings
```

## Vendored libraries

`src/lib/` is vendored from the Web client's
`features/plugins/ui-runtime` so the designer always behaves like the real
runtime:

- `mpx-validator.ts` — package validation (zip safety, hashes, schema)
- `package-builder.ts` — authoring → `.mpx` build
- `schema.ts` — UI schema parse/normalize/compile (JSON5 → runtime)
- `theme-runtime.ts` — theme parse/normalize/compile + CSS variables
- `crypto.ts`, `host-constants.ts`, `design-tokens.ts` — small helpers

> Note: while porting, a latent bug was found and fixed in `schema.ts`
> (`normalizeTabsItems` discarded the normalized Tabs children, which made
> the package validator crash when walking Tabs children). The fix was
> mirrored to the Web repo's source file.

## Publishing the result

Build the `.mpx`, then:

1. Sign in on the [MCSL Plugin Market](../MCSL-Plugin-Market) and link a
   registry publisher.
2. Upload the package on the **Publish** page — it is validated again by
   the registry before hosting.
