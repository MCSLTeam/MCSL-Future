import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Archive, FileUp, Plus, Trash2 } from "lucide-react";

import { api, MarketApiError, type RegistryPluginDetail } from "../api.ts";
import {
  Badge,
  Button,
  Card,
  ErrorBanner,
  formatBytes,
  formatDate,
  Spinner,
  TextArea,
  TextInput,
} from "../components/ui.tsx";
import { StatusBadge } from "./dashboard.tsx";

export function ManagePage() {
  const { id = "" } = useParams();
  const [plugin, setPlugin] = useState<RegistryPluginDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const navigate = useNavigate();

  const [confirmArchive, setConfirmArchive] = useState(false);

  useEffect(() => {
    api
      .me()
      .then(({ user }) => {
        if (!user) navigate("/login");
      })
      .catch(() => navigate("/login"));
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function load() {
    setError(null);
    try {
      const result = await api.myPlugins();
      const found = result.plugins.find((p) => p.id === id);
      if (!found) {
        setError("Plugin not found or not owned by you.");
        setPlugin(null);
      } else {
        setPlugin(found);
      }
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    } finally {
      setLoaded(true);
    }
  }

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    }
  }

  if (!loaded) return <Spinner label="Loading…" />;

  return (
    <div className="space-y-6">
      <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-zinc-200">
        <ArrowLeft className="h-4 w-4" /> Back to dashboard
      </Link>

      {error ? <ErrorBanner message={error} /> : null}
      {!plugin ? (
        loaded ? (
          <Card className="p-8 text-center text-sm text-zinc-500">
            Plugin not found. <Link to="/dashboard" className="text-emerald-400 hover:underline">Back to dashboard</Link>
          </Card>
        ) : null
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-zinc-50">{plugin.displayName}</h1>
            <StatusBadge status={plugin.status ?? "unknown"} />
            {plugin.moderation ? <Badge tone="amber">moderation: {plugin.moderation.state}</Badge> : null}
            <span className="font-mono text-xs text-zinc-600">{plugin.id}</span>
            <div className="ml-auto flex gap-2">
              <Button
                variant="secondary"
                onClick={() => run(() => api.setPluginStatus(plugin.id, plugin.status !== "published"))}
              >
                {plugin.status === "published" ? "Unpublish" : "Publish"}
              </Button>
              {confirmArchive ? (
                <>
                  <Button
                    variant="danger"
                    onClick={() => {
                      setConfirmArchive(false);
                      void run(() => api.archivePlugin(plugin.id));
                    }}
                  >
                    <Archive className="h-4 w-4" /> Confirm Archive
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmArchive(false)}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button variant="danger" onClick={() => setConfirmArchive(true)}>
                  <Archive className="h-4 w-4" /> Archive
                </Button>
              )}
            </div>
          </div>

          <MetadataForm plugin={plugin} onSaved={load} />
          <NewVersionForm plugin={plugin} onSaved={load} />
          <VersionsTable plugin={plugin} onChanged={load} />
        </>
      )}
    </div>
  );
}

function MetadataForm({ plugin, onSaved }: { plugin: RegistryPluginDetail; onSaved: () => Promise<void> }) {
  const [summary, setSummary] = useState(plugin.summary);
  const [description, setDescription] = useState(plugin.description);
  const [categories, setCategories] = useState(plugin.categories.join(","));
  const [keywords, setKeywords] = useState(plugin.keywords.join(", "));
  const [homepage, setHomepage] = useState(plugin.homepage ?? "");
  const [repository, setRepository] = useState(plugin.repository ?? "");
  const [license, setLicense] = useState(plugin.license ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await api.patchPlugin(plugin.id, {
        summary,
        description,
        categories: JSON.stringify(categories.split(",").map((c) => c.trim()).filter(Boolean)),
        keywords: JSON.stringify(keywords.split(",").map((k) => k.trim()).filter(Boolean)),
        homepage,
        repository,
        license,
      });
      setSaved(true);
      await onSaved();
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-4 p-6">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Listing metadata</h2>
      <Field label="Summary">
        <TextInput value={summary} onChange={(e) => setSummary(e.target.value)} />
      </Field>
      <Field label="Description (Markdown)">
        <TextArea rows={6} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Categories" hint="comma separated">
          <TextInput value={categories} onChange={(e) => setCategories(e.target.value)} />
        </Field>
        <Field label="Keywords" hint="comma separated">
          <TextInput value={keywords} onChange={(e) => setKeywords(e.target.value)} />
        </Field>
        <Field label="License">
          <TextInput value={license} onChange={(e) => setLicense(e.target.value)} />
        </Field>
        <Field label="Homepage">
          <TextInput value={homepage} onChange={(e) => setHomepage(e.target.value)} />
        </Field>
        <Field label="Repository">
          <TextInput value={repository} onChange={(e) => setRepository(e.target.value)} />
        </Field>
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      <div className="flex items-center gap-3">
        <Button type="submit" onClick={submit} disabled={saving}>
          {saving ? "Saving…" : "Save metadata"}
        </Button>
        {saved ? <span className="text-xs text-emerald-400">Saved</span> : null}
      </div>
    </Card>
  );
}

