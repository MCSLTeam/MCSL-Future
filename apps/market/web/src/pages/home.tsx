import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Download, Search } from "lucide-react";

import { api, type Category, type ListQuery, type ListResult } from "../api.ts";
import { useT } from "../i18n.ts";
import { Badge, Button, Card, ErrorBanner, formatDate, slugToIcon, Spinner, TextInput } from "../components/ui.tsx";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const SORT_KEYS = [
  { value: "updated", key: "home.sort.updated" },
  { value: "downloads", key: "home.sort.downloads" },
  { value: "name", key: "home.sort.name" },
  { value: "created", key: "home.sort.created" },
] as const;

export function HomePage() {
  const [params, setParams] = useSearchParams();
  const t = useT();
  const q = params.get("q") ?? "";
  const category = params.get("category") ?? "";
  const sort = params.get("sort") ?? "updated";
  const page = Number(params.get("page") ?? "1");
  const [categories, setCategories] = useState<Category[]>([]);
  const [result, setResult] = useState<ListResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.categories().then(({ categories }) => setCategories(categories)).catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    setResult(null);
    setError(null);
    api
      .listPlugins({ q, category, sort: sort as ListQuery["sort"], page, pageSize: 12 })
      .then(setResult)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [q, category, sort, page]);

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    setParams(next);
  }

  const totalPages = useMemo(() => (result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1), [result]);

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl">{t("home.title")}</h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-zinc-400">{t("home.subtitle")}</p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-500" />
            <TextInput
              value={q}
              onChange={(event) => setParam("q", event.target.value)}
              placeholder={t("home.search")}
              className="h-10 pl-9"
            />
          </div>
          <Select value={sort} onValueChange={(value) => setParam("sort", value ?? "updated")}>
            <SelectTrigger className="h-10 w-full border-zinc-800 bg-zinc-950/70 sm:w-44"><SelectValue>{t(SORT_KEYS.find((option) => option.value === sort)?.key ?? "home.sort.updated")}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {SORT_KEYS.map((option) => <SelectItem key={option.value} value={option.value}>{t(option.key)}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:thin] sm:flex-wrap">
          <Button variant={category === "" ? "primary" : "ghost"} size="sm" className="rounded-full whitespace-nowrap" onClick={() => setParam("category", "")}>
            {t("home.all")}
          </Button>
          {categories.map((item) => (
            <Button
              key={item.id}
              variant={category === item.id ? "primary" : "ghost"}
              size="sm"
              className="rounded-full whitespace-nowrap"
              onClick={() => setParam("category", item.id)}
            >
              {item.name}
            </Button>
          ))}
        </div>
      </section>

      {error ? (
        <ErrorBanner message={error} />
      ) : !result ? (
        <Spinner label={t("spinner.loadingPlugins")} />
      ) : result.plugins.length === 0 ? (
        <Card className="border-dashed border-zinc-800 bg-zinc-950/30 p-8 text-center sm:p-14">
          <p className="text-sm text-zinc-400">
            {t("home.emptyTitle")}{category ? ` ${t("home.emptyCategory")}` : ""}.
          </p>
          <Link to="/publish" className="mt-3 inline-flex text-sm font-medium text-emerald-400 transition-colors hover:text-emerald-300 hover:underline">
            {t("home.publishOne")}
          </Link>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {result.plugins.map((plugin) => <PluginCard key={plugin.id} plugin={plugin} />)}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2 sm:gap-3">
            <Button variant="secondary" disabled={page <= 1} onClick={() => setParam("page", String(page - 1))}>
              {t("home.previous")}
            </Button>
            <span className="text-center text-xs text-zinc-500">{t("home.pageOf", page, totalPages, result.total)}</span>
            <Button variant="secondary" disabled={page >= totalPages} onClick={() => setParam("page", String(page + 1))}>
              {t("home.next")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function PluginCard({ plugin }: { plugin: ListResult["plugins"][number] }) {
  const t = useT();
  return (
    <Link to={`/plugins/${encodeURIComponent(plugin.id)}`} className="group block outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-4 focus-visible:ring-offset-zinc-950">
      <Card className="interactive-card h-full border-zinc-800/90 bg-zinc-900/60 p-4 group-hover:border-emerald-700/70">
        <div className="flex items-start gap-3">
          <div className={`flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-bold ${slugToIcon(plugin.id)}`}>
            {plugin.displayName.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0">
            <h2 className="truncate font-medium text-zinc-100">{plugin.displayName}</h2>
            <p className="truncate text-xs text-zinc-500">{plugin.publisher.slug} · v{plugin.latestVersion ?? "?"}</p>
          </div>
        </div>
        <p className="line-clamp-2 flex-1 text-sm leading-6 text-zinc-400">{plugin.summary}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          {plugin.targets.client ? <Badge tone="sky">{t("target.client")}</Badge> : null}
          {plugin.targets.daemon ? <Badge tone="amber">{t("target.daemon")}</Badge> : null}
          {plugin.categories.slice(0, 2).map((item) => <Badge key={item}>{item}</Badge>)}
          <span className="ml-auto inline-flex items-center gap-1 text-xs text-zinc-500"><Download className="size-3" /> {plugin.downloads}</span>
        </div>
        <p className="text-[11px] text-zinc-600">{t("home.updated", formatDate(plugin.updatedAt))}</p>
      </Card>
    </Link>
  );
}
