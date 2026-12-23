import { Suspense, lazy, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Play, Plus, RefreshCw, Trash2 } from "lucide-react";

import { Badge, Button, Card, EmptyState, Input, Label } from "@mcslteam/mcsl-ui-kit";

const CodeEditor = lazy(() => import("../components/CodeEditor.tsx"));

import type { WebhookRecord } from "../api/types.ts";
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

type ExtensionTab = "installed" | "webhooks" | "automation" | "marketplace";

export function ExtensionsPage() {
  const { t, dark, locale } = useUiStore();
  const { client, connState } = useMfpStore();
  const [tab, setTab] = useState<ExtensionTab>("installed");
  const [hooks, setHooks] = useState<string[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookRecord[]>([]);
  const [registryEntries, setRegistryEntries] = useState<RegistryEntryView[]>([]);
  const [activeExtId, setActiveExtId] = useState<string | null>(null);
  const [url, setUrl] = useState("");

  // Automation rule state
  const [autoName, setAutoName] = useState("nightly-backup-intent");
  const [autoDef, setAutoDef] = useState(
    JSON.stringify({ actions: ["notify"] }, null, 2),
  );
  const [autoStatus, setAutoStatus] = useState<string | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);

  async function refresh() {
    if (!client) return;
    const h = await client.request<{ hooks: string[] }>("mcsl.hook.list", {});
    setHooks(h.hooks ?? []);
    const w = await client.request<{ webhooks: WebhookRecord[] }>("mcsl.webhook.list", {});
    setWebhooks(w.webhooks ?? []);
    try {
      const r = await client.request<{ entries: RegistryEntryView[] }>("mcsl.registry.list", {});
      setRegistryEntries(r.entries ?? []);
    } catch {
      // ignore if daemon does not expose registry yet
    }
  }

  useEffect(() => {
    if (connState === "connected") void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, connState]);

  async function handleAddWebhook(e: React.FormEvent) {
    e.preventDefault();
    if (!client || !url.trim()) return;
    await client.request("mcsl.webhook.upsert", {
      url: url.trim(),
      events: hooks,
      enabled: true,
    });
    setUrl("");
    await refresh();
  }

  async function handleDeleteWebhook(id: string) {
    if (!client) return;
    await client.request("mcsl.webhook.delete", { id });
    await refresh();
  }

  async function handleValidateAutomation() {
    if (!client) return;
    setAutoError(null);
    setAutoStatus(null);
    try {
      const parsed = JSON.parse(autoDef) as Record<string, unknown>;
      const res = await client.request<{ valid: boolean; error?: string }>(
        "mcsl.automation.validate",
        { definition: parsed },
      );
      if (res.valid) {
        setAutoStatus(t("extensions.automation.valid"));
      } else {
        setAutoError(res.error ?? t("common.error"));
      }
    } catch (err) {
      setAutoError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleApplyAutomation() {
    if (!client) return;
    setAutoError(null);
    setAutoStatus(null);
    try {
      const parsed = JSON.parse(autoDef) as Record<string, unknown>;
      const applied = await client.request<{
        intent: { id: string; confirm_token: string };
      }>("mcsl.automation.apply", {
        name: autoName.trim() || "automation",
        definition: parsed,
        enabled: true,
      });
      await client.request("mcsl.automation.intent.confirm", {
        intent_id: applied.intent.id,
        confirm_token: applied.intent.confirm_token,
      });
      await client.request("mcsl.automation.intent.execute", {
        intent_id: applied.intent.id,
      });
      setAutoStatus(t("extensions.automation.executed"));
    } catch (err) {
      setAutoError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["installed", "extensions.tab.installed"],
              ["webhooks", "extensions.tab.webhooks"],
              ["automation", "extensions.tab.automation"],
              ["marketplace", "extensions.tab.marketplace"],
            ] as const
          ).map(([id, labelKey]) => (
            <Button
              key={id}
              size="sm"
              variant={tab === id ? "primary" : "ghost"}
              onClick={() => setTab(id)}
            >
              {t(labelKey)}
            </Button>
          ))}
        </div>
        <Button size="sm" onClick={() => void refresh()} disabled={connState !== "connected"}>
          <RefreshCw className="h-3.5 w-3.5" />
          {t("action.refresh")}
        </Button>
      </div>

      <motion.div
        key={tab}
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      >
        {tab === "installed" && (
          <Card className="p-5">
            <h2 className="text-sm font-semibold">{t("extensions.hooks_title")}</h2>
            {hooks.length === 0 ? (
              <EmptyState message={t("extensions.empty")} />
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                {hooks.map((hook) => (
                  <Badge key={hook} tone="primary">
                    {hook}
                  </Badge>
                ))}
              </div>
            )}
          </Card>
        )}

        {tab === "webhooks" && (
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold">{t("extensions.webhooks_title")}</h2>
            <form onSubmit={(e) => void handleAddWebhook(e)} className="flex gap-2">
              <Input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={t("extensions.webhook_url")}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={connState !== "connected" || !url.trim()}
              >
                <Plus className="h-4 w-4" />
                {t("action.add")}
              </Button>
            </form>
            {webhooks.length === 0 ? (
              <EmptyState message={t("extensions.webhooks_empty")} />
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {webhooks.map((w) => (
                  <li key={w.id} className="flex items-center justify-between py-2.5 text-sm">
                    <span className="font-mono text-xs">{w.url}</span>
                    <Button
                      size="sm"
                      variant="danger"
                      isIconOnly
                      title={t("action.delete")}
                      onClick={() => void handleDeleteWebhook(w.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {tab === "automation" && (
          <Card className="space-y-4 p-5">
            <p className="text-xs text-[var(--muted)]">{t("extensions.automation.empty")}</p>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">{t("extensions.automation.name")}</Label>
              <Input value={autoName} onChange={(e) => setAutoName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">{t("extensions.automation.definition")}</Label>
              <Suspense
                fallback={
                  <div className="p-8 text-center text-xs text-[var(--muted)]">
                    {t("detail.files.editor_loading")}
                  </div>
                }
              >
                <CodeEditor
                  language="json"
                  value={autoDef}
                  onChange={setAutoDef}
                  height="260px"
                />
              </Suspense>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                onClick={() => void handleValidateAutomation()}
                disabled={connState !== "connected"}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {t("extensions.automation.validate")}
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => void handleApplyAutomation()}
                disabled={connState !== "connected"}
              >
                <Play className="h-3.5 w-3.5" />
                {t("extensions.automation.apply")}
              </Button>
            </div>
            {autoStatus && <p className="text-xs text-[var(--brand-text)]">{autoStatus}</p>}
            {autoError && <p className="text-xs text-rose-500">{autoError}</p>}
          </Card>
        )}

        {tab === "marketplace" &&
          (registryEntries.length === 0 ? (
            <Card>
              <EmptyState message={t("extensions.marketplace_empty")} />
            </Card>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {registryEntries.map((entry) => {
                  const uiUrl = entry.manifest.ui_entry_url ?? entry.manifest.frontend_url;
                  const isOpen = activeExtId === entry.manifest.id;
                  return (
                    <Card key={entry.manifest.id} className="space-y-2 p-5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{entry.manifest.name}</span>
                        <Badge tone={entry.verified ? "success" : "neutral"}>
                          v{entry.manifest.version}
                        </Badge>
                      </div>
                      <div className="font-mono text-xs text-[var(--muted)]">
                        {entry.manifest.id}
                      </div>
                      {entry.manifest.description && (
                        <p className="text-sm text-[var(--muted)]">{entry.manifest.description}</p>
                      )}
                      {uiUrl && (
                        <div className="pt-1">
                          <Button
                            size="sm"
                            variant={isOpen ? "primary" : "ghost"}
                            onClick={() => setActiveExtId(isOpen ? null : entry.manifest.id)}
                          >
                            {t(isOpen ? "extensions.close_ui" : "extensions.open_ui")}
                          </Button>
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
              {activeExtId &&
                (() => {
                  const selected = registryEntries.find((e) => e.manifest.id === activeExtId);
                  const uiUrl = selected?.manifest.ui_entry_url ?? selected?.manifest.frontend_url;
                  if (!selected || !uiUrl) return null;
                  return (
                    <Card className="space-y-3 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold">{selected.manifest.name}</span>
                        <Button size="sm" variant="ghost" onClick={() => setActiveExtId(null)}>
                          {t("extensions.close_ui")}
                        </Button>
                      </div>
                      <ExtensionFrame
                        pluginId={selected.manifest.id}
                        entryUrl={uiUrl}
                        title={selected.manifest.name}
                        theme={dark ? "dark" : "light"}
                        locale={locale}
                      />
                    </Card>
                  );
                })()}
            </div>
          ))}
      </motion.div>
    </section>
  );
}
