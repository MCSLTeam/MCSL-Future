import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  Cpu,
  Download,
  Gamepad2,
  Hammer,
  Package,
  Sparkles,
  Terminal,
} from "lucide-react";

import {
  Badge,
  Button,
  Card,
  Checkbox,
  Input,
  Label,
  ListBox,
  Select,
} from "@mcslteam/mcsl-ui-kit";

import type { RuntimeRecord } from "../api/types.ts";
import {
  getInstanceProvider,
  getInstanceProviders,
} from "../providers/instanceProviders.ts";
import { useMfpStore } from "../stores/mfpStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

type Category = "minecraft" | "terraria" | "other";

const AIKAR_FLAGS =
  "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:+AlwaysPreTouch -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 -XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1";

export function CreateInstancePage() {
  const navigate = useNavigate();
  const {
    locale,
    defaultAutoEula,
    defaultOfflineMode,
    useLoaderMirrors,
    t,
  } = useUiStore();
  const isZh = locale === "zh-CN";
  const { client, connState, refreshInstances } = useMfpStore();

  // WPF 3-stage flow: 1 = PreCreateInstance, 2 = PreCreateMinecraftInstance, 3 = Provider config
  const [stage, setStage] = useState<1 | 2 | 3>(1);
  const [category, setCategory] = useState<Category>("minecraft");
  const [subType, setSubType] = useState<string>("mc_java");
  const [name, setName] = useState("");
  const [corePath, setCorePath] = useState("server.jar");
  const [coreDownloadUrl, setCoreDownloadUrl] = useState("");
  const [mcVersion, setMcVersion] = useState("");
  const [loaderVersion, setLoaderVersion] = useState("");
  const [serverPort, setServerPort] = useState("25565");
  const [acceptEula, setAcceptEula] = useState(defaultAutoEula);
  const [offlineMode, setOfflineMode] = useState(defaultOfflineMode);
  const [runCommand, setRunCommand] = useState("");

  // JVM / Runtime settings
  const [runtimes, setRuntimes] = useState<RuntimeRecord[]>([]);
  const [selectedRuntimeId, setSelectedRuntimeId] = useState<string>("");
  const [newKind, setNewKind] = useState<"java" | "node" | "python" | "dotnet">("java");
  const [newVersion, setNewVersion] = useState("21");
  const [newPath, setNewPath] = useState("");
  const [minMem, setMinMem] = useState("1024M");
  const [maxMem, setMaxMem] = useState("4096M");
  const [useAikar, setUseAikar] = useState(true);
  const [customJvmArgs, setCustomJvmArgs] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadRuntimes() {
    if (!client) return;
    try {
      const res = await client.request<{ runtimes: RuntimeRecord[] }>("mcsl.runtime.list", {});
      setRuntimes(res.runtimes ?? []);
    } catch {
      // ignore if empty
    }
  }

  useEffect(() => {
    if (connState === "connected") void loadRuntimes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, connState]);

  async function handleDetect() {
    if (!client) return;
    const res = await client.request<{ detected: RuntimeRecord[] }>("mcsl.runtime.detect", {});
    if (res.detected?.length) {
      setNewKind(res.detected[0].kind);
      setNewPath(res.detected[0].executable_path);
    }
  }

  async function handleRegisterRuntime() {
    if (!client || !newPath.trim()) return;
    const res = await client.request<{ runtime: RuntimeRecord }>("mcsl.runtime.register", {
      kind: newKind,
      version: newVersion.trim() || "custom",
      executable_path: newPath.trim(),
    });
    setNewPath("");
    await loadRuntimes();
    setSelectedRuntimeId(res.runtime.id);
  }

  function selectCategory(cat: Category) {
    setCategory(cat);
    if (cat === "minecraft") {
      setStage(2);
    } else if (cat === "terraria") {
      setSubType("terraria");
      setCorePath("TerrariaServer");
      setStage(3);
    } else {
      setSubType("other");
      setCorePath("");
      setStage(3);
    }
  }

  function selectMinecraftSubType(st: string) {
    const spec = getInstanceProvider(st);
    setSubType(st);
    setCorePath(spec?.defaultCorePath ?? "server.jar");
    setStage(3);
  }

  async function handleCreate() {
    if (!client || !name.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const meta = getInstanceProvider(subType) ?? getInstanceProviders()[0];
      const res = await client.request<{ instance: { id: string } }>("mcsl.instance.create", {
        name: name.trim(),
      });
      const instId = res.instance.id;
      if (meta.needsJvm && selectedRuntimeId) {
        await client.request("mcsl.runtime.binding.set", {
          instance_id: instId,
          runtime_id: selectedRuntimeId,
        });
      }
      const jvmArgs = meta.needsJvm
        ? [
            minMem ? `-Xms${minMem}` : "",
            maxMem ? `-Xmx${maxMem}` : "",
            useAikar ? AIKAR_FLAGS : "",
            customJvmArgs.trim(),
          ]
            .filter(Boolean)
            .join(" ")
        : "";
      await client.request("mcsl.instance.settings.update", {
        instance_id: instId,
        settings: {
          type: subType,
          category,
          mc_version: mcVersion.trim() || null,
          loader_version: loaderVersion.trim() || null,
          core_path: corePath.trim() || null,
          jvm_args: jvmArgs || null,
          run_command: runCommand.trim() || null,
        },
      });
      if (coreDownloadUrl.trim()) {
        await client.request("mcsl.download.create", {
          url: coreDownloadUrl.trim(),
          destination: `downloads/${name.trim().replace(/[^a-zA-Z0-9._-]/g, "_")}_${corePath.trim() || "server.jar"}`,
        });
      }
      if (category === "minecraft") {
        if (acceptEula) {
          await client
            .request("mcsl.file.write", {
              path: `instances/${instId}/eula.txt`,
              content: "eula=true\n",
            })
            .catch(() => {});
        }
        const parsedPort = Number.parseInt(serverPort.trim(), 10);
        const propsLines: string[] = [];
        if (Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
          propsLines.push(`server-port=${parsedPort}`);
        }
        if (offlineMode) {
          propsLines.push("online-mode=false");
        }
        if (propsLines.length > 0) {
          await client
            .request("mcsl.file.write", {
              path: `instances/${instId}/server.properties`,
              content: `${propsLines.join("\n")}\n`,
            })
            .catch(() => {});
        }
      }
      await refreshInstances();
      navigate(`/instances/${instId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  const activeMeta = getInstanceProvider(subType) ?? getInstanceProviders()[0];
  const isModLoader = Boolean(activeMeta.isModLoader);
  const mcProviders = getInstanceProviders("minecraft");

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link to="/instances">
            <Button size="sm" variant="ghost">
              <ArrowLeft className="h-4 w-4" />
              {t("nav.instances")}
            </Button>
          </Link>
          <span className="text-xs text-[var(--muted)]">
            {stage === 1
              ? isZh
                ? "第 1 步 · 选择实例类型"
                : "Step 1 · Choose Category"
              : stage === 2
                ? isZh
                  ? "第 2 步 · 选择 Minecraft 核心类型"
                  : "Step 2 · Choose Minecraft Type"
                : isZh
                  ? `配置实例 · ${activeMeta.labelZh}`
                  : `Configure · ${activeMeta.labelEn}`}
          </span>
        </div>
        {stage > 1 && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setStage(stage === 3 && category === "minecraft" ? 2 : 1)}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {t("action.back")}
          </Button>
        )}
      </div>

      <motion.div
        key={`${stage}-${subType}`}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      >
        {/* Stage 1: WPF PreCreateInstance.xaml */}
        {stage === 1 && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => selectCategory("minecraft")}
              className="w-full text-left"
            >
              <Card className="flex-row items-center justify-between gap-4 p-5 transition-colors hover:border-[var(--brand-text)]">
                <div className="flex items-center gap-3.5">
                  <Gamepad2 className="h-6 w-6 text-[var(--brand-text)]" />
                  <div>
                    <div className="font-semibold">
                      {isZh ? "Minecraft 服务端" : "Minecraft Server"}
                    </div>
                    <div className="text-xs text-[var(--muted)]">
                      {isZh
                        ? "Java 通用版、Forge、NeoForge、Fabric、Quilt 与基岩版 (BDS)"
                        : "Java Edition, Forge, NeoForge, Fabric, Quilt, and Bedrock (BDS)"}
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-[var(--muted)]" />
              </Card>
            </button>

            <button
              type="button"
              onClick={() => selectCategory("terraria")}
              className="w-full text-left"
            >
              <Card className="flex-row items-center justify-between gap-4 p-5 transition-colors hover:border-[var(--brand-text)]">
                <div className="flex items-center gap-3.5">
                  <Hammer className="h-6 w-6 text-[var(--brand-text)]" />
                  <div>
                    <div className="font-semibold">
                      {isZh ? "Terraria 泰拉瑞亚服务端" : "Terraria Server"}
                    </div>
                    <div className="text-xs text-[var(--muted)]">
                      {isZh
                        ? "支持原版 TerrariaServer 或 TShock 压缩包"
                        : "Official TerrariaServer or TShock archive"}
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-[var(--muted)]" />
              </Card>
            </button>

            <button
              type="button"
              onClick={() => selectCategory("other")}
              className="w-full text-left"
            >
              <Card className="flex-row items-center justify-between gap-4 p-5 transition-colors hover:border-[var(--brand-text)]">
                <div className="flex items-center gap-3.5">
                  <Terminal className="h-6 w-6 text-[var(--brand-text)]" />
                  <div>
                    <div className="font-semibold">
                      {isZh ? "其他通用可执行程序" : "Other Executable"}
                    </div>
                    <div className="text-xs text-[var(--muted)]">
                      {isZh
                        ? "运行任意自定义控制台进程、脚本或二进制服务"
                        : "Run any custom console process, script, or binary service"}
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-[var(--muted)]" />
              </Card>
            </button>

            <Card className="flex-row items-center justify-between gap-4 p-5 opacity-60">
              <div className="flex items-center gap-3.5">
                <Boxes className="h-6 w-6 text-[var(--muted)]" />
                <div>
                  <div className="font-semibold">
                    {isZh ? "内网穿透 (FRPC / MEFrp / OpenFrp / LoCyanFrp)" : "Tunneling (FRPC / OpenFrp / MEFrp)"}
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    {isZh ? "规划中，将通过插件生态 Provider 接入" : "Planned via ecosystem provider plugins"}
                  </div>
                </div>
              </div>
              <Badge tone="neutral">{isZh ? "敬请期待" : "Soon"}</Badge>
            </Card>
          </div>
        )}

        {/* Stage 2: Extensible Minecraft Instance Providers */}
        {stage === 2 && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {mcProviders.map((info) => (
              <button
                key={info.id}
                type="button"
                disabled={!info.enabled}
                onClick={() => selectMinecraftSubType(info.id)}
                className="text-left disabled:opacity-60"
              >
                <Card className="h-full gap-2 p-5 transition-colors hover:border-[var(--brand-text)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{isZh ? info.labelZh : info.labelEn}</span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                  </div>
                  <p className="text-xs text-[var(--muted)]">
                    {isZh ? info.descZh : info.descEn}
                  </p>
                </Card>
              </button>
            ))}
            <Card className="col-span-full flex-row flex-wrap items-center justify-between gap-3 p-4 opacity-60">
              <span className="text-xs text-[var(--muted)]">
                {isZh
                  ? "代理端 (Velocity / BungeeCord / Waterfall / Geyser) 敬请期待"
                  : "Proxies (Velocity / BungeeCord / Waterfall / Geyser) coming soon"}
              </span>
              <Badge tone="neutral">{isZh ? "规划中" : "Planned"}</Badge>
            </Card>
          </div>
        )}

        {/* Stage 3: WPF Create*InstanceProvider.xaml */}
        {stage === 3 && (
          <div className="space-y-4">
            <Card className="space-y-4 p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Package className="h-4 w-4 text-[var(--brand-text)]" />
                {isZh ? "基本信息与核心" : "Basic Info & Core"}
              </h2>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">{t("create.name_label")}</Label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t("create.name_placeholder")}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">
                    {isZh ? "核心 / 压缩包 / 程序路径" : "Core / Archive / Executable Path"}
                  </Label>
                  <Input
                    value={corePath}
                    onChange={(e) => setCorePath(e.target.value)}
                    placeholder={activeMeta.needsJvm ? "server.jar" : "path/to/binary"}
                  />
                </div>
              </div>

              {(category === "minecraft" || isModLoader) && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-medium">
                        {isZh ? "游戏版本（可选）" : "Minecraft Version (optional)"}
                      </Label>
                      <Input
                        value={mcVersion}
                        onChange={(e) => setMcVersion(e.target.value)}
                        placeholder="1.21.4"
                      />
                    </div>
                    {isModLoader && (
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium">
                          {isZh ? "加载器版本（可选）" : "Loader Version (optional)"}
                        </Label>
                        <Input
                          value={loaderVersion}
                          onChange={(e) => setLoaderVersion(e.target.value)}
                          placeholder="latest"
                        />
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label className="text-xs font-medium">
                        {isZh ? "服务器端口" : "Server Port"}
                      </Label>
                      <Input
                        value={serverPort}
                        onChange={(e) => setServerPort(e.target.value)}
                        placeholder="25565"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[var(--muted)]">
                      {isZh ? "常用版本：" : "Quick versions:"}
                    </span>
                    {["1.21.4", "1.20.4", "1.19.4", "1.18.2", "1.16.5", "1.12.2"].map((ver) => (
                      <button
                        key={ver}
                        type="button"
                        onClick={() => setMcVersion(ver)}
                        className="rounded-md border border-[var(--border)] px-2 py-0.5 font-mono text-[11px] text-[var(--muted)] transition-colors hover:border-[var(--brand-text)] hover:text-[var(--brand-text)]"
                      >
                        {ver}
                      </button>
                    ))}
                  </div>
                  {category === "minecraft" && (
                    <div className="flex flex-wrap gap-5 pt-1">
                      <Checkbox isSelected={acceptEula} onChange={setAcceptEula}>
                        <Checkbox.Content className="flex items-center gap-2">
                          <Checkbox.Control>
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                          <Label className="text-xs">
                            {isZh
                              ? "创建时自动写入 eula=true（同意 Minecraft EULA）"
                              : "Automatically accept Minecraft EULA (write eula.txt)"}
                          </Label>
                        </Checkbox.Content>
                      </Checkbox>
                      <Checkbox isSelected={offlineMode} onChange={setOfflineMode}>
                        <Checkbox.Content className="flex items-center gap-2">
                          <Checkbox.Control>
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                          <Label className="text-xs">
                            {isZh
                              ? "默认关闭正版验证 (online-mode=false)"
                              : "Disable online-mode (offline / cracked server)"}
                          </Label>
                        </Checkbox.Content>
                      </Checkbox>
                    </div>
                  )}
                  {isModLoader && useLoaderMirrors && (
                    <p className="text-[11px] text-[var(--muted)]">
                      {isZh
                        ? "已开启加载器镜像加速偏好；可在「资源下载」页从 FastMirror / PolarsMirror / RainYun 直接下载核心至本实例。"
                        : "Mirror preference enabled: download cores directly to this instance from FastMirror / PolarsMirror / RainYun in Downloads."}
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <Label className="flex items-center gap-1.5 text-xs font-medium">
                  <Download className="h-3.5 w-3.5" />
                  {isZh
                    ? "核心下载 URL（可选，创建后自动加入节点下载队列）"
                    : "Core Download URL (optional, queued automatically on daemon)"}
                </Label>
                <div className="flex gap-2">
                  <Input
                    value={coreDownloadUrl}
                    onChange={(e) => setCoreDownloadUrl(e.target.value)}
                    placeholder="https://download.fastmirror.net/..."
                  />
                  <Link to="/downloads">
                    <Button size="sm" variant="secondary">
                      {isZh ? "去资源下载" : "Browse"}
                    </Button>
                  </Link>
                </div>
              </div>

              {!activeMeta.needsJvm && (
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">
                    {isZh ? "启动命令" : "Run Command"}
                  </Label>
                  <Input
                    value={runCommand}
                    onChange={(e) => setRunCommand(e.target.value)}
                    placeholder="./bedrock_server"
                  />
                </div>
              )}
            </Card>

            {activeMeta.needsJvm && (
              <>
                <Card className="space-y-4 p-5">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <Cpu className="h-4 w-4 text-[var(--brand-text)]" />
                    {isZh ? "Java 运行时 (JVM)" : "Java Runtime (JVM)"}
                  </h2>
                  <Select
                    selectedKey={selectedRuntimeId || "__none__"}
                    onSelectionChange={(key) =>
                      setSelectedRuntimeId(key === "__none__" || key === null ? "" : String(key))
                    }
                    fullWidth
                  >
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        <ListBox.Item id="__none__" textValue={t("create.runtime_none")}>
                          {t("create.runtime_none")}
                        </ListBox.Item>
                        {runtimes.map((rt) => (
                          <ListBox.Item
                            key={rt.id}
                            id={rt.id}
                            textValue={`${rt.kind} ${rt.version} — ${rt.executable_path}`}
                          >
                            {rt.kind} {rt.version} — {rt.executable_path}
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>

                  <div className="grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-3">
                    <Select
                      selectedKey={newKind}
                      fullWidth
                      onSelectionChange={(key) => {
                        if (key) setNewKind(String(key) as typeof newKind);
                      }}
                    >
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          <ListBox.Item id="java" textValue="Java">Java</ListBox.Item>
                          <ListBox.Item id="node" textValue="Node.js">Node.js</ListBox.Item>
                          <ListBox.Item id="python" textValue="Python">Python</ListBox.Item>
                          <ListBox.Item id="dotnet" textValue=".NET">.NET</ListBox.Item>
                        </ListBox>
                      </Select.Popover>
                    </Select>
                    <Input
                      value={newVersion}
                      onChange={(e) => setNewVersion(e.target.value)}
                      placeholder={t("create.runtime_version")}
                    />
                    <Input
                      value={newPath}
                      onChange={(e) => setNewPath(e.target.value)}
                      placeholder={t("create.runtime_path")}
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => void handleDetect()}
                      disabled={connState !== "connected"}
                    >
                      {t("action.detect")}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void handleRegisterRuntime()}
                      disabled={connState !== "connected" || !newPath.trim()}
                    >
                      {t("action.register")}
                    </Button>
                  </div>
                </Card>

                <Card className="space-y-4 p-5">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <Sparkles className="h-4 w-4 text-[var(--brand-text)]" />
                    {isZh ? "JVM 内存与启动参数助手" : "JVM Memory & Arguments Helper"}
                  </h2>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-medium">
                        {isZh ? "最小堆内存 (-Xms)" : "Min Heap (-Xms)"}
                      </Label>
                      <Input value={minMem} onChange={(e) => setMinMem(e.target.value)} placeholder="1024M" />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs font-medium">
                        {isZh ? "最大堆内存 (-Xmx)" : "Max Heap (-Xmx)"}
                      </Label>
                      <Input value={maxMem} onChange={(e) => setMaxMem(e.target.value)} placeholder="4096M" />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {["1024M", "2048M", "4096M", "6144M", "8192M"].map((mem) => (
                      <Button
                        key={mem}
                        size="sm"
                        variant={maxMem === mem ? "primary" : "ghost"}
                        onClick={() => setMaxMem(mem)}
                      >
                        {mem}
                      </Button>
                    ))}
                  </div>
                  <Checkbox isSelected={useAikar} onChange={setUseAikar}>
                    <Checkbox.Content className="flex items-center gap-2">
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <Label className="text-xs">
                        {isZh ? "启用 Aikar's G1GC 优化参数" : "Enable Aikar's G1GC Flags"}
                      </Label>
                    </Checkbox.Content>
                  </Checkbox>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">
                      {isZh ? "自定义 JVM 参数" : "Extra JVM Arguments"}
                    </Label>
                    <Input
                      value={customJvmArgs}
                      onChange={(e) => setCustomJvmArgs(e.target.value)}
                      placeholder="-Dfile.encoding=UTF-8"
                    />
                  </div>
                </Card>
              </>
            )}

            {error && <p className="text-sm text-rose-500">{error}</p>}

            <div className="flex items-center justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => setStage(category === "minecraft" ? 2 : 1)}
              >
                {t("action.back")}
              </Button>
              <Button
                variant="primary"
                onClick={() => void handleCreate()}
                disabled={connState !== "connected" || !name.trim() || submitting}
              >
                <Check className="h-4 w-4" />
                {t("create.submit")}
              </Button>
            </div>
          </div>
        )}
      </motion.div>
    </section>
  );
}
