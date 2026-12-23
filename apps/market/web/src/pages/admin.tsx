import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Ban, CheckCircle2, Download, ShieldCheck, Unlock, XCircle } from "lucide-react";

import { api, type MarketUser, type RegistryPluginDetail } from "../api.ts";
import { t } from "../i18n.ts";
import { Badge, Button, Card, ErrorBanner, Spinner } from "../components/ui.tsx";
import { StatusBadge } from "./dashboard.tsx";

export function AdminPage() {
  const [, setUser] = useState<MarketUser | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [queue, setQueue] = useState<RegistryPluginDetail[] | null>(null);
  const [publishers, setPublishers] = useState<
    { id: string; slug: string; name: string; status: string; createdAt: string }[] | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function load() {
    setError(null);
    try {
      const [{ queue }, { publishers }] = await Promise.all([api.adminQueue(), api.adminPublishers()]);
      setQueue(queue);
      setPublishers(publishers);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    api
      .me()
      .then(({ user }) => {
        if (!user) {
          navigate("/login");
          return;
        }
        setUser(user);
        if (!user.admin) {
          setError(t("admin.notAdmin"));
          setLoaded(true);
          return;
        }
        return load();
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoaded(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) return <Spinner label="Loading admin…" />;
  if (error && !queue) return <div className="space-y-4"><ErrorBanner message={error} /></div>;

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-5 w-5 text-emerald-400" />
        <h1 className="text-2xl font-semibold text-zinc-50">Registry moderation</h1>
      </div>
      {error ? <ErrorBanner message={error} /> : null}

      <Card className="p-6">
        <h2 className="mb-4 font-medium text-zinc-100">Moderation queue</h2>
        {!queue ? (
          <Spinner label="Loading queue…" />
        ) : queue.length === 0 ? (
          <p className="py-6 text-center text-sm text-zinc-500">No plugins waiting for review.</p>
        ) : (
          <div className="divide-y divide-zinc-800">
            {queue.map((plugin) => (
              <div key={plugin.id} className="flex items-center gap-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-zinc-100">{plugin.displayName}</span>
                    <Badge tone="amber">pending</Badge>
                    <StatusBadge status={plugin.status ?? "draft"} />
                  </div>
                  <p className="truncate font-mono text-xs text-zinc-600">{plugin.id}</p>
                  <p className="truncate text-xs text-zinc-500">by {plugin.publisher.slug}</p>
                </div>
                <div className="flex gap-2">
                  <Button variant="primary" disabled={busy} onClick={() => run(() => api.approvePlugin(plugin.id))}>
                    <CheckCircle2 className="h-4 w-4" /> Approve
                  </Button>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => {
                      const reason = window.prompt("Rejection reason", "Does not meet the extension guidelines.");
                      if (reason !== null) run(() => api.rejectPlugin(plugin.id, reason || "Rejected by moderator."));
                    }}
                  >
                    <XCircle className="h-4 w-4" /> Reject
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="p-6">
        <h2 className="mb-4 font-medium text-zinc-100">Publishers</h2>
        {!publishers ? (
          <Spinner label="Loading publishers…" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-800 text-xs uppercase tracking-wide text-zinc-500">
                  <th className="py-2 pr-3">Slug</th>
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Created</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {publishers.map((publisher) => (
                  <tr key={publisher.id}>
                    <td className="py-2.5 pr-3 font-mono text-zinc-100">{publisher.slug}</td>
                    <td className="py-2.5 pr-3 text-zinc-400">{publisher.name}</td>
                    <td className="py-2.5 pr-3">
                      <Badge tone={publisher.status === "active" ? "green" : "red"}>{publisher.status}</Badge>
                    </td>
                    <td className="py-2.5 pr-3 text-zinc-500">{new Date(publisher.createdAt).toLocaleDateString()}</td>
                    <td className="py-2.5 text-right">
                      <Button
                        variant={publisher.status === "active" ? "danger" : "secondary"}
                        disabled={busy}
                        onClick={() => run(() => api.setPublisherBan(publisher.id, publisher.status === "active"))}
                      >
                        {publisher.status === "active" ? (
                          <>
                            <Ban className="h-3.5 w-3.5" /> Ban
                          </>
                        ) : (
                          <>
                            <Unlock className="h-3.5 w-3.5" /> Unban
                          </>
                        )}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-6">
        <h2 className="mb-2 font-medium text-zinc-100">Backup</h2>
        <p className="mb-4 text-sm text-zinc-400">
          Download a portable snapshot of the registry index plus every package blob (JSON, base64-encoded).
        </p>
        <a href={api.adminExportUrl()} download>
          <Button variant="secondary">
            <Download className="h-4 w-4" /> Download backup
          </Button>
        </a>
      </Card>
    </div>
  );
}
