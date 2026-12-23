import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Languages, LogOut, Palette, RotateCcw, Shield, Terminal, Trash2, UserPlus, Users } from "lucide-react";

import { LOCALE_LABELS, SUPPORTED_LOCALES, type Locale } from "@mcslteam/mcsl-locales";
import { PROTOCOL_VERSION } from "@mcslteam/mcsl-protocol-ts";
import { Badge, Button, Card, Input, ListBox, Select } from "@mcslteam/mcsl-ui-kit";

import { useAuthStore, type AuthUser, type UserRole } from "../stores/authStore.ts";
import { useMfpStore } from "../stores/mfpStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

export function SettingsPage() {
  const { locale, dark, setLocale, setDark, setSetupDone, t } = useUiStore();
  const { requireAuth, user, logout, authHeaders } = useAuthStore();
  const isZh = locale === "zh-CN";
  const isAdmin = user?.role === "admin";

  const [users, setUsers] = useState<AuthUser[]>([]);
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("operator");
  const [userError, setUserError] = useState<string | null>(null);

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

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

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

  return (
    <section className="space-y-6">
      {/* WPF-aligned grouped SettingCard layout */}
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
              variant={!dark ? "primary" : "secondary"}
              onClick={() => setDark(false)}
            >
              {t("settings.theme.light")}
            </Button>
            <Button
              size="sm"
              variant={dark ? "primary" : "secondary"}
              onClick={() => setDark(true)}
            >
              {t("settings.theme.dark")}
            </Button>
          </div>
        </Card>
      </div>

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
                  <div className="text-sm font-medium">
                    {isZh ? "账号与权限 (RBAC)" : "Account & RBAC"}
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    {user.username} · {user.role}
                  </div>
                </div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => void logout()}>
                <LogOut className="h-3.5 w-3.5" />
                {isZh ? "退出登录" : "Sign out"}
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
                    placeholder={isZh ? "用户名" : "Username"}
                    required
                  />
                  <Input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={isZh ? "密码 (≥8)" : "Password (≥8)"}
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
                    {isZh ? "添加用户" : "Add User"}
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
                        title={isZh ? "删除" : "Delete"}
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
        <img src="/logo.svg" alt="MCSL Future" className="h-12 w-12 shrink-0" />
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
          <a
            href="https://github.com/MCSLTeam/MCServerLauncher-Future/blob/master/CLA.md"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm font-medium text-[var(--brand-text)] hover:underline"
          >
            <span>{t("help.cla")}</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </Card>
      </div>
    </section>
  );
}
