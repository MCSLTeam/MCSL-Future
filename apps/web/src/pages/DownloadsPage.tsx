import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Download,
  ExternalLink,
  Folder,
  HardDrive,
  Plus,
  RefreshCw,
  RotateCcw,
  Star,
  XCircle,
} from "lucide-react";

import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  ListBox,
  Modal,
  Select,
} from "@mcslteam/mcsl-ui-kit";

import {
  getDownloadProvider,
  getDownloadProviders,
  type BuildSummary,
  type CoreSummary,
} from "../providers/downloadProviders.ts";
import { useMfpStore } from "../stores/mfpStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import { sequenceMcVersions } from "../utils/mcVersion.ts";

interface DownloadTask {
  id: string;
  url: string;
  destination: string;
  status: string;
  bytes_downloaded: number;
  total_bytes?: number | null;
  retries: number;
  error?: string | null;
}

export function DownloadsPage() {
  const { locale, defaultDownloadProvider, t } = useUiStore();
  const isZh = locale === "zh-CN";
  const { client, connState, instances } = useMfpStore();

  const providers = getDownloadProviders();
  const initialProvider = getDownloadProvider(defaultDownloadProvider)
    ? defaultDownloadProvider
    : (providers[0]?.id ?? "fastmirror");
  const [providerId, setProviderId] = useState<string>(initialProvider);
  const [targetDir, setTargetDir] = useState<string>("downloads");
  const [search, setSearch] = useState("");
  const [cores, setCores] = useState<CoreSummary[]>([]);
  const [loadingCores, setLoadingCores] = useState(false);
  const [mirrorError, setMirrorError] = useState<string | null>(null);

  const [selectedCore, setSelectedCore] = useState<CoreSummary | null>(null);
  const [selectedCoreDesc, setSelectedCoreDesc] = useState<string | undefined>(undefined);
  const [versions, setVersions] = useState<string[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<string>("");
  const [builds, setBuilds] = useState<BuildSummary[]>([]);
  const [loadingBuilds, setLoadingBuilds] = useState(false);

  // Live download queue
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [dest, setDest] = useState("downloads/server.jar");
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  // Generic custom AList browser modal state
  const [alistOpen, setAlistOpen] = useState(false);
  const [alistHost, setAlistHost] = useState("https://mirrors.rainyun.com");
  const [alistPath, setAlistPath] = useState("/minecraft");
  const [alistEntries, setAlistEntries] = useState<Array<{ name: string; size?: number; is_dir?: boolean }>>([]);
  const [alistLoading, setAlistLoading] = useState(false);
  const [alistError, setAlistError] = useState<string | null>(null);
  const coresReqRef = useRef(0);
  const buildsReqRef = useRef(0);

  const activeProvider = getDownloadProvider(providerId);

  async function refreshTasks() {
    if (!client) return;
    try {
      const dl = await client.request<{ downloads: DownloadTask[] }>("mcsl.download.list", {});
      setTasks(dl.downloads ?? []);
    } catch {
      setTasks([]);
    }
  }

  async function loadCores(id = providerId) {
    const adapter = getDownloadProvider(id);
    if (!adapter) return;
    const reqId = ++coresReqRef.current;
    buildsReqRef.current += 1;
    setLoadingCores(true);
    setMirrorError(null);
    setSelectedCore(null);
    setSelectedCoreDesc(undefined);
    setVersions([]);
    setSelectedVersion("");
    setBuilds([]);
    try {
      const list = await adapter.fetchCores();
      if (reqId !== coresReqRef.current) return;
      setCores(list);
    } catch (err) {
      if (reqId !== coresReqRef.current) return;
      setCores([]);
      setMirrorError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === coresReqRef.current) setLoadingCores(false);
    }
  }

  useEffect(() => {
    void loadCores(providerId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId]);

  useEffect(() => {
    if (connState === "connected") void refreshTasks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, connState]);

  async function handleSelectCore(core: CoreSummary) {
    if (!activeProvider) return;
    const reqId = ++buildsReqRef.current;
    setSelectedCore(core);
    setSelectedCoreDesc(core.description);
    setBuilds([]);
    setMirrorError(null);
    try {
      const [rawVers, desc] = await Promise.all([
        activeProvider.fetchVersions ? activeProvider.fetchVersions(core) : Promise.resolve(core.versions ?? []),
        activeProvider.fetchDescription ? activeProvider.fetchDescription(core) : Promise.resolve(core.description),
      ]);
      if (reqId !== buildsReqRef.current) return;
      if (desc) setSelectedCoreDesc(desc);
      const vers = sequenceMcVersions(rawVers);
      setVersions(vers);
      const firstVer = vers[0] ?? "";
      setSelectedVersion(firstVer);
      setLoadingBuilds(true);
      const list = await activeProvider.fetchBuilds(core, firstVer || undefined);
      if (reqId !== buildsReqRef.current) return;
      setBuilds(list);
    } catch (err) {
      if (reqId !== buildsReqRef.current) return;
      setMirrorError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === buildsReqRef.current) setLoadingBuilds(false);
    }
  }

  async function handleSelectVersion(ver: string) {
    if (!activeProvider || !selectedCore) return;
    const reqId = ++buildsReqRef.current;
    setSelectedVersion(ver);
    setLoadingBuilds(true);
    setMirrorError(null);
    try {
      const list = await activeProvider.fetchBuilds(selectedCore, ver);
      if (reqId !== buildsReqRef.current) return;
      setBuilds(list);
    } catch (err) {
      if (reqId !== buildsReqRef.current) return;
      setMirrorError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === buildsReqRef.current) setLoadingBuilds(false);
    }
  }

  async function handleDownloadBuild(build: BuildSummary) {
    if (!client || !selectedCore || !activeProvider) return;
    setMirrorError(null);
    setQueueNotice(null);
    try {
      const dlUrl =
        build.downloadUrl ??
        (await activeProvider.resolveDownloadUrl?.(selectedCore, build, selectedVersion));
      if (!dlUrl) throw new Error("No download URL available for this build");
      const destination =
        targetDir === "downloads"
          ? `downloads/${build.filename}`
          : `instances/${targetDir}/${build.filename}`;
      await client.request("mcsl.download.create", {
        url: dlUrl,
        destination,
        expected_sha1: build.sha1,
        expected_sha256: build.sha256,
      });
      setQueueNotice(isZh ? `已加入下载队列：${destination}` : `Queued: ${destination}`);
      await refreshTasks();
    } catch (err) {
      setMirrorError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleQueueCustomUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!client || !url.trim()) return;
    await client.request("mcsl.download.create", {
      url: url.trim(),
      destination: dest.trim() || "downloads/artifact.bin",
    });
    setUrl("");
    setCustomModalOpen(false);
    setQueueNotice(isZh ? "已加入自定义下载队列。" : "Custom download queued.");
    await refreshTasks();
  }

  async function browseAlist(path = alistPath) {
    setAlistLoading(true);
    setAlistError(null);
    try {
      const res = await fetch(
        `/api/client/alist/list?host=${encodeURIComponent(alistHost.trim())}&path=${encodeURIComponent(path)}`,
        { headers: (await import("../stores/authStore.ts")).useAuthStore.getState().authHeaders() },
      );
      const data = (await res.json()) as {
        code?: number;
        message?: string;
        error?: string;
        data?: { content?: Array<{ name: string; size?: number; is_dir?: boolean }> };
      };
      if (!res.ok || (data.code && data.code !== 200)) {
        throw new Error(data.error ?? data.message ?? `HTTP ${res.status}`);
      }
      setAlistPath(path);
      setAlistEntries(data.data?.content ?? []);
    } catch (err) {
      setAlistEntries([]);
      setAlistError(err instanceof Error ? err.message : String(err));
    } finally {
      setAlistLoading(false);
    }
  }

  async function downloadAlistFile(name: string) {
    if (!client) return;
    const fullPath = `${alistPath.replace(/\/$/, "")}/${name}`;
    setAlistError(null);
    try {
      const res = await fetch(
        `/api/client/alist/get?host=${encodeURIComponent(alistHost.trim())}&path=${encodeURIComponent(fullPath)}`,
        { headers: (await import("../stores/authStore.ts")).useAuthStore.getState().authHeaders() },
      );
      const data = (await res.json()) as { data?: { raw_url?: string }; error?: string; message?: string };
      const rawUrl = data.data?.raw_url;
      if (!rawUrl) throw new Error(data.error ?? data.message ?? "No download URL returned");
      const destination =
        targetDir === "downloads" ? `downloads/${name}` : `instances/${targetDir}/${name}`;
      await client.request("mcsl.download.create", { url: rawUrl, destination });
      setQueueNotice(isZh ? `已加入下载队列：${destination}` : `Queued: ${destination}`);
      setAlistOpen(false);
      await refreshTasks();
    } catch (err) {
      setAlistError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCancel(id: string) {
    if (!client) return;
    await client.request("mcsl.download.cancel", { id });
    await refreshTasks();
  }

  async function handleRetry(id: string) {
    if (!client) return;
    await client.request("mcsl.download.retry", { id });
    await refreshTasks();
  }

  const filteredCores = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cores;
    return cores.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.tag ?? "").toLowerCase().includes(q) ||
        (c.description ?? "").toLowerCase().includes(q),
    );
  }, [cores, search]);

  return (
    <section className="space-y-5">
      {/* Provider tabs (extensible registry) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {providers.map((p) => (
            <Button
              key={p.id}
              size="sm"
              variant={providerId === p.id ? "primary" : "ghost"}
              onClick={() => setProviderId(p.id)}
            >
              {p.displayName}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="w-48">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isZh ? "搜索核心..." : "Search cores..."}
            />
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setAlistOpen(true);
              void browseAlist(alistPath);
            }}
          >
            <HardDrive className="h-3.5 w-3.5" />
            AList
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={connState !== "connected"}
            onClick={() => setCustomModalOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            {isZh ? "自定义下载" : "Custom Download"}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              void loadCores(providerId);
              void refreshTasks();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t("action.refresh")}
          </Button>
        </div>
      </div>

      {activeProvider && (
        <p className="text-xs text-[var(--muted)]">
          {isZh ? activeProvider.descriptionZh : activeProvider.descriptionEn}
        </p>
      )}
      {mirrorError && <p className="text-sm text-rose-500">{mirrorError}</p>}
      {queueNotice && <p className="text-sm text-[var(--brand-text)]">{queueNotice}</p>}

      {/* WPF Core Browser + Build Selector */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-7">
          {loadingCores ? (
            <Card className="p-8 text-center text-sm text-[var(--muted)]">
              {isZh ? "正在从镜像源获取核心列表..." : "Loading cores from mirror..."}
            </Card>
          ) : filteredCores.length === 0 ? (
            <Card>
              <EmptyState
                message={isZh ? "当前镜像源暂无核心数据（可在下方输入自定义 URL 下载）。" : "No cores returned by mirror (use custom URL below)."}
              />
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {filteredCores.map((core) => {
                const active = selectedCore?.id === core.id;
                return (
                  <button
                    key={core.id}
                    type="button"
                    onClick={() => void handleSelectCore(core)}
                    className="text-left"
                  >
                    <Card
                      className={`h-full gap-1.5 p-4 transition-colors ${
                        active
                          ? "border-[var(--brand-text)] ring-1 ring-[var(--brand-text)]"
                          : "hover:border-[var(--brand-text)]/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold">{core.name}</span>
                        <div className="flex shrink-0 items-center gap-1">
                          {core.recommended && (
                            <Badge tone="success">
                              <Star className="mr-0.5 inline h-3 w-3" />
                              {isZh ? "推荐" : "Rec"}
                            </Badge>
                          )}
                          {core.tag && <Badge tone="neutral">{core.tag}</Badge>}
                        </div>
                      </div>
                      {core.description && (
                        <p className="line-clamp-2 text-xs text-[var(--muted)]">
                          {core.description}
                        </p>
                      )}
                      {core.homepage && (
                        <a
                          href={core.homepage}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--brand-text)] hover:underline"
                        >
                          {core.homepage}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </Card>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <motion.div
          key={selectedCore?.id ?? "none"}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="lg:col-span-5"
        >
          <Card className="space-y-4 p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">
                {selectedCore
                  ? `${selectedCore.name} · ${isZh ? "构建列表" : "Builds"}`
                  : isZh
                    ? "请选择左侧核心"
                    : "Select a core"}
              </h2>
            </div>

            {selectedCore && selectedCoreDesc && (
              <p className="text-xs text-[var(--muted)]">{selectedCoreDesc}</p>
            )}

            {selectedCore && versions.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  {isZh ? "Minecraft 版本" : "Minecraft Version"}
                </Label>
                <Select
                  fullWidth
                  selectedKey={selectedVersion}
                  onSelectionChange={(key) => {
                    if (key) void handleSelectVersion(String(key));
                  }}
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {versions.map((v) => (
                        <ListBox.Item key={v} id={v} textValue={v}>
                          {v}
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>
            )}

            {selectedCore && instances.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  {isZh ? "下载保存位置" : "Destination"}
                </Label>
                <Select
                  fullWidth
                  selectedKey={targetDir}
                  onSelectionChange={(key) => {
                    if (key) setTargetDir(String(key));
                  }}
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item key="downloads" id="downloads" textValue="downloads/">
                        {isZh ? "全局下载目录 (downloads/)" : "Global Downloads (downloads/)"}
                      </ListBox.Item>
                      {instances.map((inst) => (
                        <ListBox.Item key={inst.id} id={inst.id} textValue={inst.name}>
                          {isZh ? `实例：${inst.name}` : `Instance: ${inst.name}`}
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>
            )}

            {!selectedCore ? (
              <EmptyState message={isZh ? "点击任意核心查看可用版本与构建。" : "Click any core to browse versions and builds."} />
            ) : loadingBuilds ? (
              <div className="py-6 text-center text-xs text-[var(--muted)]">
                {isZh ? "加载构建列表中..." : "Loading builds..."}
              </div>
            ) : builds.length === 0 ? (
              <EmptyState message={isZh ? "该版本暂无可用构建。" : "No builds found for this version."} />
            ) : (
              <ul className="max-h-96 divide-y divide-[var(--border)] overflow-y-auto">
                {builds.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="truncate font-medium">{b.label}</div>
                      {b.sha1 && (
                        <div className="truncate font-mono text-[10px] text-[var(--muted)]">
                          SHA-1: {b.sha1}
                        </div>
                      )}
                      {b.sha256 && (
                        <div className="truncate font-mono text-[10px] text-[var(--muted)]">
                          SHA-256: {b.sha256}
                        </div>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={connState !== "connected"}
                      onClick={() => void handleDownloadBuild(b)}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {isZh ? "下载" : "Download"}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </motion.div>
      </div>

      {/* Custom URL Download Modal (opened via toolbar button) */}
      <Modal isOpen={customModalOpen} onOpenChange={setCustomModalOpen}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <form onSubmit={(e) => void handleQueueCustomUrl(e)}>
                <Modal.Header>
                  <Modal.Heading>
                    {isZh ? "自定义链接下载" : "Custom URL Download"}
                  </Modal.Heading>
                </Modal.Header>
                <Modal.Body className="space-y-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t("downloads.queue.url")}</Label>
                    <Input
                      autoFocus
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://example.com/server.jar"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t("downloads.queue.dest")}</Label>
                    <Input value={dest} onChange={(e) => setDest(e.target.value)} required />
                  </div>
                </Modal.Body>
                <Modal.Footer>
                  <Button type="button" variant="ghost" onClick={() => setCustomModalOpen(false)}>
                    {t("action.cancel")}
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={connState !== "connected" || !url.trim()}
                  >
                    <Plus className="h-4 w-4" />
                    {t("downloads.queue.create")}
                  </Button>
                </Modal.Footer>
              </form>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Generic AList Browser Modal */}
      <Modal isOpen={alistOpen} onOpenChange={setAlistOpen}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <Modal.Header>
                <Modal.Heading>{isZh ? "自定义 AList 镜像浏览" : "Custom AList Browser"}</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <div className="min-w-48 flex-1">
                    <Input value={alistHost} onChange={(e) => setAlistHost(e.target.value)} placeholder="https://mirrors.rainyun.com" />
                  </div>
                  <div className="w-36">
                    <Input value={alistPath} onChange={(e) => setAlistPath(e.target.value)} placeholder="/" />
                  </div>
                  <Button size="sm" variant="primary" isDisabled={alistLoading} onClick={() => void browseAlist(alistPath)}>
                    {isZh ? "浏览" : "Browse"}
                  </Button>
                </div>
                {alistError && <p className="text-xs text-rose-500">{alistError}</p>}
                <div className="max-h-72 overflow-y-auto rounded-lg border border-[var(--border)]">
                  {alistPath !== "/" && (
                    <button
                      type="button"
                      onClick={() => {
                        const parts = alistPath.split("/").filter(Boolean);
                        parts.pop();
                        void browseAlist(`/${parts.join("/")}`);
                      }}
                      className="flex w-full items-center gap-2 border-b border-[var(--border)] px-3 py-2 text-left text-xs hover:bg-[var(--default)]"
                    >
                      <Folder className="h-3.5 w-3.5" /> ..
                    </button>
                  )}
                  {alistEntries.map((item) => (
                    <div
                      key={item.name}
                      className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2 text-xs last:border-b-0"
                    >
                      {item.is_dir ? (
                        <button
                          type="button"
                          onClick={() => void browseAlist(`${alistPath.replace(/\/$/, "")}/${item.name}`)}
                          className="flex min-w-0 flex-1 items-center gap-2 truncate text-left font-medium text-[var(--brand-text)]"
                        >
                          <Folder className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{item.name}</span>
                        </button>
                      ) : (
                        <>
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          <Button
                            size="sm"
                            variant="primary"
                            isDisabled={connState !== "connected"}
                            onClick={() => void downloadAlistFile(item.name)}
                          >
                            <Download className="h-3 w-3" />
                            {isZh ? "下载" : "Get"}
                          </Button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </Modal.Body>
              <Modal.Footer>
                <Button variant="ghost" onClick={() => setAlistOpen(false)}>
                  {t("action.cancel")}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Download Queue */}
      <Card className="space-y-3 p-5">
        <h2 className="text-sm font-semibold">{t("downloads.queue.title")}</h2>
        {tasks.length === 0 ? (
          <EmptyState message={t("downloads.queue.empty")} />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {tasks.map((task) => (
              <li
                key={task.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <Badge
                      tone={
                        task.status === "completed"
                          ? "success"
                          : task.status === "failed"
                            ? "danger"
                            : task.status === "cancelled"
                              ? "warning"
                              : "primary"
                      }
                    >
                      {task.status}
                    </Badge>
                    <span className="truncate font-mono text-xs">{task.destination}</span>
                  </div>
                  <div className="truncate text-xs text-[var(--muted)]">{task.url}</div>
                  <div className="text-xs text-[var(--muted)]">
                    {task.bytes_downloaded}
                    {task.total_bytes ? ` / ${task.total_bytes}` : ""} B
                    {task.error ? ` — ${task.error}` : ""}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {(task.status === "queued" || task.status === "downloading") && (
                    <Button size="sm" variant="danger" onClick={() => void handleCancel(task.id)}>
                      <XCircle className="h-3.5 w-3.5" />
                      {t("action.cancel")}
                    </Button>
                  )}
                  {(task.status === "failed" || task.status === "cancelled") && (
                    <Button size="sm" onClick={() => void handleRetry(task.id)}>
                      <RotateCcw className="h-3.5 w-3.5" />
                      {t("downloads.queue.retry")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}
