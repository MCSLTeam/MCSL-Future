import { useEffect, useState } from "react";
import { Activity, Cpu, HardDrive, MemoryStick, Radio, Server, Terminal, Users } from "lucide-react";

import type { MfpClient } from "@mcslteam/mcsl-protocol-ts";
import { Badge, Card } from "@mcslteam/mcsl-ui-kit";

import type { MonitoringSnapshot, ProcessSnapshot } from "../../api/types.ts";
import { getInstanceProvider } from "../../providers/instanceProviders.ts";
import { useAuthStore } from "../../stores/authStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import type { InstanceSettingsMeta } from "../../utils/instanceStart.ts";

interface SlpStatus {
  online: boolean;
  host?: string;
  port?: number;
  latency_ms?: number;
  motd?: string;
  version_name?: string;
  players_online?: number;
  players_max?: number;
  players_sample?: string[];
  error?: string;
}

function formatGiB(bytes?: number): string {
  if (!bytes || bytes <= 0) return "-";
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function pct(used?: number, total?: number): number {
  if (!used || !total || total <= 0) return 0;
  return Math.max(0, Math.min(100, (used / total) * 100));
}

function Sparkline({
  values,
  stroke = "#22E8B5",
  label,
}: {
  values: number[];
  stroke?: string;
  label: string;
}) {
  const width = 260;
  const height = 48;
  const safe = values.length > 1 ? values : values.length === 1 ? [values[0], values[0]] : [0, 0];
  const points = safe
    .map((v, i) => {
      const x = (i / Math.max(1, safe.length - 1)) * width;
      const clamped = Math.max(0, Math.min(100, v));
      const y = height - 4 - (clamped / 100) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const last = safe[safe.length - 1] ?? 0;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
        <span>{label}</span>
        <span className="font-mono">{last.toFixed(1)}%</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-12 w-full rounded-lg bg-[var(--default)]/50"
        preserveAspectRatio="none"
      >
        <polyline
          fill="none"
          stroke={stroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={points}
        />
      </svg>
    </div>
  );
}

function MetricBar({
  icon: Icon,
  label,
  valuePct,
  text,
}: {
  icon: typeof Cpu;
  label: string;
  valuePct: number;
  text: string;
}) {
  const color =
    valuePct >= 90 ? "bg-rose-500" : valuePct >= 70 ? "bg-amber-500" : "bg-[#22E8B5]";
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="flex items-center gap-1.5 text-[var(--muted)]">
          <Icon className="h-3.5 w-3.5" />
          {label}
        </span>
        <span className="font-mono text-[11px]">{text}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--default)]">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${valuePct}%` }} />
      </div>
    </div>
  );
}

interface BoardTabProps {
  client?: MfpClient | null;
  nodeId?: string | null;
  instanceId?: string;
  nodeName?: string;
  endpointUrl?: string;
  proc: ProcessSnapshot | null;
  mon: MonitoringSnapshot | null;
  meta: InstanceSettingsMeta;
  version: number | string;
}

/**
 * WPF-aligned `BoardPage.xaml` overview for an instance console,
 * including live Minecraft Server List Ping (SLP) and CPU/Memory history sparklines.
 */
