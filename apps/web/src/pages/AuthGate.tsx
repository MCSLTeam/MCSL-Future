import { useState } from "react";
import { Lock, ShieldCheck } from "lucide-react";

import { Button, Card, Input, Label } from "@mcslteam/mcsl-ui-kit";

import { useAuthStore } from "../stores/authStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

export function AuthGate() {
  const { initialized, error, setupAdmin, login } = useAuthStore();
  const { locale } = useUiStore();
  const isZh = locale === "zh-CN";

  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (initialized) {
        await login(username, password);
      } else {
        await setupAdmin(username, password);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--background)] p-4 text-[var(--foreground)]">
      <Card className="w-full max-w-md space-y-5 p-6">
        <div className="flex items-center gap-3">
          <img src="/logo.svg" alt="MCSL Future" className="h-10 w-10 shrink-0" />
          <div>
            <h1 className="text-lg font-bold tracking-tight">
              {initialized
                ? isZh
                  ? "登录 MCSL Future"
                  : "Sign in to MCSL Future"
                : isZh
                  ? "初始化管理员账号"
                  : "Create Admin Account"}
            </h1>
            <p className="text-xs text-[var(--muted)]">
              {initialized
                ? isZh
                  ? "请输入控制台凭据以继续。"
                  : "Enter your console credentials to continue."
                : isZh
                  ? "首次启动请设置管理员用户名与密码（至少 8 位）。"
                  : "Set an administrator username and password (min 8 chars)."}
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">{isZh ? "用户名" : "Username"}</Label>
            <Input
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">{isZh ? "密码" : "Password"}</Label>
            <Input
              type="password"
              autoComplete={initialized ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {error && <p className="text-xs text-rose-500">{error}</p>}
          <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
            {initialized ? <Lock className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
            {initialized ? (isZh ? "登录" : "Sign in") : isZh ? "创建并进入" : "Create & Continue"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
