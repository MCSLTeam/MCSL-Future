import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { ExternalLink, Info, Package, RefreshCw, ShieldCheck, Store } from "lucide-react";

import { Badge, Button, Card, EmptyState, Input, Modal } from "@mcslteam/mcsl-ui-kit";

import { ExtensionFrame } from "../components/ExtensionFrame.tsx";
import { useMfpStore } from "../stores/mfpStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

interface RegistryEntryView {
  manifest: {
    id: string;
    name: string;
    version: string;
    description?: string;
    frontend_url?: string;
    ui_entry_url?: string;
  };
  verified: boolean;
  categories: string[];
}

type ExtensionTab = "installed" | "marketplace";

/**
 * WPF-aligned Plugin & Extension Center (`PluginExtensionCenterPage.xaml`).
 * Keeps this page focused purely on extensions for end users — notifications (Webhooks)
 * live under Settings, and per-instance schedules/event triggers live inside Instance Detail.
 */
export function ExtensionsPage() {
  const { t, dark, locale } = useUiStore();
  const isZh = locale === "zh-CN";
  const { client, connState } = useMfpStore();
  const [tab, setTab] = useState<ExtensionTab>("installed");
  const [search, setSearch] = useState("");
  const [targetFilter, setTargetFilter] = useState<"all" | "client" | "daemon">("all");
  const [entries, setEntries] = useState<RegistryEntryView[]>([]);
  const [activeExtId, setActiveExtId] = useState<string | null>(null);
  const [detailEntry, setDetailEntry] = useState<RegistryEntryView | null>(null);
  const [loading, setLoading] = useState(false);

  async function refresh() {
    if (!client) return;
    setLoading(true);
    try {
      const r = await client.request<{ entries: RegistryEntryView[] }>("mcsl.registry.list", {});
      setEntries(r.entries ?? []);
    } catch {
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (connState === "connected") void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, connState]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (targetFilter === "client" && !(e.manifest.ui_entry_url ?? e.manifest.frontend_url)) {
        return false;
      }
      if (targetFilter === "daemon" && !e.categories.some((c) => c.toLowerCase().includes("daemon"))) {
        return false;
      }
      if (!q) return true;
      return (
        e.manifest.name.toLowerCase().includes(q) ||
        (e.manifest.description ?? "").toLowerCase().includes(q) ||
        e.categories.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [entries, search, targetFilter]);

  const activeEntry = activeExtId
    ? entries.find((e) => e.manifest.id === activeExtId) ?? null
    : null;
  const activeUiUrl = activeEntry?.manifest.ui_entry_url ?? activeEntry?.manifest.frontend_url;

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={tab === "installed" ? "primary" : "ghost"}
            onClick={() => setTab("installed")}
          >
            <Package className="h-3.5 w-3.5" />
            {t("extensions.tab.installed")}
          </Button>
          <Button
            size="sm"
            variant={tab === "marketplace" ? "primary" : "ghost"}
            onClick={() => setTab("marketplace")}
          >
            <Store className="h-3.5 w-3.5" />
            {t("extensions.tab.marketplace")}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(["all", "client", "daemon"] as const).map((tf) => (
            <Button
              key={tf}
              size="sm"
              variant={targetFilter === tf ? "secondary" : "ghost"}
              onClick={() => setTargetFilter(tf)}
            >
              {tf === "all"
                ? isZh ? "全部" : "All"
                : tf === "client"
                  ? isZh ? "前端扩展" : "Client"
                  : isZh ? "守护进程" : "Daemon"}
            </Button>
          ))}
          <div className="w-48">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isZh ? "搜索扩展..." : "Search extensions..."}
            />
          </div>
          <Button size="sm" onClick={() => void refresh()} disabled={connState !== "connected" || loading}>
            <RefreshCw className="h-3.5 w-3.5" />
            {t("action.refresh")}
          </Button>
        </div>
      </div>

      <motion.div
        key={tab}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className="space-y-4"
      >
        {filtered.length === 0 ? (
          <Card className="space-y-3 p-8 text-center">
            <EmptyState
              message={
                tab === "installed"
                  ? isZh
                    ? "当前还没有安装任何扩展。"
                    : "No extensions installed yet."
                  : t("extensions.marketplace_empty")
              }
            />
            {tab === "installed" && (
              <div className="flex justify-center">
                <Button size="sm" variant="primary" onClick={() => setTab("marketplace")}>
                  <Store className="h-3.5 w-3.5" />
                  {isZh ? "浏览扩展市场" : "Browse Marketplace"}
                </Button>
              </div>
            )}
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {filtered.map((entry) => {
              const uiUrl = entry.manifest.ui_entry_url ?? entry.manifest.frontend_url;
              const isOpen = activeExtId === entry.manifest.id;
              return (
                <Card key={entry.manifest.id} className="flex h-full flex-col gap-2.5 p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-base font-semibold">{entry.manifest.name}</div>
                      {entry.categories.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {entry.categories.map((cat) => (
                            <Badge key={cat} tone="neutral">
                              {cat}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                    <Badge tone={entry.verified ? "success" : "neutral"}>
                      v{entry.manifest.version}
                    </Badge>
                  </div>

                  {entry.manifest.description && (
                    <p className="text-sm text-[var(--muted)]">{entry.manifest.description}</p>
                  )}

                  <div className="mt-auto flex flex-wrap gap-2 pt-2">
                    <Button size="sm" variant="ghost" onClick={() => setDetailEntry(entry)}>
                      <Info className="h-3.5 w-3.5" />
                      {isZh ? "详情" : "Details"}
                    </Button>
                    {uiUrl && (
                      <Button
                        size="sm"
                        variant={isOpen ? "secondary" : "primary"}
                        onClick={() => setActiveExtId(isOpen ? null : entry.manifest.id)}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        {t(isOpen ? "extensions.close_ui" : "extensions.open_ui")}
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        {activeEntry && activeUiUrl && (
          <Card className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">{activeEntry.manifest.name}</span>
              <Button size="sm" variant="ghost" onClick={() => setActiveExtId(null)}>
                {t("extensions.close_ui")}
              </Button>
            </div>
            <ExtensionFrame
              pluginId={activeEntry.manifest.id}
              entryUrl={activeUiUrl}
              title={activeEntry.manifest.name}
              theme={dark ? "dark" : "light"}
              locale={locale}
            />
          </Card>
        )}

        <p className="text-xs text-[var(--muted)]">
          {isZh ? (
            <>
              提示：消息通知（Webhook）可在{" "}
              <Link to="/settings" className="font-medium text-[var(--brand-text)] hover:underline">
                设置
              </Link>{" "}
              中配置；计划任务与事件触发规则可在各{" "}
              <Link to="/instances" className="font-medium text-[var(--brand-text)] hover:underline">
                实例详情
              </Link>{" "}
              中可视化管理。
            </>
          ) : (
            <>
              Tip: Configure notifications (Webhooks) in{" "}
              <Link to="/settings" className="font-medium text-[var(--brand-text)] hover:underline">
                Settings
              </Link>
              ; manage scheduled tasks and event triggers inside each{" "}
              <Link to="/instances" className="font-medium text-[var(--brand-text)] hover:underline">
                instance&apos;s detail page
              </Link>
              .
            </>
          )}
        </p>
      </motion.div>

      {/* Extension Detail Modal */}
      <Modal
        isOpen={detailEntry !== null}
        onOpenChange={(open) => !open && setDetailEntry(null)}
      >
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <Modal.Header>
                <Modal.Heading className="flex items-center gap-2">
                  <span>{detailEntry?.manifest.name}</span>
                  {detailEntry?.verified && (
                    <Badge tone="success">
                      <ShieldCheck className="mr-1 inline h-3 w-3" />
                      {isZh ? "已验签" : "Verified"}
                    </Badge>
                  )}
                </Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 text-sm">
                <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
                  <span className="text-[var(--muted)]">ID</span>
                  <span className="font-mono">{detailEntry?.manifest.id}</span>
                  <span className="text-[var(--muted)]">{isZh ? "版本" : "Version"}</span>
                  <span className="font-mono">v{detailEntry?.manifest.version}</span>
                  <span className="text-[var(--muted)]">{isZh ? "分类" : "Categories"}</span>
                  <span>{detailEntry?.categories.join(", ") || "-"}</span>
                </div>
                {detailEntry?.manifest.description && (
                  <p className="text-xs leading-relaxed text-[var(--muted)]">
                    {detailEntry.manifest.description}
                  </p>
                )}
              </Modal.Body>
              <Modal.Footer>
                <Button variant="ghost" onClick={() => setDetailEntry(null)}>
                  {t("action.cancel")}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </section>
  );
}