function NewVersionForm({ plugin, onSaved }: { plugin: RegistryPluginDetail; onSaved: () => Promise<void> }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [changelog, setChangelog] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = useCallback((list: FileList | null) => {
    const f = list?.[0];
    if (!f) return;
    f.arrayBuffer().then((buffer) => setFile({ name: f.name, bytes: new Uint8Array(buffer) }));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await api.publishVersion(plugin.id, file.bytes, file.name, changelog);
      setFile(null);
      setChangelog("");
      await onSaved();
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-4 p-6">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Publish new version</h2>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          pick(e.dataTransfer.files);
        }}
        onClick={() => fileInput.current?.click()}
        className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-zinc-800 px-4 py-6 text-center hover:border-zinc-600"
      >
        <FileUp className="h-5 w-5 text-zinc-600" />
        <p className="text-xs text-zinc-400">
          {file ? <span className="font-mono text-emerald-300">{file.name}</span> : "Drop the new .mpx here"}
        </p>
        <input ref={fileInput} type="file" accept=".mpx,application/zip" className="hidden" onChange={(e) => pick(e.target.files)} />
      </div>
      <Field label="Changelog">
        <TextArea rows={2} value={changelog} onChange={(e) => setChangelog(e.target.value)} placeholder="What changed in this release?" />
      </Field>
      {error ? <ErrorBanner message={error} /> : null}
      <Button type="submit" onClick={submit} disabled={!file || busy} variant="secondary">
        <Plus className="h-4 w-4" /> {busy ? "Publishing…" : "Publish version"}
      </Button>
    </Card>
  );
}

function VersionsTable({ plugin, onChanged }: { plugin: RegistryPluginDetail; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmVersion, setConfirmVersion] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await onChanged();
    } catch (err) {
      setError(err instanceof MarketApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500">Versions</h2>
      {error ? (
        <div className="mb-3">
          <ErrorBanner message={error} />
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-zinc-800 text-xs uppercase tracking-wide text-zinc-500">
              <th className="py-2 pr-3">Version</th>
              <th className="py-2 pr-3">Released</th>
              <th className="py-2 pr-3">Size</th>
              <th className="py-2 pr-3">Downloads</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2 pr-3">SHA-256</th>
              <th className="py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60">
            {plugin.versions.map((version) => (
              <tr key={version.version}>
                <td className="py-2.5 pr-3 font-mono text-zinc-100">{version.version}</td>
                <td className="py-2.5 pr-3 text-zinc-400">{formatDate(version.releasedAt)}</td>
                <td className="py-2.5 pr-3 text-zinc-400">{formatBytes(version.sizeBytes)}</td>
                <td className="py-2.5 pr-3 text-zinc-400">{version.downloadCount}</td>
                <td className="py-2.5 pr-3">
                  <StatusBadge status={version.status ?? "unknown"} />
                </td>
                <td className="max-w-40 truncate py-2.5 pr-3 font-mono text-[11px] text-zinc-600">
                  {version.sha256}
                </td>
                <td className="py-2.5 text-right">
                  <div className="flex justify-end gap-1.5">
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => run(() => api.setVersionStatus(plugin.id, version.version, version.status !== "published"))}
                    >
                      {version.status === "published" ? "Unpublish" : "Publish"}
                    </Button>
                    {confirmVersion === version.version ? (
                      <>
                        <Button
                          variant="danger"
                          disabled={busy}
                          onClick={() => {
                            setConfirmVersion(null);
                            void run(() => api.deleteVersion(plugin.id, version.version));
                          }}
                        >
                          Confirm
                        </Button>
                        <Button variant="ghost" disabled={busy} onClick={() => setConfirmVersion(null)}>
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setConfirmVersion(version.version)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-400" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-zinc-500">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-zinc-600">{hint}</span> : null}
    </label>
  );
}