export function BoardTab({
  client,
  nodeId,
  instanceId,
  nodeName,
  endpointUrl,
  proc,
  mon,
  meta,
  version,
}: BoardTabProps) {
  const isZh = useUiStore((s) => s.locale) === "zh-CN";
  const token = useAuthStore((s) => s.token);
  const [slp, setSlp] = useState<SlpStatus | null>(null);
  const [history, setHistory] = useState<MonitoringSnapshot[]>([]);

  const isRunning = proc?.observed_state === "running" || proc?.observed_state === "starting";
  const isMc =
    !meta.type || meta.type.startsWith("mc_") || (meta.category ?? "").toLowerCase() === "minecraft";

  useEffect(() => {
    if (!nodeId || !instanceId || !isMc) return;
    let cancelled = false;
    const pollSlp = async () => {
      try {
        const res = await fetch(`/api/client/daemon/${nodeId}/slp/${instanceId}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) return;
        const data = (await res.json()) as SlpStatus;
        if (!cancelled) setSlp(data);
      } catch {
        // ignore transient errors
      }
    };
    void pollSlp();
    const timer = window.setInterval(() => void pollSlp(), isRunning ? 5000 : 12000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [nodeId, instanceId, isMc, isRunning, token]);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    const pollHistory = async () => {
      try {
        const res = await client.request<{ samples?: MonitoringSnapshot[] }>(
          "mcsl.monitoring.query",
          { limit: 30 },
        );
        if (!cancelled && Array.isArray(res.samples)) {
          // Daemon returns newest-first; reverse so sparkline reads left (oldest) -> right (latest).
          setHistory([...res.samples].reverse());
        }
      } catch {
        // ignore
      }
    };
    void pollHistory();
    const timer = window.setInterval(() => void pollHistory(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [client]);

  const provider = meta.type ? getInstanceProvider(meta.type) : undefined;
  const typeLabel = provider
    ? isZh
      ? provider.labelZh
      : provider.labelEn
    : meta.type ?? "-";

  const cpuPct = mon?.cpu_usage_pct ?? 0;
  const memPct = pct(mon?.memory_used_bytes, mon?.memory_total_bytes);
  const diskPct = pct(mon?.disk_used_bytes, mon?.disk_total_bytes);
  const cpuSeries = history.map((s) => s.cpu_usage_pct ?? 0);
  const memSeries = history.map((s) => pct(s.memory_used_bytes, s.memory_total_bytes));

  return (
    <div className="space-y-4">
      {/* Live Minecraft SLP Card */}
      {isMc && (
        <Card className="space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Radio className="h-4 w-4 text-[var(--brand-text)]" />
              {isZh ? "Minecraft 服务器状态 (SLP)" : "Minecraft Server Status (SLP)"}
            </h2>
            <div className="flex items-center gap-2">
              {slp?.online && typeof slp.latency_ms === "number" && (
                <Badge tone="neutral">{slp.latency_ms} ms</Badge>
              )}
              <Badge tone={slp?.online ? "success" : "neutral"}>
                {slp?.online ? (isZh ? "在线" : "Online") : isZh ? "离线" : "Offline"}
              </Badge>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
            <div className="rounded-xl bg-[var(--default)]/50 p-3">
              <div className="text-[var(--muted)]">{isZh ? "监听端口" : "Address"}</div>
              <div className="mt-1 font-mono text-sm font-medium">
                {slp?.port ? `:${slp.port}` : ":25565"}
              </div>
            </div>
            <div className="rounded-xl bg-[var(--default)]/50 p-3">
              <div className="flex items-center gap-1 text-[var(--muted)]">
                <Users className="h-3.5 w-3.5" />
                {isZh ? "在线玩家" : "Players"}
              </div>
              <div className="mt-1 font-mono text-sm font-medium">
                {slp?.online ? `${slp.players_online ?? 0} / ${slp.players_max ?? 0}` : "-"}
              </div>
            </div>
            <div className="rounded-xl bg-[var(--default)]/50 p-3">
              <div className="text-[var(--muted)]">{isZh ? "核心版本" : "Server Version"}</div>
              <div className="mt-1 truncate font-mono text-sm font-medium">
                {slp?.online ? slp.version_name || meta.mc_version || "-" : meta.mc_version || "-"}
              </div>
            </div>
          </div>

          {slp?.online && slp.motd && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs">
              <span className="text-[var(--muted)]">MOTD: </span>
              <span>{slp.motd}</span>
            </div>
          )}

          {slp?.online && (slp.players_sample?.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {slp.players_sample!.map((p) => (
                <Badge key={p} tone="neutral">
                  {p}
                </Badge>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Performance card + sparklines */}
      <Card className="space-y-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Activity className="h-4 w-4 text-[var(--brand-text)]" />
            {isZh ? "节点资源与运行状态" : "Host Resources & Runtime"}
          </h2>
          {proc?.pid && <Badge tone="neutral">PID {proc.pid}</Badge>}
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <MetricBar
            icon={Cpu}
            label="CPU"
            valuePct={cpuPct}
            text={mon ? `${cpuPct.toFixed(1)}%` : "-"}
          />
          <MetricBar
            icon={MemoryStick}
            label={isZh ? "内存" : "Memory"}
            valuePct={memPct}
            text={
              mon?.memory_total_bytes
                ? `${formatGiB(mon.memory_used_bytes)} / ${formatGiB(mon.memory_total_bytes)}`
                : "-"
            }
          />
          <MetricBar
            icon={HardDrive}
            label={isZh ? "磁盘" : "Drive"}
            valuePct={diskPct}
            text={
              mon?.disk_total_bytes
                ? `${formatGiB(mon.disk_used_bytes)} / ${formatGiB(mon.disk_total_bytes)}`
                : "-"
            }
          />
        </div>

        {history.length > 0 && (
          <div className="grid grid-cols-1 gap-3 pt-1 md:grid-cols-2">
            <Sparkline values={cpuSeries} stroke="#22E8B5" label={isZh ? "CPU 趋势" : "CPU History"} />
            <Sparkline
              values={memSeries}
              stroke="#3b82f6"
              label={isZh ? "内存趋势" : "Memory History"}
            />
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Instance metadata summary */}
        <Card className="space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Server className="h-4 w-4 text-[var(--brand-text)]" />
            {isZh ? "实例信息" : "Instance Info"}
          </h2>
          <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs">
            <span className="text-[var(--muted)]">{isZh ? "实例类型" : "Type"}</span>
            <span className="text-right font-medium">{typeLabel}</span>
            <span className="text-[var(--muted)]">{isZh ? "游戏版本" : "Version"}</span>
            <span className="text-right font-mono">{meta.mc_version ?? "-"}</span>
            {meta.loader_version && (
              <>
                <span className="text-[var(--muted)]">{isZh ? "加载器版本" : "Loader"}</span>
                <span className="text-right font-mono">{meta.loader_version}</span>
              </>
            )}
            <span className="text-[var(--muted)]">{isZh ? "核心文件" : "Core"}</span>
            <span className="truncate text-right font-mono">{meta.core_path ?? "-"}</span>
            <span className="text-[var(--muted)]">{isZh ? "控制台交互" : "Console"}</span>
            <span className="text-right">
              {proc?.log_only_after_restart
                ? isZh
                  ? "仅日志"
                  : "Log-only"
                : proc?.console_attachable
                  ? isZh
                    ? "已附加"
                    : "Attached"
                  : isZh
                    ? "未运行"
                    : "Idle"}
            </span>
          </div>
        </Card>

        {/* Connection info */}
        <Card className="space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Terminal className="h-4 w-4 text-[var(--brand-text)]" />
            {isZh ? "所属节点" : "Node Connection"}
          </h2>
          <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs">
            <span className="text-[var(--muted)]">{isZh ? "节点名称" : "Node"}</span>
            <span className="text-right font-medium">{nodeName ?? "-"}</span>
            <span className="text-[var(--muted)]">{isZh ? "节点地址" : "Endpoint"}</span>
            <span className="truncate text-right font-mono">{endpointUrl ?? "-"}</span>
            <span className="text-[var(--muted)]">{isZh ? "主机系统" : "System"}</span>
            <span className="text-right">{mon ? `${mon.os} (${mon.arch})` : "-"}</span>
            <span className="text-[var(--muted)]">{isZh ? "配置修订号" : "Revision"}</span>
            <span className="text-right font-mono">{version}</span>
          </div>
        </Card>
      </div>
    </div>
  );
}
