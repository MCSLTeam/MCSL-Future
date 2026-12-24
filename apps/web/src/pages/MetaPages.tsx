import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  Download,
  ExternalLink,
  Languages,
  LogOut,
  Palette,
  Play,
  Plus,
  RotateCcw,
  Shield,
  Terminal,
  Trash2,
  UserPlus,
  Users,
  Zap,
} from "lucide-react";
import { Link } from "react-router-dom";

import { LOCALE_LABELS, SUPPORTED_LOCALES, type Locale } from "@mcslteam/mcsl-locales";
import { PROTOCOL_VERSION } from "@mcslteam/mcsl-protocol-ts";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Input,
  Label,
  ListBox,
  Select,
} from "@mcslteam/mcsl-ui-kit";

import type { WebhookRecord } from "../api/types.ts";
import { McslLogo } from "../components/McslLogo.tsx";
import { getDownloadProviders } from "../providers/downloadProviders.ts";
import { useAuthStore, type AuthUser, type UserRole } from "../stores/authStore.ts";
import { useMfpStore } from "../stores/mfpStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

const EVENT_OPTIONS = [
  { id: "instance.started", zh: "实例启动", en: "Instance Started" },
  { id: "instance.stopped", zh: "实例停止", en: "Instance Stopped" },
  { id: "instance.created", zh: "创建实例", en: "Instance Created" },
  { id: "instance.removed", zh: "删除实例", en: "Instance Removed" },
  { id: "backup.completed", zh: "备份完成", en: "Backup Completed" },
  { id: "lock.changed", zh: "锁状态变更", en: "Lock Changed" },
] as const;

const AUTOMATION_ACTIONS = [
  { id: "backup", zh: "创建备份", en: "Create Backup" },
  { id: "stop", zh: "停止实例", en: "Stop Instance" },
  { id: "notify", zh: "发送通知", en: "Send Notification" },
] as const;

