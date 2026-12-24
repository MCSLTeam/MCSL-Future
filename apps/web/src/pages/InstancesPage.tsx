import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  CheckSquare,
  MoreVertical,
  Play,
  PlusCircle,
  RefreshCw,
  RotateCw,
  Skull,
  Square,
  Trash2,
  X,
} from "lucide-react";

import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Input,
  ListBox,
  Select,
} from "@mcslteam/mcsl-ui-kit";

import { getInstanceProvider } from "../providers/instanceProviders.ts";
import { useMfpStore } from "../stores/mfpStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import {
  buildInstanceStartPayload,
  type InstanceSettingsMeta,
} from "../utils/instanceStart.ts";

function observedLabel(state: string, isZh: boolean, logOnlyLabel: string): string {
  switch (state) {
    case "running":
      return isZh ? "运行中" : "Running";
    case "starting":
      return isZh ? "启动中" : "Starting";
    case "stopping":
      return isZh ? "停止中" : "Stopping";
    case "stopped":
      return isZh ? "已停止" : "Stopped";
    case "crashed":
      return isZh ? "已崩溃" : "Crashed";
    case "orphaned_log_only":
      return logOnlyLabel;
    default:
      return state;
  }
}

function observedTone(state: string) {
  switch (state) {
    case "running":
      return "success" as const;
    case "starting":
    case "stopping":
      return "primary" as const;
    case "orphaned_log_only":
      return "warning" as const;
    case "crashed":
      return "danger" as const;
    default:
      return "neutral" as const;
  }
}

