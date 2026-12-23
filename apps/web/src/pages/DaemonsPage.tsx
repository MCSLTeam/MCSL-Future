import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  CheckSquare,
  Edit2,
  KeyRound,
  Laptop,
  Monitor,
  MoreVertical,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Wifi,
  X,
} from "lucide-react";

import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Input,
  Label,
  Modal,
} from "@mcslteam/mcsl-ui-kit";

import type { DaemonNodeEntry, MonitoringSnapshot } from "../api/types.ts";
import { useAuthStore } from "../stores/authStore.ts";
import { useMfpStore } from "../stores/mfpStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import { formatVersionTag } from "../utils/mcVersion.ts";

interface NodeTelemetry {
  os?: string;
  arch?: string;
  daemonVersion?: string;
  protocolVersion?: string;
  cpuPct: number;
  memPct: number;
  memText: string;
  diskPct: number;
  diskText: string;
}

function formatGiB(bytes: number): string {
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function osLabel(os?: string): string {
  if (!os) return "-";
  if (os === "windows") return "Windows";
  if (os === "macos" || os === "darwin") return "macOS";
  if (os === "linux") return "Linux";
  return os;
}

function UsageBar({ label, pct, text }: { label: string; pct: number; text: string }) {
  const clamped = Math.max(0, Math.min(100, pct));
  const barColor =
    clamped >= 90 ? "bg-rose-500" : clamped >= 70 ? "bg-amber-500" : "bg-[#22E8B5]";
  return (
    <div className="grid grid-cols-[58px_1fr_auto] items-center gap-2 text-xs">
      <span className="text-[var(--muted)]">{label}</span>
      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--default)]">
        <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${clamped}%` }} />
      </div>
      <span className="min-w-[84px] text-right font-mono text-[11px] text-[var(--muted)]">{text}</span>
    </div>
  );
}

export function DaemonsPage() {
  const { locale, t } = useUiStore();
  const isZh = locale === "zh-CN";
  const user = useAuthStore((s) => s.user);
  const canManageNodes = !user || user.role === "admin" || user.role === "operator";
  const {
    nodes,
    managedByServer,
    nodesError,
    connections,
    activeNodeId,
    connState,
    connError,
    addNode,
    updateNode,
    removeNode,
    setActiveNode,
    connectNode,
    client,
  } = useMfpStore();

  const [search, setSearch] = useState("");
  const [telemetry, setTelemetry] = useState<Record<string, NodeTelemetry>>({});
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // WPF Batch selection state
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Add / Edit modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingNode, setEditingNode] = useState<DaemonNodeEntry | null>(null);
  const [name, setName] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("ws://127.0.0.1:11452/api/v2");
  const [token, setToken] = useState("");

  // Token issuance modal state
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [permsText, setPermsText] = useState("mcsl.instance.catalog.get,mcsl.monitoring.current.get");
  const [ttlSeconds, setTtlSeconds] = useState("3600");
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [issueError, setIssueError] = useState<string | null>(null);

  // Connection error detail & delete confirmation modals
  const [errorModalNode, setErrorModalNode] = useState<{
    id: string;
    name: string;
    endpointUrl: string;
    error: string;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DaemonNodeEntry | null>(null);

  // Poll live telemetry (CPU / Memory / Drive / OS / Version) for every connected node.
  useEffect(() => {
    let cancelled = false;
    async function poll() {
      const next: Record<string, NodeTelemetry> = {};
      await Promise.all(
        nodes.map(async (node) => {
          const c = connections[node.id]?.client;
          if (!c || connections[node.id]?.connState !== "connected") return;
          try {
            const [mon, sys] = await Promise.all([
              c.request<MonitoringSnapshot>("mcsl.monitoring.current.get", {}),
              c
                .request<{
                  os: string;
                  arch: string;
                  daemon_version?: string;
                  protocol_version: string;
                }>("mcsl.system.info.get", {})
                .catch(() => null),
            ]);
            const memUsed = mon.memory_used_bytes ?? 0;
            const memTotal = mon.memory_total_bytes ?? 0;
            const diskUsed = mon.disk_used_bytes ?? 0;
            const diskTotal = mon.disk_total_bytes ?? 0;
            const cpuPct = mon.cpu_usage_pct ?? 0;
            next[node.id] = {
              os: sys?.os ?? mon.os,
              arch: sys?.arch ?? mon.arch,
              daemonVersion: sys?.daemon_version,
              protocolVersion: sys?.protocol_version,
              cpuPct,
              memPct: memTotal > 0 ? (memUsed / memTotal) * 100 : 0,
              memText: memTotal > 0 ? `${formatGiB(memUsed)} / ${formatGiB(memTotal)}` : "-",
              diskPct: diskTotal > 0 ? (diskUsed / diskTotal) * 100 : 0,
              diskText: diskTotal > 0 ? `${formatGiB(diskUsed)} / ${formatGiB(diskTotal)}` : "-",
            };
          } catch {
            // keep last sample
          }
        }),
      );
      if (!cancelled && Object.keys(next).length > 0) {
        setTelemetry((prev) => ({ ...prev, ...next }));
      }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [nodes, connections]);

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter(
      (n) =>
        n.name.toLowerCase().includes(q) || n.endpointUrl.toLowerCase().includes(q),
    );
  }, [nodes, search]);

  function openAddModal() {
    setEditingNode(null);
    setName("");
    setEndpointUrl("ws://127.0.0.1:11452/api/v2");
    setToken("");
    setFormOpen(true);
  }

  function openEditModal(node: DaemonNodeEntry) {
    setOpenMenuId(null);
    setEditingNode(node);
    setName(node.name);
    setEndpointUrl(node.endpointUrl);
    setToken("");
    setFormOpen(true);
  }

  async function handleSaveNode(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !endpointUrl.trim() || !canManageNodes) return;
    if (editingNode) {
      const updated = await updateNode(editingNode.id, {
        name: name.trim(),
        endpointUrl: endpointUrl.trim(),
        token: token.trim() || undefined,
      });
      if (updated) setFormOpen(false);
    } else {
      const created = await addNode({
        name: name.trim(),
        endpointUrl: endpointUrl.trim(),
        token: token.trim(),
      });
      if (created) {
        setFormOpen(false);
        void connectNode(created.id);
      }
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleBatchDelete() {
    for (const id of selectedIds) {
      await removeNode(id);
    }
    setSelectedIds(new Set());
    setBatchMode(false);
  }

  async function handleIssueToken(e: React.FormEvent) {
    e.preventDefault();
    if (!client) return;
    setIssueError(null);
    try {
      const permissions = permsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await client.request<{ token: string }>("mcsl.auth.token.issue", {
        permissions,
        ttl_seconds: Number(ttlSeconds) || 3600,
      });
      setIssuedToken(res.token);
    } catch (err) {
      setIssueError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="space-y-4">
      {/* WPF Batch Operation Bar */}
      {batchMode && (
        <Card className="flex-row flex-wrap items-center justify-between gap-3 border-[var(--brand-text)] bg-[var(--brand-text)]/10 p-3">
          <span className="text-sm font-semibold">
            {isZh ? `已选择 ${selectedIds.size} 个节点` : `${selectedIds.size} node(s) selected`}
          </span>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setSelectedIds(new Set(filteredNodes.map((n) => n.id)))}
            >
              {isZh ? "全选" : "Select All"}
            </Button>
            {canManageNodes && (
              <Button
                size="sm"
                variant="danger"
                disabled={selectedIds.size === 0}
                onClick={() => void handleBatchDelete()}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t("action.delete")}
              </Button>
            )}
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

      {/* WPF Filter & Action Bar */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="w-56">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("daemons.search_placeholder")}
          />
        </div>
        <Button
          size="sm"
          variant={batchMode ? "primary" : "secondary"}
          onClick={() => setBatchMode((v) => !v)}
        >
          <CheckSquare className="h-3.5 w-3.5" />
          {isZh ? "批量管理" : "Batch"}
        </Button>
        {activeNodeId && (
          <Button size="sm" onClick={() => void connectNode(activeNodeId)}>
            <RefreshCw className="h-3.5 w-3.5" />
            {t("action.refresh")}
          </Button>
        )}
        {canManageNodes && (
          <Button size="sm" variant="primary" onClick={openAddModal}>
            <Plus className="h-4 w-4" />
            {t("daemons.add_title")}
          </Button>
        )}
      </div>

      {nodesError && <p className="text-sm text-rose-500">{nodesError}</p>}
      {connError && <p className="text-sm text-rose-500">{connError}</p>}

      {filteredNodes.length === 0 ? (
        <Card>
          <EmptyState message={t("daemons.empty")} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {filteredNodes.map((node, index) => {
            const nodeConn = connections[node.id];
            const nodeState = nodeConn?.connState ?? "disconnected";
            const isConnected = nodeState === "connected";
            const isActive = activeNodeId === node.id;
            const info = telemetry[node.id];
            const isSelected = selectedIds.has(node.id);
            return (
              <motion.div
                key={node.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: Math.min(index * 0.03, 0.2) }}
              >
                <Card
                  className={`relative h-full gap-3 p-5 ${
                    isSelected ? "border-[var(--brand-text)] ring-1 ring-[var(--brand-text)]" : ""
                  }`}
                >
                  {/* Header: OS icon + friendly name + badges */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {batchMode && (
                        <Checkbox isSelected={isSelected} onChange={() => toggleSelect(node.id)}>
                          <Checkbox.Content>
                            <Checkbox.Control>
                              <Checkbox.Indicator />
                            </Checkbox.Control>
                          </Checkbox.Content>
                        </Checkbox>
                      )}
                      {info?.os === "windows" ? (
                        <Monitor className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
                      ) : info?.os === "macos" || info?.os === "darwin" ? (
                        <Laptop className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
                      ) : (
                        <Server className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
                      )}
                      <span className="truncate text-base font-semibold">{node.name}</span>
                    </div>
                    <div className="flex shrink-0 items-center justify-end">
                      {isConnected ? (
                        <Badge tone="success">{t("status.connected")}</Badge>
                      ) : nodeState === "reconnecting" ? (
                        <button
                          type="button"
                          onClick={() =>
                            setErrorModalNode({
                              id: node.id,
                              name: node.name,
                              endpointUrl: node.endpointUrl,
                              error:
                                nodeConn?.connError ||
                                (isZh ? "正在尝试重新连接..." : "Reconnecting to daemon..."),
                            })
                          }
                        >
                          <Badge tone="warning">{t("status.reconnecting")}</Badge>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setErrorModalNode({
                              id: node.id,
                              name: node.name,
                              endpointUrl: node.endpointUrl,
                              error:
                                nodeConn?.connError ||
                                (isZh ? "节点当前处于离线状态。" : "Daemon node is disconnected."),
                            })
                          }
                        >
                          <Badge tone="neutral">{t("status.disconnected")}</Badge>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Metadata rows matching WPF DaemonCardModel */}
                  <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                    <span className="text-[var(--muted)]">{t("daemons.endpoint")}</span>
                    <span className="truncate text-right font-mono">{node.endpointUrl}</span>
                    <span className="text-[var(--muted)]">{t("daemons.system_version")}</span>
                    <span className="truncate text-right">
                      {info ? `${osLabel(info.os)} (${info.arch ?? "-"})` : "-"}
                    </span>
                    <span className="text-[var(--muted)]">{t("daemons.daemon_version")}</span>
                    <span className="truncate text-right font-mono">
                      {formatVersionTag(info?.daemonVersion)}
                    </span>
                    <span className="text-[var(--muted)]">{t("daemons.protocol_version")}</span>
                    <span className="truncate text-right font-mono">
                      {formatVersionTag(info?.protocolVersion)}
                    </span>
                  </div>

                  {/* Live Resource Bars (CPU / Memory / Drive) matching WPF DaemonCardModel */}
                  <div className="space-y-1.5 pt-1">
                    <UsageBar
                      label="CPU"
                      pct={info?.cpuPct ?? 0}
                      text={info ? `${info.cpuPct.toFixed(1)}%` : "-"}
                    />
                    <UsageBar
                      label={isZh ? "内存" : "Memory"}
                      pct={info?.memPct ?? 0}
                      text={info?.memText ?? "-"}
                    />
                    <UsageBar
                      label={isZh ? "磁盘" : "Drive"}
                      pct={info?.diskPct ?? 0}
                      text={info?.diskText ?? "-"}
                    />
                  </div>

                  {nodeConn?.connError && (
                    <p className="text-xs text-rose-500">{nodeConn.connError}</p>
                  )}

                  {/* Footer Actions + More Menu (tucked matching WPF) */}
                  <div className="mt-auto flex flex-wrap items-center justify-end gap-2 pt-1">
                    {nodes.length > 1 && isConnected && !isActive && (
                      <Button size="sm" variant="ghost" onClick={() => setActiveNode(node.id)}>
                        {t("daemons.set_active")}
                      </Button>
                    )}
                    {!isConnected && (
                      <Button size="sm" variant="primary" onClick={() => void connectNode(node.id)}>
                        <Wifi className="h-3.5 w-3.5" />
                        {t("action.connect")}
                      </Button>
                    )}
                    {canManageNodes && (
                      <div className="relative">
                        <Button
                          size="sm"
                          variant="ghost"
                          isIconOnly
                          title={isZh ? "更多" : "More"}
                          onClick={() => setOpenMenuId(openMenuId === node.id ? null : node.id)}
                        >
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                        {openMenuId === node.id && (
                          <div className="absolute right-0 bottom-10 z-30 min-w-40 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1 shadow-lg">
                            <button
                              type="button"
                              onClick={() => openEditModal(node)}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--default)]"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                              {isZh ? "编辑节点" : "Edit"}
                            </button>
                            <button
                              type="button"
                              disabled={!isConnected}
                              onClick={() => {
                                setOpenMenuId(null);
                                setActiveNode(node.id);
                                setIssuedToken(null);
                                setIssueError(null);
                                setTokenModalOpen(true);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--default)] disabled:opacity-40"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                              {isZh ? "签发令牌" : "Issue Token"}
                            </button>
                            <div className="my-1 border-t border-[var(--border)]" />
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId(null);
                                setDeleteTarget(node);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-rose-500 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              {t("action.delete")}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </Card>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Daemon Node Modal */}
      <Modal isOpen={formOpen} onOpenChange={setFormOpen}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <form onSubmit={(e) => void handleSaveNode(e)}>
                <Modal.Header>
                  <Modal.Heading>
                    {editingNode
                      ? isZh
                        ? "编辑节点"
                        : "Edit Daemon Node"
                      : t("daemons.add_title")}
                  </Modal.Heading>
                </Modal.Header>
                <Modal.Body className="space-y-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t("daemons.name")}</Label>
                    <Input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Local Daemon"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t("daemons.endpoint")}</Label>
                    <Input
                      value={endpointUrl}
                      onChange={(e) => setEndpointUrl(e.target.value)}
                      placeholder="ws://127.0.0.1:11452/api/v2"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">
                      {editingNode
                        ? isZh
                          ? "访问令牌（留空则保持不变）"
                          : "Access Token (leave empty to keep)"
                        : t("daemons.token")}
                    </Label>
                    <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} />
                  </div>
                  {managedByServer && (
                    <p className="text-xs text-[var(--muted)]">
                      {isZh
                        ? "节点令牌将使用 AES-256-GCM 加密保存在控制端保险库中，并通过反代访问。"
                        : "Token is stored encrypted (AES-256-GCM) in the server vault and accessed via proxy."}
                    </p>
                  )}
                </Modal.Body>
                <Modal.Footer>
                  <Button type="button" variant="ghost" onClick={() => setFormOpen(false)}>
                    {t("action.cancel")}
                  </Button>
                  <Button type="submit" variant="primary">
                    {editingNode ? t("action.save") : t("action.add")}
                  </Button>
                </Modal.Footer>
              </form>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Issue Scoped Token Modal */}
      <Modal isOpen={tokenModalOpen} onOpenChange={setTokenModalOpen}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <form onSubmit={(e) => void handleIssueToken(e)}>
                <Modal.Header>
                  <Modal.Heading>{t("daemons.token_issue.title")}</Modal.Heading>
                </Modal.Header>
                <Modal.Body className="space-y-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t("daemons.token_issue.perms")}</Label>
                    <Input value={permsText} onChange={(e) => setPermsText(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t("daemons.token_issue.ttl")}</Label>
                    <Input
                      type="number"
                      min={60}
                      value={ttlSeconds}
                      onChange={(e) => setTtlSeconds(e.target.value)}
                    />
                  </div>
                  {issuedToken && (
                    <div className="space-y-1 rounded-lg border border-[var(--border)] bg-[var(--background)] p-3">
                      <div className="text-xs font-medium text-[var(--muted)]">
                        {t("daemons.token_issue.result")}
                      </div>
                      <code className="block break-all font-mono text-xs">{issuedToken}</code>
                    </div>
                  )}
                  {issueError && <p className="text-xs text-rose-500">{issueError}</p>}
                </Modal.Body>
                <Modal.Footer>
                  <Button type="button" variant="ghost" onClick={() => setTokenModalOpen(false)}>
                    {t("action.cancel")}
                  </Button>
                  <Button type="submit" variant="primary" disabled={connState !== "connected"}>
                    {t("daemons.token_issue.submit")}
                  </Button>
                </Modal.Footer>
              </form>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Connection Error Details Modal */}
      <Modal
        isOpen={errorModalNode !== null}
        onOpenChange={(open) => !open && setErrorModalNode(null)}
      >
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <Modal.Header>
                <Modal.Heading>
                  {isZh ? "节点连接详情" : "Connection Details"} · {errorModalNode?.name}
                </Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 text-sm">
                <div className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 font-mono text-xs">
                  {errorModalNode?.endpointUrl}
                </div>
                <p className="break-words text-xs text-rose-500">{errorModalNode?.error}</p>
              </Modal.Body>
              <Modal.Footer>
                <Button variant="ghost" onClick={() => setErrorModalNode(null)}>
                  {t("action.cancel")}
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    if (errorModalNode) void connectNode(errorModalNode.id);
                    setErrorModalNode(null);
                  }}
                >
                  <Wifi className="h-3.5 w-3.5" />
                  {t("action.connect")}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Two-step Delete Confirmation Modal */}
      <Modal
        isOpen={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <Modal.Header>
                <Modal.Heading>{isZh ? "确认删除节点" : "Delete Daemon Node"}</Modal.Heading>
              </Modal.Header>
              <Modal.Body>
                <p className="text-sm text-[var(--muted)]">
                  {isZh
                    ? `确定要移除节点「${deleteTarget?.name ?? ""}」吗？不会删除远程服务器文件。`
                    : `Remove node "${deleteTarget?.name ?? ""}"? Remote server files will not be deleted.`}
                </p>
              </Modal.Body>
              <Modal.Footer>
                <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
                  {t("action.cancel")}
                </Button>
                <Button
                  variant="danger"
                  onClick={() => {
                    const target = deleteTarget;
                    setDeleteTarget(null);
                    if (target) void removeNode(target.id);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("action.delete")}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </section>
  );
}
