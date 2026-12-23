/**
 * Open extensibility adapter & registry for Resource Download Providers.
 * Built-in WPF mirrors (`FastMirror`, `MCSLSync`, `MSLAPI`, `PolarsMirror`) proxy through
 * `/api/client/mirrors/{provider}/...` to avoid browser CORS blocks; plugin providers can
 * register custom adapters at runtime without modifying `DownloadsPage`.
 */

import { useAuthStore } from "../stores/authStore.ts";
import {
  compareBuildLabelsDesc,
  sequenceMcVersions,
} from "../utils/mcVersion.ts";

export interface CoreSummary {
  id: string;
  name: string;
  tag?: string;
  description?: string;
  homepage?: string;
  recommended?: boolean;
  versions?: string[];
}

export interface BuildSummary {
  id: string;
  label: string;
  mcVersion?: string;
  filename: string;
  sha1?: string;
  sha256?: string;
  downloadUrl?: string;
}

export interface DownloadProviderAdapter {
  id: string;
  displayName: string;
  descriptionEn: string;
  descriptionZh: string;
  fetchCores: () => Promise<CoreSummary[]>;
  fetchDescription?: (core: CoreSummary) => Promise<string | undefined>;
  fetchVersions?: (core: CoreSummary) => Promise<string[]>;
  fetchBuilds: (core: CoreSummary, mcVersion?: string) => Promise<BuildSummary[]>;
  resolveDownloadUrl?: (core: CoreSummary, build: BuildSummary, mcVersion?: string) => Promise<string>;
}

/**
 * Port of WPF `MSLAPI.SerializeCoreName` with graceful title-case fallback
 * for newer server types instead of returning `"Unknown"`.
 */
const MSL_CORE_NAMES: Readonly<Record<string, string>> = {
  paper: "Paper",
  purpur: "Purpur",
  leaf: "Leaf",
  leaves: "Leaves",
  divinemc: "DivineMC",
  canvas: "Canvas",
  lophine: "Lophine",
  spigot: "Spigot",
  arclight: "Arclight",
  "arclight-forge": "ArclightForge",
  "arclight-fabric": "ArclightFabric",
  "arclight-neoforge": "ArclightNeoForge",
  spongevanilla: "SpongeVanilla",
  youer: "Youer",
  mohist: "Mohist",
  catserver: "CatServer",
  banner: "Banner",
  silkard: "Silkard",
  spongeforge: "SpongeForge",
  forge: "Forge",
  neoforge: "NeoForge",
  fabric: "Fabric",
  bukkit: "Bukkit",
  vanilla: "Vanilla",
  "vanilla-snapshot": "Vanilla Snapshot",
  folia: "Folia",
  lightfall: "Lightfall",
  pufferfish: "Pufferfish",
  pufferfish_purpur: "Pufferfish(Purpur)",
  pufferfishplus: "Pufferfish+",
  pufferfishplus_purpur: "Pufferfish+(Purpur)",
  travertine: "Travertine",
  bungeecord: "BungeeCord",
  velocity: "Velocity",
  nukkitx: "NukkitX",
  quilt: "Quilt",
};