export function InstancesPage() {
  const navigate = useNavigate();
  const { locale, instanceDoubleClickAction, t } = useUiStore();
  const isZh = locale === "zh-CN";
  const {
    nodes,
    connections,
    activeNodeId,
    setActiveNode,
    connectNode,
    client,
    connState,
    instances,
    refreshInstances,
  } = useMfpStore();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [metaMap, setMetaMap] = useState<Record<string, InstanceSettingsMeta>>({});
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Periodically refresh instance states so running/stopped/crashed stays accurate in real time.
  useEffect(() => {
    if (!client || connState !== "connected") return;
    const timer = window.setInterval(() => {
      void refreshInstances();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [client, connState, refreshInstances]);

  // Load persisted type / version metadata from mcsl.instance.settings.get
  useEffect(() => {
    if (!client || connState !== "connected" || instances.length === 0) return;
    let cancelled = false;
    void Promise.all(
      instances.map(async (inst) => {
        try {
          const res = await client.request<{ settings?: InstanceSettingsMeta }>(
            "mcsl.instance.settings.get",
            { instance_id: inst.id },
          );
          if (res.settings) return [inst.id, res.settings] as const;
        } catch {
          // ignore
        }
        return null;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      const next: Record<string, InstanceSettingsMeta> = {};
      for (const p of pairs) {
        if (p) next[p[0]] = p[1];
      }
      setMetaMap(next);
    });
    return () => {
      cancelled = true;
    };
  }, [client, connState, instances]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return instances.filter((inst) => {
      if (statusFilter !== "all" && inst.observed_state !== statusFilter) return false;
      if (q && !inst.name.toLowerCase().includes(q) && !inst.id.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [instances, search, statusFilter]);

  async function handleStart(id: string) {
    if (!client) return;
    setOpenMenuId(null);
    const payload = buildInstanceStartPayload(metaMap[id]);
    await client.request("mcsl.instance.start", {
      instance_id: id,
      ...payload,
    }).catch(() => {});
    await refreshInstances();
  }

  async function handleHalt(id: string, force = false) {
    if (!client) return;
    setOpenMenuId(null);
    const method = force ? "mcsl.instance.halt" : "mcsl.instance.stop";
    await client.request(method, { instance_id: id, force }).catch(() => {});
    await refreshInstances();
  }

  async function handleRestart(id: string) {
    await handleHalt(id, false);
    await handleStart(id);
  }

  async function handleRemove(id: string) {
    if (!client) return;
    setOpenMenuId(null);
    await client.request("mcsl.instance.remove", { instance_id: id }).catch(() => {});
    await refreshInstances();
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function runBatch(action: "start" | "stop" | "delete") {
    for (const id of selectedIds) {
      if (action === "start") await handleStart(id);
      else if (action === "stop") await handleHalt(id, false);
      else await handleRemove(id);
    }
    setSelectedIds(new Set());
    setBatchMode(false);
  }

  function handleNodeSwitch(nodeId: string) {
    setActiveNode(nodeId);
    if (connections[nodeId]?.connState !== "connected") {
      void connectNode(nodeId);
    }
  }

  return (
    <section className="space-y-4">
      {/* WPF Batch Operation Bar */}
      {batchMode && (
        <Card className="flex-row flex-wrap items-center justify-between gap-3 border-[var(--brand-text)] bg-[var(--brand-text)]/10 p-3">
          <span className="text-sm font-semibold">
            {isZh ? `已选择 ${selectedIds.size} 个实例` : `${selectedIds.size} instance(s) selected`}
          </span>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setSelectedIds(new Set(filtered.map((i) => i.id)))}
            >
              {isZh ? "全选" : "Select All"}
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={selectedIds.size === 0}
              onClick={() => void runBatch("start")}
            >
              <Play className="h-3.5 w-3.5" />
              {isZh ? "启动" : "Start"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={selectedIds.size === 0}
              onClick={() => void runBatch("stop")}
            >
              <Square className="h-3.5 w-3.5" />
              {t("action.halt")}
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={selectedIds.size === 0}
              onClick={() => void runBatch("delete")}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t("action.delete")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelectedIds(new Set());
                setBatchMode(false);
              }}
            >
              <X className="h-3.5 w-3.5" />
              {t("action.cancel")}
            </Button>
          </div>
        </Card>
      )}

      {/* WPF-aligned Filter Bar (DaemonFilter + RunningStatusFilter + Search + Batch + Refresh + Create) */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {nodes.length > 0 && (
          <div className="w-40">
            <Select
              fullWidth
              selectedKey={activeNodeId ?? ""}
              onSelectionChange={(key) => {
                if (key) handleNodeSwitch(String(key));
              }}
            >
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {nodes.map((node) => (
                    <ListBox.Item key={node.id} id={node.id} textValue={node.name}>
                      {node.name}
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </div>
        )}
        <div className="w-36">
          <Select
            fullWidth
            selectedKey={statusFilter}
            onSelectionChange={(key) => {
              if (key) setStatusFilter(String(key));
            }}
          >
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id="all" textValue={t("instances.filter.all")}>
                  {t("instances.filter.all")}
                </ListBox.Item>
                <ListBox.Item id="running" textValue="running">running</ListBox.Item>
                <ListBox.Item id="starting" textValue="starting">starting</ListBox.Item>
                <ListBox.Item id="stopping" textValue="stopping">stopping</ListBox.Item>
                <ListBox.Item id="stopped" textValue="stopped">stopped</ListBox.Item>
                <ListBox.Item id="orphaned_log_only" textValue={t("status.log_only")}>
                  {t("status.log_only")}
                </ListBox.Item>
                <ListBox.Item id="crashed" textValue="crashed">crashed</ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>
        </div>
        <div className="w-52">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("instances.search_placeholder")}
          />
        </div>
        <Button
          size="sm"
          variant={batchMode ? "primary" : "secondary"}
          onClick={() => setBatchMode((v) => !v)}
        >
          <CheckSquare className="h-3.5 w-3.5" />
          {isZh ? "批量" : "Batch"}
        </Button>
        <Button
          size="sm"
          onClick={() => void refreshInstances()}
          disabled={connState !== "connected"}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {t("action.refresh")}
        </Button>
        <Link to="/instances/new">
          <Button variant="primary" size="sm">
            <PlusCircle className="h-4 w-4" />
            {t("nav.create")}
          </Button>
        </Link>
      </div>

      {/* WPF-aligned Instance Card Grid */}
      {connState !== "connected" ? (
        <Card>
          <EmptyState message={t("common.not_connected")} />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState message={t("instances.empty")} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((inst, index) => {
            const meta = metaMap[inst.id];
            const provider = meta?.type ? getInstanceProvider(meta.type) : undefined;
            const typeText = provider
              ? isZh
                ? provider.labelZh
                : provider.labelEn
              : meta?.type ?? "-";
            const isSelected = selectedIds.has(inst.id);
            const isRunning = inst.observed_state === "running";
            return (
              <motion.div
                key={inst.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: Math.min(index * 0.03, 0.2) }}
                onDoubleClick={() =>
                  navigate(`/instances/${inst.id}?tab=${instanceDoubleClickAction}`)
                }
                className="cursor-pointer"
              >
                <Card
                  className={`relative h-full gap-3 p-5 ${
                    isSelected ? "border-[var(--brand-text)] ring-1 ring-[var(--brand-text)]" : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {batchMode && (
                        <Checkbox isSelected={isSelected} onChange={() => toggleSelect(inst.id)}>
                          <Checkbox.Content>
                            <Checkbox.Control>
                              <Checkbox.Indicator />
                            </Checkbox.Control>
                          </Checkbox.Content>
                        </Checkbox>
                      )}
                      <Link
                        to={`/instances/${inst.id}`}
                        className="truncate text-base font-semibold text-[var(--brand-text)] hover:underline"
                      >
                        {inst.name}
                      </Link>
                    </div>
                    <Badge tone={observedTone(inst.observed_state)}>
                      {observedLabel(inst.observed_state, isZh, t("status.log_only"))}
                    </Badge>
                  </div>

                  {/* Single authoritative state badge above; metadata shows only type & version */}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                    <div className="text-[var(--muted)]">{isZh ? "实例类型" : "Type"}</div>
                    <div className="truncate text-right font-medium">{typeText}</div>
                    <div className="text-[var(--muted)]">{isZh ? "版本" : "Version"}</div>
                    <div className="truncate text-right font-mono">{meta?.mc_version ?? "-"}</div>
                    {inst.desired_state !== inst.observed_state && (
                      <>
                        <div className="text-[var(--muted)]">{isZh ? "目标状态" : "Target"}</div>
                        <div className="text-right font-medium">
                          {observedLabel(inst.desired_state, isZh, t("status.log_only"))}
                        </div>
                      </>
                    )}
                  </div>

                  <div className="mt-auto flex items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
                    <Link to={`/instances/${inst.id}`}>
                      <Button size="sm" variant="primary">
                        {t("instances.manage")}
                      </Button>
                    </Link>
                    <div className="relative">
                      <Button
                        size="sm"
                        variant="secondary"
                        isIconOnly
                        onClick={() => setOpenMenuId(openMenuId === inst.id ? null : inst.id)}
                      >
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                      {openMenuId === inst.id && (
                        <div className="absolute right-0 bottom-10 z-30 min-w-36 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1 shadow-lg">
                          {!isRunning ? (
                            <button
                              type="button"
                              onClick={() => void handleStart(inst.id)}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--default)]"
                            >
                              <Play className="h-3.5 w-3.5" />
                              {isZh ? "启动" : "Start"}
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleHalt(inst.id, false)}
                                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--default)]"
                              >
                                <Square className="h-3.5 w-3.5" />
                                {t("action.halt")}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRestart(inst.id)}
                                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--default)]"
                              >
                                <RotateCw className="h-3.5 w-3.5" />
                                {isZh ? "重启" : "Restart"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleHalt(inst.id, true)}
                                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-amber-500 hover:bg-amber-500/10"
                              >
                                <Skull className="h-3.5 w-3.5" />
                                {isZh ? "强制结束" : "Kill"}
                              </button>
                            </>
                          )}
                          <div className="my-1 border-t border-[var(--border)]" />
                          <button
                            type="button"
                            onClick={() => void handleRemove(inst.id)}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-rose-500 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {t("action.delete")}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </Card>
              </motion.div>
            );
          })}
        </div>
      )}
    </section>
  );
}
