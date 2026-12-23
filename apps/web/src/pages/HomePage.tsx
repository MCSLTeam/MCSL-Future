import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Megaphone, Activity, PlusCircle } from "lucide-react";

import { PROTOCOL_VERSION } from "@mcslteam/mcsl-protocol-ts";
import { Button, Card, EmptyState } from "@mcslteam/mcsl-ui-kit";

import type { AuditEntry, MonitoringSnapshot, OperationRecord } from "../api/types.ts";
import { useMfpStore } from "../stores/mfpStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

function formatUptime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function HomePage() {
  const { locale, t } = useUiStore();
  const isZh = locale === "zh-CN";
  const { client, connState, nodes, instances } = useMfpStore();
  const [mon, setMon] = useState<MonitoringSnapshot | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [ops, setOps] = useState<OperationRecord[]>([]);

  useEffect(() => {
    if (!client || connState !== "connected") return;
    void (async () => {
      try {
        const m = await client.request<MonitoringSnapshot>("mcsl.monitoring.current.get", {});
        setMon(m);
      } catch {
        // ignore optional panel error
      }
      try {
        const a = await client.request<{ entries: AuditEntry[] }>("mcsl.audit.query", { limit: 10 });
        setAudit(a.entries ?? []);
      } catch {
        // ignore
      }
      try {
        const o = await client.request<{ operations: OperationRecord[] }>("mcsl.operation.list", {});
        setOps(o.operations ?? []);
      } catch {
        // ignore
      }
    })();
  }, [client, connState]);

  const runningCount = instances.filter((i) => i.observed_state === "running").length;
  const uptimeText = mon ? formatUptime(mon.uptime_ms) : "-";

  return (
    <section className="space-y-6">
      {/* WPF-aligned Announcement Card */}
      <Card className="gap-2 p-6">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Megaphone className="h-4 w-4 text-[var(--brand-text)]" />
          <h2>{t("home.announcement.title")}</h2>
        </div>
        <p className="text-sm leading-relaxed text-[var(--muted)]">
          {t("home.announcement.body")}
        </p>
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={t("home.metric.nodes")} value={String(nodes.length)} accent="var(--brand-text)" />
        <StatCard label={t("home.metric.instances")} value={String(instances.length)} accent="var(--brand-text)" />
        <StatCard label={t("home.metric.running")} value={String(runningCount)} accent="#22E8B5" />
        <StatCard
          label={t("home.metric.uptime")}
          value={connState === "connected" ? uptimeText : `v${PROTOCOL_VERSION}`}
          accent="#22E8B5"
        />
      </div>

      <Card className="p-6">
        <h2 className="text-sm font-semibold">{t("home.quick_actions")}</h2>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link to="/instances/new">
            <Button variant="primary">
              <PlusCircle className="h-4 w-4" />
              {t("nav.create")}
            </Button>
          </Link>
          <Link to="/instances">
            <Button>
              <Activity className="h-4 w-4" />
              {t("nav.instances")}
            </Button>
          </Link>
        </div>
      </Card>

      <details className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <summary className="cursor-pointer text-xs font-medium text-[var(--muted)]">
          {isZh
            ? "高级：审计日志与后台操作记录"
            : "Advanced: Audit Log & Recent Operations"}
        </summary>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-[var(--border)] p-4">
            <h2 className="text-sm font-semibold">{t("home.audit.title")}</h2>
            {audit.length === 0 ? (
              <EmptyState message={t("home.audit.empty")} />
            ) : (
              <ul className="mt-3 divide-y divide-[var(--border)] text-xs">
                {audit.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between py-2">
                    <span className="font-mono">{entry.action}</span>
                    <span className="text-[var(--muted)]">{entry.principal}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border)] p-4">
            <h2 className="text-sm font-semibold">{t("home.ops.title")}</h2>
            {ops.length === 0 ? (
              <EmptyState message={t("home.ops.empty")} />
            ) : (
              <ul className="mt-3 divide-y divide-[var(--border)] text-xs">
                {ops.map((op) => (
                  <li key={op.id} className="flex items-center justify-between py-2">
                    <span>{op.kind}</span>
                    <span className="text-[var(--muted)]">{op.status}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </details>
    </section>
  );
}

function StatCard({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <Card className="p-5">
      <div className="text-xs font-medium text-[var(--muted)]">{label}</div>
      <div className="mt-2 flex items-center justify-between">
        <span className="text-2xl font-bold">{value}</span>
        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: accent }} />
      </div>
    </Card>
  );
}
