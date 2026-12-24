import { Suspense, lazy, useEffect, useState } from "react";
import { Save, Search, SlidersHorizontal, Sparkles } from "lucide-react";

import type { TranslationKey } from "@mcslteam/mcsl-locales";
import type { MfpClient } from "@mcslteam/mcsl-protocol-ts";
import { Button, Card, Checkbox, Input, Label } from "@mcslteam/mcsl-ui-kit";

import type { RuntimeRecord } from "../../api/types.ts";
import { useAuthStore } from "../../stores/authStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import type { InstanceSettingsMeta } from "../../utils/instanceStart.ts";

const CodeEditor = lazy(() => import("../../components/CodeEditor.tsx"));

const AIKAR_FLAGS =
  "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:+AlwaysPreTouch -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 -XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1";

function parseProps(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1);
  }
  return out;
}

function mergeProps(raw: string, updates: Record<string, string>): string {
  const remaining = new Map(Object.entries(updates));
  const lines = raw.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      if (remaining.has(k)) {
        const val = remaining.get(k)!;
        remaining.delete(k);
        return `${k}=${val}`;
      }
    }
    return line;
  });
  for (const [k, v] of remaining.entries()) {
    lines.push(`${k}=${v}`);
  }
  return lines.join("\n").replace(/\n*$/, "\n");
}

interface SettingsTabProps {
  t: (key: TranslationKey) => string;
  client?: MfpClient | null;
  nodeId?: string | null;
  instanceId?: string;
  instanceName?: string;
  meta: InstanceSettingsMeta;
  rawJson: string;
  savedNotice: string | null;
  onRenamed?: () => void;
  onSaveMeta: (next: InstanceSettingsMeta) => void;
  onSaveRawJson: (raw: string) => void;
}

/**
 * User-friendly WPF `InstanceSettingsPage.xaml` equivalent.
 * Includes Instance Rename, Scan Java at Daemon, JVM/Aikar presets, `server.properties` quick editor, and collapsed raw JSON.
 */
