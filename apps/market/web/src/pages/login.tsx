import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { api, MarketApiError } from "../api.ts";
import { t } from "../i18n.ts";
import { Button, Card, ErrorBanner, Field, Notice, TextInput } from "../components/ui.tsx";

export function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"login" | "forgot">("login");
  const [resetToken, setResetToken] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const navigate = useNavigate();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(username, password);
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
          <h1 className="text-xl font-semibold text-zinc-50">{t("auth.login.title")}</h1>
          <p className="mt-1 text-sm text-zinc-500">{t("auth.login.subtitle")}</p>
        </div>
        {error ? <ErrorBanner message={error} /> : null}
        {notice ? <Notice tone="warning">{notice}</Notice> : null}
        {mode === "login" ? (
          <form onSubmit={submit} className="space-y-4">
            <Field label={t("auth.username")}>
              <TextInput
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />
            </Field>
            <Field label={t("auth.password")}>
              <TextInput
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </Field>
            <Button type="submit" disabled={busy} className="w-full">
              {busy ? t("auth.signIn") + "…" : t("auth.signIn")}
            </Button>
            <button
              type="button"
              onClick={() => {
                setMode("forgot");
                setError(null);
                setNotice(null);
              }}
              className="w-full text-center text-xs text-zinc-500 hover:text-zinc-300"
            >
              Forgot password?
            </button>
          </form>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                const result = await api.forgotPassword(username);
                if (result.token) {
                  setResetToken(result.token);
                  setNotice("Self-hosted reset token (no email transport configured). Use it to set a new password.");
                } else {
                  setNotice("If that account exists, a reset token was issued.");
                }
              } catch (err) {
                setError(err instanceof MarketApiError ? err.message : String(err));
              } finally {
                setBusy(false);
              }
            }}
            className="space-y-4"
          >
            <Field label={t("auth.username")} hint={t("auth.forgotHint")}>
              <TextInput
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />
            </Field>
            {resetToken ? (
              <Field label={t("auth.resetToken")}>
                <TextInput value={resetToken} readOnly className="font-mono" />
              </Field>
            ) : null}
            <Field label={t("auth.newPassword")} hint={t("auth.passwordHint")}>
              <TextInput
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
              />
            </Field>
            <Button
              type="submit"
              disabled={busy || !resetToken}
              onClick={async (e) => {
                if (!resetToken) return;
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  await api.resetPassword(resetToken, password);
                  setNotice("Password updated. Sign in below.");
                  setMode("login");
                  setResetToken("");
                  setPassword("");
                } catch (err) {
                  setError(err instanceof MarketApiError ? err.message : String(err));
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full"
            >
              {busy ? t("auth.working") : resetToken ? t("auth.setNewPassword") : t("auth.requestToken")}
            </Button>
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setNotice(null);
                setResetToken("");
              }}
              className="w-full text-center text-xs text-zinc-500 hover:text-zinc-300"
            >
              {t("auth.backToSignIn")}
            </button>
          </form>
        )}
        <p className="text-center text-sm text-zinc-500">
          {t("auth.register.subtitle").includes("separate") ? "No account?" : "没有账号？"}{" "}
          <Link to="/register" className="text-emerald-400 hover:underline">
            {t("auth.create")}
          </Link>
        </p>
      </Card>
    </div>
  );
}