export function SettingsPage() {
  const {
    locale,
    themeMode,
    defaultDownloadProvider,
    defaultAutoEula,
    defaultOfflineMode,
    useLoaderMirrors,
    instanceDoubleClickAction,
    downloadThreads,
    downloadErrorAction,
    setLocale,
    setThemeMode,
    setDefaultDownloadProvider,
    setPref,
    setSetupDone,
    t,
  } = useUiStore();
  const isZh = locale === "zh-CN";
  const downloadProviders = getDownloadProviders();
  const { requireAuth, user, logout, authHeaders } = useAuthStore();
  const { client, connState, instances } = useMfpStore();
  const isAdmin = user?.role === "admin";

  const [users, setUsers] = useState<AuthUser[]>([]);
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("operator");
  const [userError, setUserError] = useState<string | null>(null);

  // User-friendly Webhook notifications state
  const [webhooks, setWebhooks] = useState<WebhookRecord[]>([]);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookEvents, setWebhookEvents] = useState<string[]>([
    "instance.started",
    "instance.stopped",
    "backup.completed",
  ]);
  const [webhookNotice, setWebhookNotice] = useState<string | null>(null);

  // User-friendly Quick Automation state (zero raw JSON)
  const [autoName, setAutoName] = useState("");
  const [autoInstanceId, setAutoInstanceId] = useState("");
  const [autoActions, setAutoActions] = useState<string[]>(["backup", "notify"]);
  const [autoNotice, setAutoNotice] = useState<string | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    if (!requireAuth || !isAdmin) return;
    const res = await fetch("/api/client/users", {
      credentials: "same-origin",
      headers: authHeaders(),
    });
    if (res.ok) {
      const data = (await res.json()) as { users: AuthUser[] };
      setUsers(data.users ?? []);
    }
  }, [requireAuth, isAdmin, authHeaders]);

  const loadWebhooks = useCallback(async () => {
    if (!client || connState !== "connected") return;
    try {
      const res = await client.request<{ webhooks: WebhookRecord[] }>("mcsl.webhook.list", {});
      setWebhooks(res.webhooks ?? []);
    } catch {
      setWebhooks([]);
    }
  }, [client, connState]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    void loadWebhooks();
  }, [loadWebhooks]);

  useEffect(() => {
    if (!autoInstanceId && instances.length > 0) {
      setAutoInstanceId(instances[0].id);
    }
  }, [instances, autoInstanceId]);

  function toggleEvent(eventId: string) {
    setWebhookEvents((prev) =>
      prev.includes(eventId) ? prev.filter((id) => id !== eventId) : [...prev, eventId],
    );
  }

  function toggleAutoAction(actionId: string) {
    setAutoActions((prev) =>
      prev.includes(actionId) ? prev.filter((id) => id !== actionId) : [...prev, actionId],
    );
  }

  async function handleAddWebhook(e: React.FormEvent) {
    e.preventDefault();
    if (!client || !webhookUrl.trim() || webhookEvents.length === 0) return;
    setWebhookNotice(null);
    await client.request("mcsl.webhook.upsert", {
      url: webhookUrl.trim(),
      events: webhookEvents,
      enabled: true,
    });
    setWebhookUrl("");
    setWebhookNotice(isZh ? "已添加通知地址。" : "Notification webhook added.");
    await loadWebhooks();
  }

  async function handleDeleteWebhook(id: string) {
    if (!client) return;
    await client.request("mcsl.webhook.delete", { id });
    await loadWebhooks();
  }

  async function handleRunQuickAutomation(e: React.FormEvent) {
    e.preventDefault();
    if (!client || autoActions.length === 0) return;
    setAutoError(null);
    setAutoNotice(null);
    try {
      const applied = await client.request<{
        intent: { id: string; confirm_token: string };
      }>("mcsl.automation.apply", {
        name: autoName.trim() || (isZh ? "快捷自动化" : "Quick Automation"),
        instance_id: autoInstanceId || undefined,
        definition: { actions: autoActions },
        enabled: true,
      });
      await client.request("mcsl.automation.intent.confirm", {
        intent_id: applied.intent.id,
        confirm_token: applied.intent.confirm_token,
      });
      await client.request("mcsl.automation.intent.execute", {
        intent_id: applied.intent.id,
      });
      setAutoName("");
      setAutoNotice(isZh ? "自动化操作已执行。" : "Automation task executed.");
    } catch (err) {
      setAutoError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setUserError(null);
    const res = await fetch("/api/client/users", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ username: newUsername, password: newPassword, role: newRole }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setUserError(data.error ?? `HTTP ${res.status}`);
      return;
    }
    setNewUsername("");
    setNewPassword("");
    await loadUsers();
  }

  async function handleDeleteUser(id: string) {
    setUserError(null);
    const res = await fetch(`/api/client/users/${encodeURIComponent(id)}`, {
      method: "DELETE",
      credentials: "same-origin",
      headers: authHeaders(),
    });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      setUserError(data.error ?? `HTTP ${res.status}`);
      return;
    }
    await loadUsers();
  }

  const eventLabel = (id: string) => {
    const found = EVENT_OPTIONS.find((e) => e.id === id);
    return found ? (isZh ? found.zh : found.en) : id;
  };

  return (
    <section className="space-y-6">
      {/* Appearance & Language */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted)]">
          {t("settings.group.appearance")}
        </h2>

        <Card className="flex-row flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex min-w-0 items-center gap-3">
            <Languages className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
            <div className="min-w-0">
              <div className="text-sm font-medium">{t("settings.language")}</div>
              <div className="text-xs text-[var(--muted)]">{t("settings.language.desc")}</div>
            </div>
          </div>
          <div className="w-40 shrink-0">
            <Select
              fullWidth
              selectedKey={locale}
              onSelectionChange={(key) => {
                if (key) setLocale(String(key) as Locale);
              }}
            >
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {SUPPORTED_LOCALES.map((loc) => (
                    <ListBox.Item key={loc} id={loc} textValue={LOCALE_LABELS[loc]}>
                      {LOCALE_LABELS[loc]}
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </div>
        </Card>

        <Card className="flex-row flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex min-w-0 items-center gap-3">
            <Palette className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
            <div className="min-w-0">
              <div className="text-sm font-medium">{t("settings.theme")}</div>
              <div className="text-xs text-[var(--muted)]">{t("settings.theme.desc")}</div>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              size="sm"
              variant={themeMode === "light" ? "primary" : "secondary"}
              onClick={() => setThemeMode("light")}
            >
              {t("settings.theme.light")}
            </Button>
            <Button
              size="sm"
              variant={themeMode === "dark" ? "primary" : "secondary"}
              onClick={() => setThemeMode("dark")}
            >
              {t("settings.theme.dark")}
            </Button>
            <Button
              size="sm"
              variant={themeMode === "system" ? "primary" : "secondary"}
              onClick={() => setThemeMode("system")}
            >
              {isZh ? "跟随系统" : "System"}
            </Button>
          </div>
        </Card>

        <Card className="flex-row flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex min-w-0 items-center gap-3">
            <Download className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
            <div className="min-w-0">
              <div className="text-sm font-medium">
                {isZh ? "默认下载源" : "Default Download Provider"}
              </div>
              <div className="text-xs text-[var(--muted)]">
                {isZh
                  ? "打开资源下载页面时默认选中的核心镜像源。"
                  : "Mirror selected by default when opening the Downloads browser."}
              </div>
            </div>
          </div>
          <div className="w-44 shrink-0">
            <Select
              fullWidth
              selectedKey={defaultDownloadProvider}
              onSelectionChange={(key) => {
                if (key) setDefaultDownloadProvider(String(key));
              }}
            >
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {downloadProviders.map((p) => (
                    <ListBox.Item key={p.id} id={p.id} textValue={p.displayName}>
                      {p.displayName}
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </div>
        </Card>

        <Card className="space-y-4 p-5">
          <div className="text-sm font-medium">
            {isZh ? "新建实例与下载默认偏好" : "Creation & Download Defaults"}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-3 text-xs">
            <Checkbox
              isSelected={defaultAutoEula}
              onChange={(v) => setPref("defaultAutoEula", v)}
            >
              <Checkbox.Content className="flex items-center gap-1.5">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label className="text-xs">
                  {isZh ? "默认自动同意 Minecraft EULA" : "Auto-accept Minecraft EULA"}
                </Label>
              </Checkbox.Content>
            </Checkbox>
            <Checkbox
              isSelected={defaultOfflineMode}
              onChange={(v) => setPref("defaultOfflineMode", v)}
            >
              <Checkbox.Content className="flex items-center gap-1.5">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label className="text-xs">
                  {isZh ? "默认关闭正版验证 (online-mode=false)" : "Auto-disable online-mode"}
                </Label>
              </Checkbox.Content>
            </Checkbox>
            <Checkbox
              isSelected={useLoaderMirrors}
              onChange={(v) => setPref("useLoaderMirrors", v)}
            >
              <Checkbox.Content className="flex items-center gap-1.5">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label className="text-xs">
                  {isZh ? "Forge / Fabric / NeoForge / Quilt 默认使用镜像源" : "Use mirrors for mod loaders"}
                </Label>
              </Checkbox.Content>
            </Checkbox>
          </div>
          <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "双击实例卡片默认打开" : "Instance Double-Click"}
              </Label>
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant={instanceDoubleClickAction === "board" ? "primary" : "secondary"}
                  onClick={() => setPref("instanceDoubleClickAction", "board")}
                >
                  {isZh ? "概览" : "Board"}
                </Button>
                <Button
                  size="sm"
                  variant={instanceDoubleClickAction === "console" ? "primary" : "secondary"}
                  onClick={() => setPref("instanceDoubleClickAction", "console")}
                >
                  {isZh ? "控制台" : "Console"}
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "下载并发线程数" : "Download Threads"}
              </Label>
              <Input
                type="number"
                min={1}
                max={16}
                value={String(downloadThreads)}
                onChange={(e) =>
                  setPref("downloadThreads", Math.max(1, Math.min(16, Number(e.target.value) || 4)))
                }
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "下载失败时" : "On Download Error"}
              </Label>
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant={downloadErrorAction === "retry" ? "primary" : "secondary"}
                  onClick={() => setPref("downloadErrorAction", "retry")}
                >
                  {isZh ? "自动重试" : "Retry"}
                </Button>
                <Button
                  size="sm"
                  variant={downloadErrorAction === "stop" ? "primary" : "secondary"}
                  onClick={() => setPref("downloadErrorAction", "stop")}
                >
                  {isZh ? "停止" : "Stop"}
                </Button>
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Notifications (Webhooks) & Quick Automation */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted)]">
          {t("settings.group.notifications")}
        </h2>

        <Card className="space-y-4 p-5">
          <div className="flex items-start gap-3">
            <Bell className="mt-0.5 h-5 w-5 shrink-0 text-[var(--brand-text)]" />
            <div>
              <div className="text-sm font-medium">
                {isZh ? "消息通知（Webhook）" : "Notifications (Webhook)"}
              </div>
              <div className="text-xs text-[var(--muted)]">
                {isZh
                  ? "当服务器启动、停止或备份完成时，自动向钉钉、飞书、Discord 或自定义地址推送消息。"
                  : "Send automatic alerts to Discord, Slack, Feishu, DingTalk, or any custom URL when server events occur."}
              </div>
            </div>
          </div>

          <form onSubmit={(e) => void handleAddWebhook(e)} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <div className="min-w-56 flex-1">
                <Input
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://example.com/webhook"
                />
              </div>
              <Button
                type="submit"
                variant="primary"
                disabled={connState !== "connected" || !webhookUrl.trim() || webhookEvents.length === 0}
              >
                <Plus className="h-4 w-4" />
                {isZh ? "添加通知" : "Add Webhook"}
              </Button>
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {EVENT_OPTIONS.map((ev) => (
                <Checkbox
                  key={ev.id}
                  isSelected={webhookEvents.includes(ev.id)}
                  onChange={() => toggleEvent(ev.id)}
                >
                  <Checkbox.Content className="flex items-center gap-1.5">
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <Label className="text-xs">{isZh ? ev.zh : ev.en}</Label>
                  </Checkbox.Content>
                </Checkbox>
              ))}
            </div>
          </form>

          {webhookNotice && <p className="text-xs text-[var(--brand-text)]">{webhookNotice}</p>}

          {webhooks.length === 0 ? (
            <EmptyState
              message={isZh ? "暂未配置消息通知地址。" : "No notification webhooks configured yet."}
            />
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {webhooks.map((w) => (
                <li
                  key={w.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="truncate font-mono text-xs">{w.url}</div>
                    <div className="flex flex-wrap gap-1">
                      {(w.events ?? []).map((evId) => (
                        <Badge key={evId} tone="neutral">
                          {eventLabel(evId)}
                        </Badge>
                      ))}
                    </div>
                  </div>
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

        <Card className="space-y-4 p-5">
          <div className="flex items-start gap-3">
            <Zap className="mt-0.5 h-5 w-5 shrink-0 text-[var(--brand-text)]" />
            <div>
              <div className="text-sm font-medium">
                {isZh ? "快捷自动化" : "Quick Automation"}
              </div>
              <div className="text-xs text-[var(--muted)]">
                {isZh ? (
                  <>
                    无需编写 JSON，直接选择目标实例与操作一键执行；定时任务与事件触发规则请在{" "}
                    <Link
                      to="/instances"
                      className="font-medium text-[var(--brand-text)] hover:underline"
                    >
                      实例详情
                    </Link>{" "}
                    中管理。
                  </>
                ) : (
                  <>
                    Run common actions in one click with no JSON required. For per-instance
                    schedules and event triggers, open an{" "}
                    <Link
                      to="/instances"
                      className="font-medium text-[var(--brand-text)] hover:underline"
                    >
                      instance&apos;s detail page
                    </Link>
                    .
                  </>
                )}
              </div>
            </div>
          </div>

          <form onSubmit={(e) => void handleRunQuickAutomation(e)} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs font-medium">
                  {isZh ? "任务名称（可选）" : "Task Name (optional)"}
                </Label>
                <Input
                  value={autoName}
                  onChange={(e) => setAutoName(e.target.value)}
                  placeholder={isZh ? "例如：维护前备份并通知" : "e.g. Pre-maintenance backup"}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium">
                  {isZh ? "目标实例" : "Target Instance"}
                </Label>
                <Select
                  fullWidth
                  selectedKey={autoInstanceId || "__none__"}
                  onSelectionChange={(key) =>
                    setAutoInstanceId(key === "__none__" || !key ? "" : String(key))
                  }
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item
                        id="__none__"
                        textValue={isZh ? "全局（不指定实例）" : "Global (no instance)"}
                      >
                        {isZh ? "全局（不指定实例）" : "Global (no instance)"}
                      </ListBox.Item>
                      {instances.map((inst) => (
                        <ListBox.Item key={inst.id} id={inst.id} textValue={inst.name}>
                          {inst.name}
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {AUTOMATION_ACTIONS.map((act) => {
                  const selected = autoActions.includes(act.id);
                  return (
                    <Button
                      key={act.id}
                      type="button"
                      size="sm"
                      variant={selected ? "primary" : "secondary"}
                      onClick={() => toggleAutoAction(act.id)}
                    >
                      {isZh ? act.zh : act.en}
                    </Button>
                  );
                })}
              </div>
              <Button
                type="submit"
                size="sm"
                variant="primary"
                disabled={connState !== "connected" || autoActions.length === 0}
              >
                <Play className="h-3.5 w-3.5" />
                {isZh ? "立即执行" : "Run Now"}
              </Button>
            </div>
          </form>

          {autoNotice && <p className="text-xs text-[var(--brand-text)]">{autoNotice}</p>}
          {autoError && <p className="text-xs text-rose-500">{autoError}</p>}
        </Card>
      </div>

      {/* System & Accounts */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted)]">
          {t("settings.group.system")}
        </h2>

        <Card className="flex-row flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex min-w-0 items-center gap-3">
            <RotateCcw className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
            <div className="min-w-0">
              <div className="text-sm font-medium">{t("settings.reset_setup")}</div>
              <div className="text-xs text-[var(--muted)]">{t("settings.reset_setup.desc")}</div>
            </div>
          </div>
          <Button size="sm" onClick={() => setSetupDone(false)}>
            {t("settings.reset_setup")}
          </Button>
        </Card>

        {requireAuth && user && (
          <Card className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Users className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
                <div>
                  <div className="text-sm font-medium">{t("auth.rbac_title")}</div>
                  <div className="text-xs text-[var(--muted)]">
                    {user.username} · {user.role}
                  </div>
                </div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => void logout()}>
                <LogOut className="h-3.5 w-3.5" />
                {t("auth.sign_out")}
              </Button>
            </div>

            {isAdmin && (
              <>
                <form
                  onSubmit={(e) => void handleCreateUser(e)}
                  className="grid grid-cols-1 gap-2 sm:grid-cols-4"
                >
                  <Input
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder={t("auth.username")}
                    required
                  />
                  <Input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t("auth.password_hint")}
                    required
                  />
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                    className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                  >
                    <option value="admin">admin</option>
                    <option value="operator">operator</option>
                    <option value="viewer">viewer</option>
                  </select>
                  <Button type="submit" size="sm" variant="primary">
                    <UserPlus className="h-3.5 w-3.5" />
                    {t("auth.add_user")}
                  </Button>
                </form>
                {userError && <p className="text-xs text-rose-500">{userError}</p>}
                <ul className="divide-y divide-[var(--border)]">
                  {users.map((u) => (
                    <li key={u.id} className="flex items-center justify-between py-2 text-sm">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{u.username}</span>
                        <Badge tone={u.role === "admin" ? "primary" : "neutral"}>{u.role}</Badge>
                      </div>
                      <Button
                        size="sm"
                        variant="danger"
                        isIconOnly
                        title={t("action.delete")}
                        onClick={() => void handleDeleteUser(u.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        )}
      </div>
    </section>
  );
}

export function HelpPage() {
  const { t } = useUiStore();
  const { discoveredRpcCount } = useMfpStore();

  return (
    <section className="space-y-5">
      <Card className="flex-row items-center gap-4 p-6">
        <McslLogo className="h-12 w-12 shrink-0" />
        <div className="min-w-0">
          <div className="text-lg font-bold">
            {t("app.name")} <span className="text-[var(--brand-text)]">{t("app.brand")}</span>
          </div>
          <p className="text-sm text-[var(--muted)]">{t("app.tagline")}</p>
        </div>
      </Card>

      <div className="space-y-3">
        <Card className="flex-row flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex items-center gap-3">
            <Terminal className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
            <span className="text-sm font-medium">{t("home.metric.protocol")}</span>
          </div>
          <span className="font-mono text-sm font-semibold">v{PROTOCOL_VERSION}</span>
        </Card>

        <Card className="flex-row flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex items-center gap-3">
            <Terminal className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
            <span className="text-sm font-medium">{t("help.rpc_count")}</span>
          </div>
          <span className="font-mono text-sm font-semibold">{discoveredRpcCount || 106}</span>
        </Card>

        <Card className="space-y-2 p-5">
          <div className="flex items-center gap-3">
            <Shield className="h-5 w-5 shrink-0 text-[var(--brand-text)]" />
            <span className="text-sm font-medium">{t("help.cla")}</span>
          </div>
          <p className="text-sm text-[var(--muted)]">{t("help.license")}</p>
          <div className="flex flex-wrap gap-4 pt-1">
            <a
              href="https://github.com/MCSLTeam/MCSL-Future"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sm font-medium text-[var(--brand-text)] hover:underline"
            >
              <span>GitHub</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <a
              href="https://github.com/MCSLTeam/MCSL-Future/issues"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sm font-medium text-[var(--brand-text)] hover:underline"
            >
              <span>Issues</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <a
              href="https://github.com/MCSLTeam/MCServerLauncher-Future/blob/master/CLA.md"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sm font-medium text-[var(--brand-text)] hover:underline"
            >
              <span>{t("help.cla")}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </Card>
        <details className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <summary className="cursor-pointer text-sm font-medium">
            {t("help.cla") === "Contributor License Agreement"
              ? "Acknowledgments & Open Source Components"
              : "致谢与开源组件"}
          </summary>
          <div className="mt-3 grid grid-cols-1 gap-2 text-xs text-[var(--muted)] sm:grid-cols-2">
            <div><strong className="text-[var(--foreground)]">bangbang93</strong> — BMCLAPI</div>
            <div><strong className="text-[var(--foreground)]">iNKORE Studios</strong> — UI Design Reference</div>
            <div><strong className="text-[var(--foreground)]">FastMirror / RainYun / Polars</strong> — Mirrors</div>
            <div><strong className="text-[var(--foreground)]">Rust / Axum / Tokio / SeaORM</strong> — Backend</div>
            <div><strong className="text-[var(--foreground)]">React / HeroUI / xterm.js / Monaco</strong> — WebUI</div>
            <div><strong className="text-[var(--foreground)]">Lucide / Framer Motion</strong> — Icons & Motion</div>
          </div>
        </details>
      </div>
    </section>
  );
}
