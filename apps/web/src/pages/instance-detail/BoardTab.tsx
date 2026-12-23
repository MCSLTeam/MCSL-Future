import { Activity, Cpu, HardDrive, MemoryStick, Server, Terminal } from "lucide-react";

import { Badge, Card } from "@mcslteam/mcsl-ui-kit";

import type { MonitoringSnapshot, ProcessSnapshot } from "../../api/types.ts";
import { getInstanceProvider } from "../../providers/instanceProviders.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import type { InstanceSettingsMeta } from "../../utils/instanceStart.ts";

function formatGiB(bytes?: number): string {
  if (!bytes || bytes <= 0) return "-";
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function pct(used?: number, total?: number): number {
  if (!used || !total || total <= 0) return 0;
  return Math.max(0, Math.min(100, (used / total) * 100));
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
  nodeName?: string;
  endpointUrl?: string;
  proc: ProcessSnapshot | null;
  mon: MonitoringSnapshot | null;
  meta: InstanceSettingsMeta;
  version: number | string;
}

/**
 * WPF-aligned `BoardPage.xaml` overview for an instance console.
 */
export function BoardTab({ nodeName, endpointUrl, proc, mon, meta, version }: BoardTabProps) {
  const isZh = useUiStore((s) => s.locale) === "zh-CN";
  const provider = meta.type ? getInstanceProvider(meta.type) : undefined;
  const typeLabel = provider
    ? isZh
      ? provider.labelZh
      : provider.labelEn
    : meta.type ?? "-";

  const cpuPct = mon?.cpu_usage_pct ?? 0;
  const memPct = pct(mon?.memory_used_bytes, mon?.memory_total_bytes);
  const diskPct = pct(mon?.disk_used_bytes, mon?.disk_total_bytes);

  return (
    <div className="space-y-4">
      {/* Performance card */}
      <Card className="space-y-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Activity className="h-4 w-4 text-[var(--brand-text)]" />
            {isZh ? "节点资源与运行状态" : "Host Resources & Runtime"}
          </h2>
          {proc?.pid && (
            <Badge tone="neutral">PID {proc.pid}</Badge>
          )}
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
