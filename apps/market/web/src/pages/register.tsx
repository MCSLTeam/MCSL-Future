import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { api, MarketApiError } from "../api.ts";
import { t } from "../i18n.ts";
import { Button, Card, ErrorBanner, Field, TextInput } from "../components/ui.tsx";

export function RegisterPage() {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await api.register(username, password, email || undefined);
      navigate("/dashboard");
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-sm">
      <Card className="space-y-5 p-6">
        <div>
          <h1 className="text-xl font-semibold text-zinc-50">{t("auth.register.title")}</h1>
          <p className="mt-1 text-sm text-zinc-500">{t("auth.register.subtitle")}</p>
        </div>
        {error ? <ErrorBanner message={error} /> : null}
        <form onSubmit={submit} className="space-y-4">
          <Field label={t("auth.username")} hint="3-32 chars of a-z, 0-9, . _ -">
            <TextInput value={username} onChange={(e) => setUsername(e.target.value)} required />
          </Field>
          <Field label={t("auth.email")}>
            <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label={t("auth.password")} hint="At least 8 characters">
            <TextInput
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
          </Field>
          <Field label={t("auth.confirm")}>
            <TextInput
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              required
            />
          </Field>
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? t("auth.create") + "…" : t("auth.create")}
          </Button>
        </form>
        <p className="text-center text-sm text-zinc-500">
          {t("auth.signIn") === "Sign in" ? "Already registered?" : "已有账号？"}{" "}
          <Link to="/login" className="text-emerald-400 hover:underline">
            {t("auth.signIn")}
          </Link>
        </p>
      </Card>
    </div>
  );
}
