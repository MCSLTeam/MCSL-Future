/**
 * Open extensibility registry for Instance Creation Providers.
 * Built-in WPF-aligned providers register here; plugin-provided creators from
 * `mcsl.provider.list({ kind: "instance_creator" })` can register dynamically at runtime.
 */

export interface InstanceProviderSpec {
  id: string;
  category: "minecraft" | "terraria" | "other" | "tunnel" | "extension";
  labelEn: string;
  labelZh: string;
  descEn: string;
  descZh: string;
  needsJvm: boolean;
  isModLoader?: boolean;
  defaultCorePath: string;
  enabled: boolean;
  badge?: "soon" | "plugin";
}

const registry = new Map<string, InstanceProviderSpec>();

export function registerInstanceProvider(spec: InstanceProviderSpec): void {
  registry.set(spec.id, spec);
}

export function getInstanceProviders(category?: InstanceProviderSpec["category"]): InstanceProviderSpec[] {
  const all = Array.from(registry.values());
  return category ? all.filter((p) => p.category === category) : all;
}

export function getInstanceProvider(id: string): InstanceProviderSpec | undefined {
  return registry.get(id);
}

// Built-in WPF-aligned providers
const BUILTINS: InstanceProviderSpec[] = [
  {
    id: "mc_java",
    category: "minecraft",
    labelEn: "Minecraft Java (Universal)",
    labelZh: "Minecraft Java 版（通用 / Paper / Spigot / Purpur）",
    descEn: "Standard JAR-based Java Edition server core.",
    descZh: "基于 JAR 的通用 Java 版服务端核心。",
    needsJvm: true,
    defaultCorePath: "server.jar",
    enabled: true,
  },
  {
    id: "mc_forge",
    category: "minecraft",
    labelEn: "Minecraft Forge",
    labelZh: "Minecraft Forge 模组服",
    descEn: "Forge modded server installer or core JAR.",
    descZh: "Forge 模组服务端安装器或核心 JAR。",
    needsJvm: true,
    isModLoader: true,
    defaultCorePath: "server.jar",
    enabled: true,
  },
  {
    id: "mc_neoforge",
    category: "minecraft",
    labelEn: "Minecraft NeoForge",
    labelZh: "Minecraft NeoForge 模组服",
    descEn: "NeoForge modded server installer or core JAR.",
    descZh: "NeoForge 模组服务端安装器或核心 JAR。",
    needsJvm: true,
    isModLoader: true,
    defaultCorePath: "server.jar",
    enabled: true,
  },
  {
    id: "mc_fabric",
    category: "minecraft",
    labelEn: "Minecraft Fabric",
    labelZh: "Minecraft Fabric 模组服",
    descEn: "Lightweight Fabric loader server launcher JAR.",
    descZh: "轻量化 Fabric 加载器服务端。",
    needsJvm: true,
    isModLoader: true,
    defaultCorePath: "server.jar",
    enabled: true,
  },
  {
    id: "mc_quilt",
    category: "minecraft",
    labelEn: "Minecraft Quilt",
    labelZh: "Minecraft Quilt 模组服",
    descEn: "Quilt loader server launcher JAR.",
    descZh: "Quilt 加载器服务端。",
    needsJvm: true,
    isModLoader: true,
    defaultCorePath: "server.jar",
    enabled: true,
  },
  {
    id: "mc_bedrock",
    category: "minecraft",
    labelEn: "Minecraft Bedrock",
    labelZh: "Minecraft 基岩版 (BDS)",
    descEn: "Official Bedrock Dedicated Server archive.",
    descZh: "官方基岩版独立服务端压缩包。",
    needsJvm: false,
    defaultCorePath: "bedrock_server",
    enabled: true,
  },
  {
    id: "terraria",
    category: "terraria",
    labelEn: "Terraria Dedicated Server",
    labelZh: "Terraria 泰拉瑞亚服务端",
    descEn: "Terraria / TShock server archive and executable.",
    descZh: "Terraria 或 TShock 服务端程序包。",
    needsJvm: false,
    defaultCorePath: "TerrariaServer",
    enabled: true,
  },
  {
    id: "other",
    category: "other",
    labelEn: "Other Executable",
    labelZh: "其他通用可执行程序",
    descEn: "Any custom console command or binary process.",
    descZh: "任意自定义控制台命令或可执行进程。",
    needsJvm: false,
    defaultCorePath: "",
    enabled: true,
  },
];

for (const spec of BUILTINS) {
  registerInstanceProvider(spec);
}
