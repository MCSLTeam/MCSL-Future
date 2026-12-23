import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowLeft, Download, Github, Globe, MonitorCog, ShieldCheck } from "lucide-react";

import { api, type RegistryPluginDetail } from "../api.ts";
import { useT } from "../i18n.ts";
import { Badge, Button, ButtonLink, Card, ErrorBanner, formatBytes, formatDate, slugToIcon, Spinner } from "../components/ui.tsx";

export function PluginPage() {
  const { id = "" } = useParams();
  const t = useT();
  const [plugin, setPlugin] = useState<RegistryPluginDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPlugin(null);
    setError(null);
    api.getPlugin(id).then(setPlugin).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [id]);

  if (error) return <div className="flex flex-col gap-4"><BackLink /><ErrorBanner message={error} /></div>;
  if (!plugin) return <Spinner label={t("spinner.loadingExtension")} />;

  const latest = plugin.versions[0];
  const installClient = () => {
    const scheme = `mcsl://install/${encodeURIComponent(plugin.id)}/${encodeURIComponent(latest?.version ?? "")}`;
    const frame = document.createElement("iframe");
    frame.style.display = "none";
    frame.src = scheme;
    document.body.appendChild(frame);
    window.setTimeout(() => frame.remove(), 3000);
  };

  return (
    <div className="flex flex-col gap-6">
      <BackLink />
      <section className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <div className={`flex size-16 shrink-0 items-center justify-center rounded-xl text-2xl font-bold ${slugToIcon(plugin.id)}`}>
          {plugin.displayName.slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-words text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl">{plugin.displayName}</h1>
            {plugin.targets.client ? <Badge tone="sky">{t("target.client")}</Badge> : null}
            {plugin.targets.daemon ? <Badge tone="amber">{t("target.daemon")}</Badge> : null}
            {plugin.license ? <Badge>{plugin.license}</Badge> : null}
          </div>
          <p className="mt-2 break-words text-sm text-zinc-400">
            {t("detail.by")} <span className="text-zinc-300">{plugin.publisher.slug}</span> · {t("detail.id")} {" "}
            <code className="rounded bg-zinc-900 px-1.5 py-0.5 text-xs text-emerald-300">{plugin.id}</code>
          </p>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500">
            <span>{t("detail.downloads", plugin.downloads.toLocaleString())}</span>
            <span>{t("detail.updated", formatDate(plugin.updatedAt))}</span>
            <span>{t("detail.latest", plugin.latestVersion ?? "?")}</span>
          </div>
        </div>
        <div className="grid w-full gap-2 sm:w-auto sm:min-w-60">
          <ButtonLink href={api.downloadUrl(plugin.id, latest?.version ?? "")} download className="w-full">
            <Download className="size-4" /> {t("detail.download")}
          </ButtonLink>
          <Button variant="secondary" className="w-full" title="Launches the MCSL desktop client if the mcsl:// scheme is registered" onClick={installClient}>
            <MonitorCog className="size-4" /> {t("detail.installWithClient")}
          </Button>
          {latest?.version ? <span className="text-center text-xs text-zinc-500">v{latest.version} · {latest.sizeBytes ? formatBytes(latest.sizeBytes) : ""}</span> : null}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-6">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2 lg:gap-6">
          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500">{t("detail.about")}</h2>
            {plugin.description ? <div className="markdown-body"><ReactMarkdown remarkPlugins={[remarkGfm]}>{plugin.description}</ReactMarkdown></div> : <p className="text-sm text-zinc-500">{t("detail.noDescription")}</p>}
          </Card>

          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500">{t("detail.versions")}</h2>
            <div className="divide-y divide-zinc-800">
              {plugin.versions.map((version) => (
                <div key={version.version} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm text-zinc-100">{version.version}</span>
                      {version.signed ? <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400"><ShieldCheck className="size-3" /> {t("detail.signed")}</span> : null}
                    </div>
                    {version.changelog ? <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{version.changelog}</p> : null}
                  </div>
                  <div className="flex items-center justify-between gap-3 sm:block sm:text-right">
                    <div className="text-xs text-zinc-500"><div>{formatDate(version.releasedAt)}</div><div>{t("detail.versionDownloads", version.downloadCount.toLocaleString())}</div></div>
                    <ButtonLink variant="secondary" size="sm" href={api.downloadUrl(plugin.id, version.version)} download>{t("detail.download")}</ButtonLink>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <aside className="flex flex-col gap-4">
          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500">{t("detail.installStepsTitle")}</h2>
            <ol className="list-decimal space-y-2 pl-5 text-sm leading-6 text-zinc-400">
              <li>{t("detail.installStep1", ".mpx")}</li>
              <li>{t("detail.installStep2")}</li>
              <li>{t("detail.installStep3")}</li>
            </ol>
            <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 text-xs text-zinc-500">
              <span className="text-zinc-400">{t("detail.packageSha")}</span>
              <code className="mt-1 block break-all font-mono text-emerald-300">{latest?.sha256 ?? "—"}</code>
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500">{t("detail.links")}</h2>
            <div className="flex flex-col gap-2 text-sm">
              {plugin.homepage ? <a href={plugin.homepage} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-zinc-400 transition-colors hover:text-zinc-100"><Globe className="size-4" /> {t("detail.homepage")}</a> : null}
              {plugin.repository ? <a href={plugin.repository} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-zinc-400 transition-colors hover:text-zinc-100"><Github className="size-4" /> {t("detail.repository")}</a> : null}
              <Link to={`/manage/${encodeURIComponent(plugin.id)}`} className="inline-flex items-center gap-2 text-emerald-400 transition-colors hover:text-emerald-300 hover:underline">{t("detail.publisherPortal")}</Link>
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function BackLink() {
  const t = useT();
  return <Link to="/" className="inline-flex w-fit items-center gap-1.5 text-sm text-zinc-400 transition-colors hover:text-zinc-100"><ArrowLeft className="size-4" /> {t("detail.back")}</Link>;
}