export function SettingsTab({
  t,
  client,
  nodeId,
  instanceId,
  instanceName,
  meta,
  rawJson,
  savedNotice,
  onRenamed,
  onSaveMeta,
  onSaveRawJson,
}: SettingsTabProps) {
  const isZh = useUiStore((s) => s.locale) === "zh-CN";
  const token = useAuthStore((s) => s.token);
  const [nameInput, setNameInput] = useState(instanceName ?? "");
  const [renameNotice, setRenameNotice] = useState<string | null>(null);
  const [detectedJava, setDetectedJava] = useState<RuntimeRecord[]>([]);
  const [scanningJava, setScanningJava] = useState(false);
  const [program, setProgram] = useState(meta.program ?? "");
  const [corePath, setCorePath] = useState(meta.core_path ?? "");
  const [mcVersion, setMcVersion] = useState(meta.mc_version ?? "");
  const [loaderVersion, setLoaderVersion] = useState(meta.loader_version ?? "");
  const [jvmArgs, setJvmArgs] = useState(meta.jvm_args ?? "");
  const [cwd, setCwd] = useState(meta.cwd ?? "");
  const [runCommand, setRunCommand] = useState(meta.run_command ?? "");
  const [advancedJson, setAdvancedJson] = useState(rawJson);

  // server.properties quick editor
  const [propsRaw, setPropsRaw] = useState("");
  const [propsLoaded, setPropsLoaded] = useState(false);
  const [propsSaving, setPropsSaving] = useState(false);
  const [propsNotice, setPropsNotice] = useState<string | null>(null);
  const [propMotd, setPropMotd] = useState("");
  const [propPort, setPropPort] = useState("25565");
  const [propMaxPlayers, setPropMaxPlayers] = useState("20");
  const [propGamemode, setPropGamemode] = useState("survival");
  const [propDifficulty, setPropDifficulty] = useState("easy");
  const [propViewDistance, setPropViewDistance] = useState("10");
  const [propOnlineMode, setPropOnlineMode] = useState(true);
  const [propPvp, setPropPvp] = useState(true);
  const [propWhitelist, setPropWhitelist] = useState(false);

  useEffect(() => {
    setProgram(meta.program ?? "");
    setCorePath(meta.core_path ?? "");
    setMcVersion(meta.mc_version ?? "");
    setLoaderVersion(meta.loader_version ?? "");
    setJvmArgs(meta.jvm_args ?? "");
    setCwd(meta.cwd ?? "");
    setRunCommand(meta.run_command ?? "");
  }, [meta]);

  useEffect(() => {
    setNameInput(instanceName ?? "");
  }, [instanceName]);

  useEffect(() => {
    setAdvancedJson(rawJson);
  }, [rawJson]);

  async function handleRename() {
    if (!nodeId || !instanceId || !nameInput.trim()) return;
    const res = await fetch(`/api/client/daemon/${nodeId}/instances/${instanceId}/rename`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ name: nameInput.trim() }),
    });
    if (res.ok) {
      setRenameNotice(t("action.saved"));
      onRenamed?.();
      window.setTimeout(() => setRenameNotice(null), 1800);
    }
  }

  async function handleScanJava() {
    if (!client) return;
    setScanningJava(true);
    try {
      const res = await client.request<{ detected?: RuntimeRecord[] }>("mcsl.runtime.detect", {});
      setDetectedJava((res.detected ?? []).filter((r) => r.kind === "java"));
    } finally {
      setScanningJava(false);
    }
  }

  useEffect(() => {
    if (!client || !instanceId) return;
    let cancelled = false;
    void client
      .request<{ content: string }>("mcsl.file.read", {
        path: `instances/${instanceId}/server.properties`,
      })
      .then((res) => {
        if (cancelled) return;
        const raw = res.content ?? "";
        const map = parseProps(raw);
        setPropsRaw(raw);
        setPropMotd(map.motd ?? "");
        setPropPort(map["server-port"] ?? "25565");
        setPropMaxPlayers(map["max-players"] ?? "20");
        setPropGamemode(map.gamemode ?? "survival");
        setPropDifficulty(map.difficulty ?? "easy");
        setPropViewDistance(map["view-distance"] ?? "10");
        setPropOnlineMode((map["online-mode"] ?? "true") !== "false");
        setPropPvp((map.pvp ?? "true") !== "false");
        setPropWhitelist(map["white-list"] === "true");
        setPropsLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setPropsLoaded(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, instanceId]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onSaveMeta({
      ...meta,
      program: program.trim() || null,
      core_path: corePath.trim() || null,
      mc_version: mcVersion.trim() || null,
      loader_version: loaderVersion.trim() || null,
      jvm_args: jvmArgs.trim() || null,
      cwd: cwd.trim() || null,
      run_command: runCommand.trim() || null,
    });
  }

  async function handleSaveProps() {
    if (!client || !instanceId) return;
    setPropsSaving(true);
    setPropsNotice(null);
    try {
      const next = mergeProps(propsRaw, {
        motd: propMotd,
        "server-port": propPort.trim() || "25565",
        "max-players": propMaxPlayers.trim() || "20",
        gamemode: propGamemode.trim() || "survival",
        difficulty: propDifficulty.trim() || "easy",
        "view-distance": propViewDistance.trim() || "10",
        "online-mode": propOnlineMode ? "true" : "false",
        pvp: propPvp ? "true" : "false",
        "white-list": propWhitelist ? "true" : "false",
      });
      await client.request("mcsl.file.write", {
        path: `instances/${instanceId}/server.properties`,
        content: next,
      });
      setPropsRaw(next);
      setPropsNotice(t("action.saved"));
      setTimeout(() => setPropsNotice(null), 1800);
    } finally {
      setPropsSaving(false);
    }
  }

  function applyJvmPreset(xms: string, xmx: string, withAikar = false) {
    setJvmArgs(withAikar ? `-Xms${xms} -Xmx${xmx} ${AIKAR_FLAGS}` : `-Xms${xms} -Xmx${xmx}`);
  }

  return (
    <div className="space-y-4">
      {/* Instance Name Rename Card */}
      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1 space-y-1">
            <Label className="text-xs font-medium">{isZh ? "实例名称" : "Instance Name"}</Label>
            <Input value={nameInput} onChange={(e) => setNameInput(e.target.value)} />
          </div>
          <Button
            size="sm"
            variant="secondary"
            isDisabled={!nameInput.trim() || nameInput.trim() === instanceName}
            onClick={() => void handleRename()}
          >
            <Save className="h-3.5 w-3.5" />
            {isZh ? "重命名" : "Rename"}
          </Button>
          {renameNotice && <span className="text-xs text-[var(--brand-text)]">{renameNotice}</span>}
        </div>
      </Card>

      <form onSubmit={handleSubmit}>
        <Card className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-medium">
                  {isZh ? "启动程序 / Java 路径" : "Executable / Java Path"}
                </Label>
                <Button
                  size="sm"
                  variant="ghost"
                  isDisabled={!client || scanningJava}
                  onClick={() => void handleScanJava()}
                >
                  <Search className="h-3 w-3" />
                  {isZh ? "扫描 Java" : "Scan Java"}
                </Button>
              </div>
              <Input
                value={program}
                onChange={(e) => setProgram(e.target.value)}
                placeholder="/opt/jdk-17/bin/java"
              />
              {detectedJava.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {detectedJava.map((rt) => (
                    <button
                      key={rt.executable_path}
                      type="button"
                      onClick={() => setProgram(rt.executable_path)}
                      className="rounded-md border border-[var(--border)] px-2 py-0.5 font-mono text-[11px] text-[var(--muted)] hover:border-[var(--brand-text)] hover:text-[var(--brand-text)]"
                    >
                      Java {rt.version} ({rt.executable_path})
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "核心 / Jar 文件" : "Core / Jar Path"}
              </Label>
              <Input
                value={corePath}
                onChange={(e) => setCorePath(e.target.value)}
                placeholder="fabric-server.jar"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "游戏版本" : "Minecraft Version"}
              </Label>
              <Input
                value={mcVersion}
                onChange={(e) => setMcVersion(e.target.value)}
                placeholder="1.18.2"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "加载器版本（可选）" : "Loader Version (optional)"}
              </Label>
              <Input
                value={loaderVersion}
                onChange={(e) => setLoaderVersion(e.target.value)}
                placeholder="0.20.1"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs font-medium">
                {isZh ? "JVM 启动参数" : "JVM Arguments"}
              </Label>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => applyJvmPreset("1024M", "2048M")}>
                  1G–2G
                </Button>
                <Button size="sm" variant="ghost" onClick={() => applyJvmPreset("2048M", "4096M")}>
                  2G–4G
                </Button>
                <Button size="sm" variant="ghost" onClick={() => applyJvmPreset("4096M", "8192M")}>
                  4G–8G
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setJvmArgs((prev) =>
                      prev.includes("G1NewSizePercent")
                        ? prev
                        : `${prev.trim() || "-Xms1024M -Xmx2048M"} ${AIKAR_FLAGS}`,
                    )
                  }
                >
                  <Sparkles className="h-3 w-3" />
                  Aikar Flags
                </Button>
              </div>
            </div>
            <Input
              value={jvmArgs}
              onChange={(e) => setJvmArgs(e.target.value)}
              placeholder="-Xms1024M -Xmx2048M"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-medium">
              {isZh ? "工作目录" : "Working Directory"}
            </Label>
            <Input
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
              placeholder="/path/to/instance"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-medium">
              {isZh ? "自定义运行参数（非 JVM 实例）" : "Custom Run Command (non-JVM)"}
            </Label>
            <Input
              value={runCommand}
              onChange={(e) => setRunCommand(e.target.value)}
              placeholder=""
            />
          </div>

          <div className="flex items-center gap-3 pt-1">
            <Button type="submit" variant="primary" size="sm">
              <Save className="h-3.5 w-3.5" />
              {t("action.save")}
            </Button>
            {savedNotice && <span className="text-xs text-[var(--brand-text)]">{savedNotice}</span>}
          </div>
        </Card>
      </form>

      {/* server.properties Quick Editor */}
      {propsLoaded && (
        <Card className="space-y-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <SlidersHorizontal className="h-4 w-4 text-[var(--brand-text)]" />
              {isZh ? "server.properties 快捷编辑" : "server.properties Quick Editor"}
            </h3>
            {propsNotice && <span className="text-xs text-[var(--brand-text)]">{propsNotice}</span>}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="space-y-1 md:col-span-2">
              <Label className="text-xs font-medium">MOTD</Label>
              <Input value={propMotd} onChange={(e) => setPropMotd(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">{isZh ? "端口" : "Server Port"}</Label>
              <Input value={propPort} onChange={(e) => setPropPort(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">{isZh ? "最大玩家数" : "Max Players"}</Label>
              <Input value={propMaxPlayers} onChange={(e) => setPropMaxPlayers(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">{isZh ? "游戏模式" : "Gamemode"}</Label>
              <Input value={propGamemode} onChange={(e) => setPropGamemode(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">{isZh ? "难度" : "Difficulty"}</Label>
              <Input value={propDifficulty} onChange={(e) => setPropDifficulty(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">{isZh ? "视距 (chunks)" : "View Distance"}</Label>
              <Input value={propViewDistance} onChange={(e) => setPropViewDistance(e.target.value)} />
            </div>
          </div>

          <div className="flex flex-wrap gap-5 pt-1 text-xs">
            <Checkbox isSelected={propOnlineMode} onChange={setPropOnlineMode}>
              <Checkbox.Content className="flex items-center gap-1.5">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label className="text-xs">{isZh ? "正版验证 (online-mode)" : "Online Mode"}</Label>
              </Checkbox.Content>
            </Checkbox>
            <Checkbox isSelected={propPvp} onChange={setPropPvp}>
              <Checkbox.Content className="flex items-center gap-1.5">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label className="text-xs">PVP</Label>
              </Checkbox.Content>
            </Checkbox>
            <Checkbox isSelected={propWhitelist} onChange={setPropWhitelist}>
              <Checkbox.Content className="flex items-center gap-1.5">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label className="text-xs">{isZh ? "白名单 (white-list)" : "Whitelist"}</Label>
              </Checkbox.Content>
            </Checkbox>
          </div>

          <div>
            <Button
              size="sm"
              variant="primary"
              isDisabled={propsSaving}
              onClick={() => void handleSaveProps()}
            >
              <Save className="h-3.5 w-3.5" />
              {isZh ? "保存 server.properties" : "Save server.properties"}
            </Button>
          </div>
        </Card>
      )}

      {/* Advanced raw JSON tucked away cleanly */}
      <details className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <summary className="cursor-pointer text-xs font-medium text-[var(--muted)]">
          {isZh ? "高级：查看或编辑原始配置 JSON" : "Advanced: Raw Configuration JSON"}
        </summary>
        <div className="mt-3 space-y-3">
          <Suspense
            fallback={
              <div className="p-6 text-center text-xs text-[var(--muted)]">
                {t("detail.files.editor_loading")}
              </div>
            }
          >
            <CodeEditor
              language="json"
              value={advancedJson}
              onChange={setAdvancedJson}
              height="240px"
              onSave={() => onSaveRawJson(advancedJson)}
            />
          </Suspense>
          <Button size="sm" variant="secondary" onClick={() => onSaveRawJson(advancedJson)}>
            <Save className="h-3.5 w-3.5" />
            {isZh ? "保存原始 JSON" : "Save Raw JSON"}
          </Button>
        </div>
      </details>
    </div>
  );
}
