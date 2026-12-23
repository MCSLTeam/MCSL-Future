import { useState } from "react";
import { Lock, ShieldCheck } from "lucide-react";

import { Button, Card, Input, Label } from "@mcslteam/mcsl-ui-kit";

import { McslLogo } from "../components/McslLogo.tsx";
import { useAuthStore } from "../stores/authStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

export function AuthGate() {
  const { initialized, error, setupAdmin, login } = useAuthStore();
  const { t } = useUiStore();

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
          <McslLogo className="h-10 w-10 shrink-0" />
          <div>
            <h1 className="text-lg font-bold tracking-tight">
              {t(initialized ? "auth.login_title" : "auth.setup_title")}
            </h1>
            <p className="text-xs text-[var(--muted)]">
              {t(initialized ? "auth.login_subtitle" : "auth.setup_subtitle")}
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">{t("auth.username")}</Label>
            <Input
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">{t("auth.password")}</Label>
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
            {t(initialized ? "auth.sign_in" : "auth.create_continue")}
          </Button>
        </form>
      </Card>
    </div>
  );
}