export function serializeMslCoreName(core: string): string {
  const mapped = MSL_CORE_NAMES[core];
  if (mapped) return mapped;
  return core
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

async function mirrorGet<T>(path: string): Promise<T> {
  const res = await fetch(`/api/client/mirrors/${path}`, {
    credentials: "same-origin",
    headers: useAuthStore.getState().authHeaders(),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

const registry = new Map<string, DownloadProviderAdapter>();

export function registerDownloadProvider(adapter: DownloadProviderAdapter): void {
  registry.set(adapter.id, adapter);
}

export function getDownloadProviders(): DownloadProviderAdapter[] {
  return Array.from(registry.values());
}

export function getDownloadProvider(id: string): DownloadProviderAdapter | undefined {
  return registry.get(id);
}

// 1. FastMirror (WPF FastMirror.cs)
registerDownloadProvider({
  id: "fastmirror",
  displayName: "FastMirror",
  descriptionEn: "FastMirror v3 Minecraft core mirror with SHA-1 checksums.",
  descriptionZh: "FastMirror v3 无极镜像核心源（含 SHA-1 校验）。",
  fetchCores: async () => {
    const json = await mirrorGet<{
      data?: Array<{
        name: string;
        tag?: string;
        homepage?: string;
        recommend?: boolean;
        mc_versions?: string[];
      }>;
    }>("fastmirror");
    return (json.data ?? []).map((item) => ({
      id: item.name,
      name: item.name,
      tag: item.tag,
      homepage: item.homepage,
      recommended: item.recommend,
      versions: sequenceMcVersions(item.mc_versions ?? []),
    }));
  },
  fetchBuilds: async (core, mcVersion) => {
    const ver = mcVersion ?? core.versions?.[0];
    if (!ver) return [];
    const json = await mirrorGet<{
      data?: {
        builds?: Array<{
          name: string;
          mc_version: string;
          core_version: string;
          sha1?: string;
        }>;
      };
    }>(`fastmirror/${encodeURIComponent(core.id)}/${encodeURIComponent(ver)}`);
    return (json.data?.builds ?? [])
      .map((b) => ({
        id: `${b.name}-${b.core_version}`,
        label: `${b.name} ${b.core_version}`,
        mcVersion: b.mc_version,
        filename: `${b.name}-${b.mc_version}-${b.core_version}.jar`,
        sha1: b.sha1,
        downloadUrl: `https://download.fastmirror.net/download/${encodeURIComponent(b.name)}/${encodeURIComponent(b.mc_version)}/${encodeURIComponent(b.core_version)}`,
      }))
      .sort((a, b) => compareBuildLabelsDesc(a.label, b.label));
  },
});

// 2. MCSLSync (WPF MCSLSync.cs)
registerDownloadProvider({
  id: "mcslsync",
  displayName: "MCSLSync",
  descriptionEn: "Official MCSLTeam synchronized Minecraft server core mirror.",
  descriptionZh: "MCSLTeam 官方同步核心镜像源。",
  fetchCores: async () => {
    const json = await mirrorGet<{ data?: string[] }>("mcslsync");
    return (json.data ?? []).map((name) => ({ id: name, name }));
  },
  fetchVersions: async (core) => {
    const json = await mirrorGet<{ data?: { versions?: string[] } }>(
      `mcslsync/${encodeURIComponent(core.id)}`,
    );
    return sequenceMcVersions(json.data?.versions ?? []);
  },
  fetchBuilds: async (core, mcVersion) => {
    if (!mcVersion) return [];
    const json = await mirrorGet<{ data?: { builds?: string[] } }>(
      `mcslsync/${encodeURIComponent(core.id)}/${encodeURIComponent(mcVersion)}`,
    );
    return (json.data?.builds ?? [])
      .map((build) => ({
        id: build,
        label: `${core.name} ${mcVersion} (${build})`,
        mcVersion,
        filename: `${core.name}-${mcVersion}-${build}.jar`,
      }))
      .sort((a, b) => compareBuildLabelsDesc(a.id, b.id));
  },
  resolveDownloadUrl: async (core, build, mcVersion) => {
    if (!mcVersion) throw new Error("Minecraft version required");
    const json = await mirrorGet<{
      data?: { build?: { download_url?: string }; download_url?: string; url?: string };
    }>(
      `mcslsync/${encodeURIComponent(core.id)}/${encodeURIComponent(mcVersion)}/${encodeURIComponent(build.id)}`,
    );
    const url = json.data?.build?.download_url ?? json.data?.download_url ?? json.data?.url;
    if (!url) throw new Error("Download URL unavailable from MCSLSync");
    return url;
  },
});

// 3. MSLAPI (WPF MSLAPI.cs)
registerDownloadProvider({
  id: "mslapi",
  displayName: "MSLAPI",
  descriptionEn: "MSL v3 API server type and version browser.",
  descriptionZh: "MSL v3 服务端核心与版本镜像源。",
  fetchCores: async () => {
    const json = await mirrorGet<{ data?: { types?: string[] } }>("mslapi");
    return (json.data?.types ?? []).map((raw) => ({
      id: raw,
      name: serializeMslCoreName(raw),
    }));
  },
  fetchDescription: async (core) => {
    const json = await mirrorGet<{ data?: { description?: string } }>(
      `mslapi/desc/${encodeURIComponent(core.id)}`,
    ).catch(() => null);
    return json?.data?.description;
  },
  fetchVersions: async (core) => {
    const json = await mirrorGet<{ data?: { versionList?: string[] } }>(
      `mslapi/${encodeURIComponent(core.id)}`,
    );
    return sequenceMcVersions(json.data?.versionList ?? []);
  },
  fetchBuilds: async (core, mcVersion) => {
    if (!mcVersion) return [];
    const json = await mirrorGet<{ data?: { url?: string; sha256?: string } }>(
      `mslapi/${encodeURIComponent(core.id)}/${encodeURIComponent(mcVersion)}`,
    ).catch(() => null);
    return [
      {
        id: mcVersion,
        label: `${core.name} ${mcVersion}`,
        mcVersion,
        filename: `${core.id}-${mcVersion}.jar`,
        sha256: json?.data?.sha256,
        downloadUrl: json?.data?.url,
      },
    ];
  },
  resolveDownloadUrl: async (core, _build, mcVersion) => {
    if (!mcVersion) throw new Error("Minecraft version required");
    const json = await mirrorGet<{ data?: { url?: string } }>(
      `mslapi/${encodeURIComponent(core.id)}/${encodeURIComponent(mcVersion)}`,
    );
    if (!json.data?.url) throw new Error("Download URL unavailable from MSLAPI");
    return json.data.url;
  },
});

// 4. PolarsMirror (WPF PolarsMirror.cs)
registerDownloadProvider({
  id: "polars",
  displayName: "PolarsMirror",
  descriptionEn: "Polars Mirror Minecraft core collection.",
  descriptionZh: "PolarsMirror 镜像核心列表。",
  fetchCores: async () => {
    const list = await mirrorGet<
      Array<{ id: number; name: string; description?: string }>
    >("polars");
    return (Array.isArray(list) ? list : []).map((item) => ({
      id: String(item.id),
      name: item.name,
      description: item.description,
    }));
  },
  fetchBuilds: async (core) => {
    const list = await mirrorGet<
      Array<{ name: string; downloadUrl: string }>
    >(`polars/${encodeURIComponent(core.id)}`);
    return (Array.isArray(list) ? list : [])
      .map((item) => ({
        id: item.name,
        label: item.name,
        filename: item.name,
        downloadUrl: item.downloadUrl,
      }))
      .sort((a, b) => compareBuildLabelsDesc(a.label, b.label));
  },
});

// 5. RainYun (WPF RainYunProvider.xaml.cs / AList.cs)
// Uses current RainYun AList path `/minecraft` (WPF previously referenced `/服务端合集` which now returns 500).
registerDownloadProvider({
  id: "rainyun",
  displayName: "RainYun",
  descriptionEn: "RainYun AList mirror with Minecraft cores, Terraria, PalWorld, and more.",
  descriptionZh: "雨云 AList 镜像源（含 Minecraft 核心、Terraria、PalWorld 等服务端）。",
  fetchCores: async () => {
    const json = await mirrorGet<{
      code?: number;
      message?: string;
      data?: { content?: Array<{ name: string; is_dir?: boolean }> };
    }>("rainyun");
    if (json.code && json.code !== 200) {
      throw new Error(json.message ?? `RainYun error ${json.code}`);
    }
    return (json.data?.content ?? [])
      .filter((item) => item.is_dir !== false)
      .map((item) => ({
        id: item.name,
        name: item.name,
      }));
  },
  fetchBuilds: async (core) => {
    const json = await mirrorGet<{
      code?: number;
      message?: string;
      data?: { content?: Array<{ name: string; size?: number; is_dir?: boolean }> };
    }>(`rainyun/${encodeURIComponent(core.id)}`);
    if (json.code && json.code !== 200) {
      throw new Error(json.message ?? `RainYun error ${json.code}`);
    }
    return (json.data?.content ?? [])
      .filter((item) => item.is_dir === false)
      .map((item) => {
        const mb =
          typeof item.size === "number" && item.size > 0
            ? ` (${(item.size / 1024 / 1024).toFixed(1)} MB)`
            : "";
        return {
          id: item.name,
          label: `${item.name}${mb}`,
          filename: item.name,
        };
      })
      .sort((a, b) => compareBuildLabelsDesc(a.id, b.id));
  },
  resolveDownloadUrl: async (core, build) => {
    const json = await mirrorGet<{
      code?: number;
      message?: string;
      data?: { raw_url?: string };
    }>(`rainyun/get/${encodeURIComponent(core.id)}/${encodeURIComponent(build.id)}`);
    if (json.code && json.code !== 200) {
      throw new Error(json.message ?? `RainYun error ${json.code}`);
    }
    const url = json.data?.raw_url;
    if (!url) throw new Error("Download URL unavailable from RainYun");
    return url;
  },
});
