import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { KeyRound, Package, Plus, RefreshCw, Unlink } from "lucide-react";

import { api, MarketApiError, type MarketUser, type RegistryPluginDetail } from "../api.ts";
import { t } from "../i18n.ts";
import {
  Badge,
  Button,
  Card,
  ErrorBanner,
  Field,
  Notice,
  slugToIcon,
  Spinner,
  TextInput,
} from "../components/ui.tsx";

export function DashboardPage() {
  const [user, setUser] = useState<MarketUser | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [plugins, setPlugins] = useState<RegistryPluginDetail[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    api
      .me()
      .then(({ user }) => {
        if (!user) {
          navigate("/login");
          return;
        }
        setUser(user);
        // Only fetch publisher-owned plugins once a publisher is linked;
        // the API would otherwise 401 on the unauthenticated publisher call.
        if (!user.publisher) {
          setPlugins([]);
          return;
        }
        return api.myPlugins();
      })
      .then((result) => {
        if (result) setPlugins(result.plugins);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoaded(true));
  }, [navigate]);

  if (!loaded) return <Spinner label="Loading dashboard…" />;
  if (!user) return null;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-50">{t("dashboard.title")}</h1>
        <p className="mt-1 text-sm text-zinc-400">
          {t("dashboard.subtitle")} <span className="text-zinc-200">{user.username}</span>
          {user.email ? ` · ${user.email}` : ""}
        </p>
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      <PublisherCard user={user} onLinked={refresh} />
      <MyPlugins plugins={plugins} />
    </div>
  );

  async function refresh() {
    const { user: fresh } = await api.me();
    setUser(fresh);
    const result = await api.myPlugins();
    setPlugins(result.plugins);
  }
}

function PublisherCard({ user, onLinked }: { user: MarketUser; onLinked: () => Promise<void> }) {
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function link(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.registerPublisher(slug, name);
      setMessage({
        tone: "warning",
        text: `Publisher '${result.publisher?.slug}' linked. API key: ${result.apiKey.secret} — copy it now, it is only shown once.`,
      });
      setSlug("");
      setName("");
      await onLinked();
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function rotate() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.rotateKey();
      setMessage({
        tone: "warning",
        text: `New API key: ${result.apiKey.secret} — the previous key is revoked. Store the new secret now.`,
      });
      await onLinked();
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function unlink() {
    setConfirmUnlink(false);
    setBusy(true);
    setError(null);
    try {
      await api.unlinkPublisher();
      setMessage(null);
      await onLinked();
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-4 flex items-center gap-2">
        <KeyRound className="h-5 w-5 text-emerald-400" />
        <h2 className="font-medium text-zinc-100">{t("dashboard.publisher.title")}</h2>
      </div>

      {user.publisher ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone="green">{user.publisher.slug}</Badge>
            <span className="text-sm text-zinc-400">{user.publisher.name}</span>
            <span className="text-xs text-zinc-600">
              API key id <code className="font-mono">{user.publisher.keyId}</code> (stored encrypted)
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={rotate} disabled={busy}>
              <RefreshCw className="h-4 w-4" /> Rotate API key
            </Button>
            {confirmUnlink ? (
              <>
                <Button variant="danger" onClick={() => void unlink()} disabled={busy}>
                  <Unlink className="h-4 w-4" /> Confirm {t("dashboard.publisher.unlink")}
                </Button>
                <Button variant="ghost" onClick={() => setConfirmUnlink(false)} disabled={busy}>
                  ×
                </Button>
              </>
            ) : (
              <Button variant="danger" onClick={() => setConfirmUnlink(true)} disabled={busy}>
                <Unlink className="h-4 w-4" /> {t("dashboard.publisher.unlink")}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <form onSubmit={link} className="space-y-4">
          <p className="text-sm text-zinc-400">
            Link a registry publisher to start publishing extensions. The registry API key is encrypted at rest
            and never exposed to the browser afterwards.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Publisher slug" hint="e.g. my-team — must be globally unique">
              <TextInput value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="my-team" required />
            </Field>
            <Field label="Display name">
              <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="My Team" required />
            </Field>
          </div>
          <Button type="submit" disabled={busy}>
            <Plus className="h-4 w-4" /> Link publisher
          </Button>
        </form>
      )}

      {error ? <div className="pt-3"><ErrorBanner message={error} /></div> : null}
      {message ? (
        <div className="pt-3">
          <Notice tone={message.tone}>
            <code className="break-all font-mono text-xs">{message.text}</code>
          </Notice>
        </div>
      ) : null}
    </Card>
  );
}

function MyPlugins({ plugins }: { plugins: RegistryPluginDetail[] | null }) {
  if (!plugins) return <Spinner label="Loading your extensions…" />;
  return (
    <Card className="p-6">
      <div className="mb-4 flex items-center gap-2">
        <Package className="h-5 w-5 text-emerald-400" />
        <h2 className="font-medium text-zinc-100">{t("dashboard.myPlugins")}</h2>
        <Link
          to="/publish"
          className="ml-auto inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
        >
          <Plus className="h-3.5 w-3.5" /> {t("dashboard.publishNew")}
        </Link>
      </div>
      {plugins.length === 0 ? (
        <p className="py-8 text-center text-sm text-zinc-500">
          Nothing published yet.{" "}
          <Link to="/publish" className="text-emerald-400 hover:underline">
            Publish your first extension
          </Link>
          .
        </p>
      ) : (
        <div className="divide-y divide-zinc-800">
          {plugins.map((plugin) => (
            <Link key={plugin.id} to={`/manage/${encodeURIComponent(plugin.id)}`} className="group flex items-center gap-4 py-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold ${slugToIcon(plugin.id)}`}
              >
                {plugin.displayName.slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium text-zinc-100 group-hover:text-emerald-300">
                    {plugin.displayName}
                  </span>
                  <StatusBadge status={plugin.status ?? "unknown"} />
                </div>
                <p className="truncate font-mono text-xs text-zinc-600">{plugin.id}</p>
              </div>
              <div className="text-right text-xs text-zinc-500">
                <div>v{plugin.latestVersion ?? "?"}</div>
                <div>{plugin.versions.length} version{plugin.versions.length === 1 ? "" : "s"}</div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}

export function StatusBadge({ status }: { status: string }) {
  switch (status) {
    case "published":
      return <Badge tone="green">published</Badge>;
    case "draft":
      return <Badge tone="amber">draft</Badge>;
    case "unpublished":
      return <Badge tone="zinc">unpublished</Badge>;
    case "archived":
      return <Badge tone="red">archived</Badge>;
    default:
      return <Badge>{status}</Badge>;
  }
}
