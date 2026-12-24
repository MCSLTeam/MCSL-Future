import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useParams, Link, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Copy,
  Download,
  FilePlus,
  FolderArchive,
  FolderPlus,
  Maximize2,
  Minimize2,
  MoreVertical,
  Pencil,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Skull,
  Square,
  Trash2,
  Upload,
} from "lucide-react";

import { BinaryFrameKind, type EventNotification } from "@mcslteam/mcsl-protocol-ts";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Input,
  Label,
  Modal,
  PageHeader,
} from "@mcslteam/mcsl-ui-kit";

const CodeEditor = lazy(() => import("../components/CodeEditor.tsx"));

import type { DirEntry, MonitoringSnapshot, ProcessSnapshot } from "../api/types.ts";
import { useAuthStore } from "../stores/authStore.ts";
import { useMfpStore } from "../stores/mfpStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import {
  buildInstanceStartPayload,
  type InstanceSettingsMeta,
} from "../utils/instanceStart.ts";

import { BackupsTab } from "./instance-detail/BackupsTab.tsx";
import { BoardTab } from "./instance-detail/BoardTab.tsx";
import { ComponentsTab } from "./instance-detail/ComponentsTab.tsx";
import { EventRulesTab, type EventRuleItem } from "./instance-detail/EventRulesTab.tsx";
import { SchedulesTab } from "./instance-detail/SchedulesTab.tsx";
import { SettingsTab } from "./instance-detail/SettingsTab.tsx";
import type {
  BackupRecord,
  RestorePlan,
  ScheduleRecord,
  TabId,
} from "./instance-detail/types.ts";

function statusLabel(state: string, isZh: boolean, logOnlyLabel: string, isLogOnly: boolean): string {
  if (isLogOnly) return logOnlyLabel;
  switch (state) {
    case "running":
      return isZh ? "运行中" : "Running";
    case "starting":
      return isZh ? "启动中" : "Starting";
    case "stopping":
      return isZh ? "停止中" : "Stopping";
    case "stopped":
      return isZh ? "已停止" : "Stopped";
    case "crashed":
      return isZh ? "已崩溃" : "Crashed";
    default:
      return state;
  }
}

interface RichDirEntry extends DirEntry {
  modified_ms?: number | null;
}

function isArchiveFile(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".zip") || lower.endsWith(".tar.gz") || lower.endsWith(".tgz");
}

function isImageFile(name: string): boolean {
  return /\.(png|jpe?g|gif|webp)$/i.test(name);
}

function formatModified(ms?: number | null): string {
  if (!ms) return "-";
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return "-";
  }
}

export function InstanceDetailPage() {
  const { id = "" } = useParams();
  const [searchParams] = useSearchParams();
  const { t, locale } = useUiStore();
  const isZh = locale === "zh-CN";
  const token = useAuthStore((s) => s.token);
  const { client, instances, nodes, activeNodeId, refreshInstances } = useMfpStore();
  const instance = instances.find((i) => i.id === id);
  const activeNode = nodes.find((n) => n.id === activeNodeId);

  const initialTab = (() => {
    const q = searchParams.get("tab");
    const valid: TabId[] = ["board", "console", "files", "components", "backups", "schedules", "rules", "settings"];
    return q && valid.includes(q as TabId) ? (q as TabId) : "board";
  })();
  const [tab, setTab] = useState<TabId>(initialTab);
  const [proc, setProc] = useState<ProcessSnapshot | null>(null);
  const [mon, setMon] = useState<MonitoringSnapshot | null>(null);
  const [settingsMeta, setSettingsMeta] = useState<InstanceSettingsMeta>({});
  const [powerMenuOpen, setPowerMenuOpen] = useState(false);
  const [consoleFullscreen, setConsoleFullscreen] = useState(false);
  const [command, setCommand] = useState("");
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [cmdHistoryIdx, setCmdHistoryIdx] = useState<number>(-1);
  const [logFilter, setLogFilter] = useState("");
  const [logsCopied, setLogsCopied] = useState(false);
  const rawLogsRef = useRef<string[]>([]);
  const logFilterRef = useRef("");
  logFilterRef.current = logFilter;

  // Files state (with history, batch select, drag-and-drop, archive & image preview)
  const [cwd, setCwd] = useState(".");
  const [dirHistory, setDirHistory] = useState<string[]>(["."]);
  const [dirHistIdx, setDirHistIdx] = useState(0);
  const [entries, setEntries] = useState<RichDirEntry[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const [filesDragOver, setFilesDragOver] = useState(false);
  const [previewImg, setPreviewImg] = useState<{ name: string; url: string } | null>(null);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [editingOriginal, setEditingOriginal] = useState("");
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  // HeroUI v3 Modal prompt replacing window.prompt
  const [promptMode, setPromptMode] = useState<"folder" | "file" | null>(null);
  const [promptValue, setPromptValue] = useState("");
  const [renameTarget, setRenameTarget] = useState<DirEntry | null>(null);
  const [renameValue, setRenameValue] = useState("");

  // Backups state
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [backupLabel, setBackupLabel] = useState("manual");
  const [restorePlan, setRestorePlan] = useState<RestorePlan | null>(null);
  const [restoreTokenInput, setRestoreTokenInput] = useState("");
  const [backupError, setBackupError] = useState<string | null>(null);

  // Schedules state
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [schedName, setSchedName] = useState("Nightly Backup");
  const [schedCron, setSchedCron] = useState("0 3 * * *");
  const [schedAction, setSchedAction] = useState("backup");
  const [schedError, setSchedError] = useState<string | null>(null);

  // Settings / visual event rules state
  const [settingsJson, setSettingsJson] = useState("{}");
  const [eventRules, setEventRules] = useState<EventRuleItem[]>([]);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const termContainerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const consoleSessionIdRef = useRef<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function loadProcess() {
    if (!client || !id) return;
    const res = await client.request<ProcessSnapshot>("mcsl.instance.process.get", {
      instance_id: id,
    });
    setProc(res);
  }

  function formatLogLine(line: string): string {
    if (line.includes("\x1b[")) return line;
    if (/\/(ERROR|FATAL|SEVERE)\b|\b(ERROR|FATAL|Exception|Caused by:)/i.test(line)) {
      return `\x1b[31m${line}\x1b[0m`;
    }
    if (/\/WARN\b|\bWARNING\b|\bWARN:/i.test(line)) {
      return `\x1b[33m${line}\x1b[0m`;
    }
    if (/\/INFO\b/i.test(line)) {
      return `\x1b[36m${line}\x1b[0m`;
    }
    return line;
  }

  function redrawTerminal() {
    const term = termRef.current;
    if (!term) return;
    const q = logFilterRef.current.trim().toLowerCase();
    term.reset();
    for (const line of rawLogsRef.current) {
      if (!q || line.toLowerCase().includes(q)) {
        term.writeln(formatLogLine(line));
      }
    }
    term.scrollToBottom();
  }

  async function loadLogs() {
    if (!client || !id || !termRef.current) return;
    const res = await client.request<{ lines: string[] }>("mcsl.instance.log.get", {
      instance_id: id,
      limit: 500,
    });
    rawLogsRef.current = res.lines ?? [];
    redrawTerminal();
  }

  const instanceRoot = id ? `instances/${id}` : ".";

  function toFsPath(relPath: string): string {
    const cleaned = relPath
      .split("/")
      .filter((seg) => seg && seg !== "." && seg !== "..")
      .join("/");
    if (!cleaned) return instanceRoot;
    return instanceRoot === "." ? cleaned : `${instanceRoot}/${cleaned}`;
  }

  async function loadDir(relPath = cwd, recordHistory = true) {
    const safeRel = relPath
      .split("/")
      .filter((seg) => seg && seg !== "." && seg !== "..")
      .join("/");
    const normalized = safeRel || ".";
    const fsPath = toFsPath(normalized);
    setSelectedFiles(new Set());
    try {
      if (activeNodeId && id) {
        const res = await fetch(
          `/api/client/daemon/${activeNodeId}/files/${id}?path=${encodeURIComponent(normalized)}`,
          { headers: token ? { Authorization: `Bearer ${token}` } : {} },
        );
        if (res.ok) {
          const data = (await res.json()) as { entries?: RichDirEntry[] };
          setEntries(data.entries ?? []);
          setCwd(normalized);
          if (recordHistory) {
            setDirHistory((prev) => {
              const sliced = prev.slice(0, dirHistIdx + 1);
              if (sliced[sliced.length - 1] === normalized) return sliced;
              const next = [...sliced, normalized];
              setDirHistIdx(next.length - 1);
              return next;
            });
          }
          return;
        }
      }
      if (!client) return;
      const res = await client.request<{ entries: DirEntry[] }>("mcsl.directory.list", {
        path: fsPath,
      });
      setEntries(res.entries ?? []);
      setCwd(normalized);
    } catch {
      setEntries([]);
      setCwd(normalized);
    }
  }

  function handleNavBack() {
    if (dirHistIdx <= 0) return;
    const nextIdx = dirHistIdx - 1;
    setDirHistIdx(nextIdx);
    void loadDir(dirHistory[nextIdx], false);
  }

  function handleNavForward() {
    if (dirHistIdx >= dirHistory.length - 1) return;
    const nextIdx = dirHistIdx + 1;
    setDirHistIdx(nextIdx);
    void loadDir(dirHistory[nextIdx], false);
  }

  async function handleExtractArchive(entry: RichDirEntry) {
    if (!activeNodeId || !id) return;
    const rel = cwd === "." ? entry.name : `${cwd}/${entry.name}`;
    const res = await fetch(`/api/client/daemon/${activeNodeId}/fs/${id}/extract`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ path: rel, dest_dir: cwd }),
    });
    if (!res.ok) {
      setActionError(await res.text());
      return;
    }
    setUploadStatus(isZh ? `已解压 ${entry.name}` : `Extracted ${entry.name}`);
    window.setTimeout(() => setUploadStatus(null), 2000);
    await loadDir(cwd, false);
  }

  async function handleCompressSelected() {
    if (!activeNodeId || !id || selectedFiles.size === 0) return;
    const paths = Array.from(selectedFiles).map((n) => (cwd === "." ? n : `${cwd}/${n}`));
    const archiveName =
      cwd === "." ? `archive-${Date.now()}.tar.gz` : `${cwd}/archive-${Date.now()}.tar.gz`;
    const res = await fetch(`/api/client/daemon/${activeNodeId}/fs/${id}/compress`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ paths, archive_name: archiveName }),
    });
    if (!res.ok) {
      setActionError(await res.text());
      return;
    }
    await loadDir(cwd, false);
  }

  async function handleBatchDeleteFiles() {
    if (!client || selectedFiles.size === 0) return;
    for (const name of selectedFiles) {
      const entry = entries.find((e) => e.name === name);
      if (entry) await handleDeleteEntry(entry);
    }
    await loadDir(cwd, false);
  }

  async function handlePreviewImage(entry: RichDirEntry) {
    if (!client) return;
    const target = toFsPath(cwd === "." ? entry.name : `${cwd}/${entry.name}`);
    const open = await client.request<{ session_id: string; size: number; max_chunk_size: number }>(
      "mcsl.file.download.open",
      { path: target },
    );
    const parts: BlobPart[] = [];
    let offset = 0;
    let done = false;
    while (!done) {
      const chunkPromise = new Promise<Uint8Array>((resolve) => {
        const unsub = client.onBinary((frame) => {
          if (frame.header.sessionId === open.session_id) {
            unsub();
            resolve(new Uint8Array(frame.payload));
          }
        });
      });
      const resp = await client.request<{ length: number; is_final: boolean }>(
        "mcsl.file.download.read",
        { session_id: open.session_id, offset, length: open.max_chunk_size },
      );
      parts.push(new Uint8Array(await chunkPromise));
      offset += resp.length;
      done = resp.is_final;
    }
    await client.request("mcsl.file.download.close", { session_id: open.session_id });
    const url = URL.createObjectURL(new Blob(parts));
    setPreviewImg({ name: entry.name, url });
  }

  async function loadBackups() {
    if (!client || !id) return;
    const res = await client.request<{ backups: BackupRecord[] }>("mcsl.backup.list", {
      instance_id: id,
    });
    setBackups(res.backups ?? []);
  }

  async function loadSchedules() {
    if (!client || !id) return;
    const res = await client.request<{ schedules: ScheduleRecord[] }>("mcsl.schedule.list", {
      instance_id: id,
    });
    setSchedules(res.schedules ?? []);
  }

  async function loadMeta() {
    if (!client || !id) return;
    const s = await client.request<{ settings: unknown }>("mcsl.instance.settings.get", {
      instance_id: id,
    });
    const parsedSettings =
      s.settings && typeof s.settings === "object"
        ? (s.settings as InstanceSettingsMeta)
        : {};
    setSettingsMeta(parsedSettings);
    setSettingsJson(JSON.stringify(parsedSettings, null, 2));
    const r = await client.request<{ rules: unknown }>("mcsl.instance.event-rules.get", {
      instance_id: id,
    });
    const rawRules = Array.isArray(r.rules) ? r.rules : [];
    setEventRules(
      rawRules.map((item, idx) => {
        const rec = (item && typeof item === "object" ? item : {}) as Partial<EventRuleItem>;
        return {
          id: typeof rec.id === "string" && rec.id ? rec.id : `rule-${idx}-${Date.now()}`,
          name: typeof rec.name === "string" && rec.name ? rec.name : `Rule ${idx + 1}`,
          enabled: typeof rec.enabled === "boolean" ? rec.enabled : true,
          trigger: typeof rec.trigger === "string" && rec.trigger ? rec.trigger : "console_output",
          keyword: typeof rec.keyword === "string" ? rec.keyword : undefined,
          action: typeof rec.action === "string" && rec.action ? rec.action : "notify",
          payload: typeof rec.payload === "string" ? rec.payload : undefined,
        };
      }),
    );
  }

  useEffect(() => {
    void loadProcess();
    void loadMeta();
    if (!client) return;
    let cancelled = false;
    const pollAll = async () => {
      try {
        const [snap, procSnap] = await Promise.all([
          client.request<MonitoringSnapshot>("mcsl.monitoring.current.get", {}),
          client.request<ProcessSnapshot>("mcsl.instance.process.get", { instance_id: id }),
        ]);
        if (!cancelled) {
          setMon(snap);
          setProc(procSnap);
        }
      } catch {
        // ignore transient errors
      }
    };
    void pollAll();
    const timer = window.setInterval(() => void pollAll(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, id]);

  useEffect(() => {
    if (tab !== "console" || !termContainerRef.current) return;
    const container = termContainerRef.current;
    const term = new Terminal({
      convertEol: true,
      scrollback: 5000,
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.35,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
      theme: {
        background: "#0a0a0a",
        foreground: "#e5e5e5",
        cursor: "#22E8B5",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    fit.fit();
    termRef.current = term;
    void loadLogs();

    const syncConsoleSize = () => {
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      try {
        fit.fit();
      } catch {
        return;
      }
      const sid = consoleSessionIdRef.current;
      if (client && sid) {
        void client
          .request("mcsl.instance.console.resize", {
            session_id: sid,
            cols: term.cols,
            rows: term.rows,
          })
          .catch(() => {});
      }
    };

    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => syncConsoleSize()) : null;
    ro?.observe(container);

    let unsubLog: (() => void) | undefined;
    if (client && id) {
      unsubLog = client.onEvent((ev: EventNotification) => {
        if (ev.method !== "mcsl.event.instance.log") return;
        const meta = ev.params.meta as { instance_id?: string } | null | undefined;
        const data = ev.params.data as { log?: string } | null | undefined;
        if (meta?.instance_id === id && typeof data?.log === "string") {
          rawLogsRef.current.push(data.log);
          if (rawLogsRef.current.length > 2000) {
            rawLogsRef.current.splice(0, rawLogsRef.current.length - 2000);
          }
          const q = logFilterRef.current.trim().toLowerCase();
          if (!q || data.log.toLowerCase().includes(q)) {
            term.writeln(formatLogLine(data.log));
          }
        }
      });
      void client.subscribe("mcsl.event.instance.log").catch(() => {});
    }

    window.addEventListener("resize", syncConsoleSize);
    return () => {
      window.removeEventListener("resize", syncConsoleSize);
      ro?.disconnect();
      unsubLog?.();
      const sid = consoleSessionIdRef.current;
      consoleSessionIdRef.current = null;
      if (client && sid) {
        void client.request("mcsl.instance.console.close", { session_id: sid }).catch(() => {});
      }
      term.dispose();
      termRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, client, id]);

  // Attach/detach console session using the daemon-issued session_id whenever the process becomes attachable.
  useEffect(() => {
    if (tab !== "console" || !client || !id) return;
    if (!proc?.console_attachable || proc.log_only_after_restart) {
      const sid = consoleSessionIdRef.current;
      if (sid) {
        consoleSessionIdRef.current = null;
        void client.request("mcsl.instance.console.close", { session_id: sid }).catch(() => {});
      }
      return;
    }
    if (consoleSessionIdRef.current) return;
    let cancelled = false;
    const cols = termRef.current?.cols ?? 80;
    const rows = termRef.current?.rows ?? 24;
    void client
      .request<{ session_id: string }>("mcsl.instance.console.open", {
        instance_id: id,
        cols,
        rows,
      })
      .then((res) => {
        if (cancelled) {
          void client
            .request("mcsl.instance.console.close", { session_id: res.session_id })
            .catch(() => {});
          return;
        }
        consoleSessionIdRef.current = res.session_id;
        void client
          .request("mcsl.instance.console.resize", {
            session_id: res.session_id,
            cols: termRef.current?.cols ?? cols,
            rows: termRef.current?.rows ?? rows,
          })
          .catch(() => {});
      })
      .catch(() => {
        consoleSessionIdRef.current = null;
      });
    return () => {
      cancelled = true;
    };
  }, [tab, client, id, proc?.console_attachable, proc?.log_only_after_restart]);

  useEffect(() => {
    if (tab === "console") redrawTerminal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logFilter]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
    return () => window.cancelAnimationFrame(raf);
  }, [consoleFullscreen]);

  useEffect(() => {
    setCwd(".");
    setEditingPath(null);
    if (tab === "files") void loadDir(".");
    if (tab === "backups") void loadBackups();
    if (tab === "schedules") void loadSchedules();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, client, id]);

  async function handleStart() {
    if (!client || !id) return;
    setPowerMenuOpen(false);
    setActionError(null);
    try {
      const payload = buildInstanceStartPayload(settingsMeta);
      await client.request("mcsl.instance.start", {
        instance_id: id,
        ...payload,
      });
      if (termRef.current) termRef.current.reset();
      await loadProcess();
      await refreshInstances();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleHalt(force = false) {
    if (!client || !id) return;
    setPowerMenuOpen(false);
    setActionError(null);
    try {
      const method = force ? "mcsl.instance.halt" : "mcsl.instance.stop";
      await client.request(method, { instance_id: id, force });
      await loadProcess();
      await refreshInstances();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      await loadProcess();
      await refreshInstances();
    }
  }

  async function handleRestart() {
    await handleHalt(false);
    await handleStart();
  }

  async function handleSendCommand(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = command.trim();
    if (!client || !id || !trimmed) return;
    await client.request("mcsl.instance.command.send", {
      instance_id: id,
      command: trimmed,
    });
    setCmdHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 50));
    setCmdHistoryIdx(-1);
    setCommand("");
  }

  function handleCommandKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowUp") {
      if (!cmdHistory.length) return;
      e.preventDefault();
      const next = Math.min(cmdHistory.length - 1, cmdHistoryIdx + 1);
      setCmdHistoryIdx(next);
      setCommand(cmdHistory[next] ?? "");
    } else if (e.key === "ArrowDown") {
      if (cmdHistoryIdx < 0) return;
      e.preventDefault();
      const next = cmdHistoryIdx - 1;
      setCmdHistoryIdx(next);
      setCommand(next >= 0 ? (cmdHistory[next] ?? "") : "");
    }
  }

  async function handleCopyLogs() {
    try {
      await navigator.clipboard.writeText(rawLogsRef.current.join("\n"));
      setLogsCopied(true);
      window.setTimeout(() => setLogsCopied(false), 1600);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  }

  async function handleOpenFile(entry: RichDirEntry) {
    const nextRel = cwd === "." ? entry.name : `${cwd}/${entry.name}`;
    if (entry.is_dir) {
      await loadDir(nextRel);
      return;
    }
    if (isImageFile(entry.name)) {
      await handlePreviewImage(entry);
      return;
    }
    if (!client) return;
    const res = await client.request<{ content: string }>("mcsl.file.read", {
      path: toFsPath(nextRel),
    });
    const content = res.content ?? "";
    setEditingPath(nextRel);
    setEditingContent(content);
    setEditingOriginal(content);
  }

  async function handleReloadFile() {
    if (!client || !editingPath) return;
    const res = await client.request<{ content: string }>("mcsl.file.read", {
      path: toFsPath(editingPath),
    });
    const content = res.content ?? "";
    setEditingContent(content);
    setEditingOriginal(content);
  }

  async function handleSaveFile() {
    if (!client || !editingPath) return;
    await client.request("mcsl.file.write", {
      path: toFsPath(editingPath),
      content: editingContent,
    });
    setEditingOriginal(editingContent);
    setSavedNotice(t("action.saved"));
    setTimeout(() => setSavedNotice(null), 1800);
    await loadDir(cwd);
  }

  async function handleSubmitPrompt(e: React.FormEvent) {
    e.preventDefault();
    if (!client || !promptMode || !promptValue.trim()) return;
    const name = promptValue.trim();
    const targetRel = cwd === "." ? name : `${cwd}/${name}`;
    const target = toFsPath(targetRel);
    if (promptMode === "folder") {
      await client.request("mcsl.directory.create", { path: target });
    } else {
      await client.request("mcsl.file.write", { path: target, content: "" });
    }
    setPromptMode(null);
    setPromptValue("");
    await loadDir(cwd);
  }

  async function handleSubmitRename(e: React.FormEvent) {
    e.preventDefault();
    if (!client || !renameTarget || !renameValue.trim()) return;
    const nextName = renameValue.trim();
    if (nextName === renameTarget.name || nextName.includes("/") || nextName === "..") return;
    const srcRel = cwd === "." ? renameTarget.name : `${cwd}/${renameTarget.name}`;
    const dstRel = cwd === "." ? nextName : `${cwd}/${nextName}`;
    const method = renameTarget.is_dir ? "mcsl.directory.rename" : "mcsl.file.rename";
    await client.request(method, {
      source: toFsPath(srcRel),
      destination: toFsPath(dstRel),
    });
    setRenameTarget(null);
    setRenameValue("");
    await loadDir(cwd);
  }

  async function handleDeleteEntry(entry: DirEntry) {
    if (!client) return;
    const target = toFsPath(cwd === "." ? entry.name : `${cwd}/${entry.name}`);
    if (entry.is_dir) {
      await client.request("mcsl.directory.delete", { path: target });
    } else {
      await client.request("mcsl.file.delete", { path: target });
    }
    await loadDir(cwd);
  }

  async function handleUploadFile(file: File | undefined) {
    if (!client || !file) return;
    const target = toFsPath(cwd === "." ? file.name : `${cwd}/${file.name}`);
    setUploadStatus(`${t("detail.files.uploading")}: 0%`);
    const open = await client.request<{ session_id: string; max_chunk_size: number }>(
      "mcsl.file.upload.open",
      { path: target, max_chunk_size: 262_144 },
    );
    const buf = new Uint8Array(await file.arrayBuffer());
    const chunkSize = open.max_chunk_size;
    let offset = 0;

    const unsub = client.onUploadAck((ack) => {
      if (ack.params.session_id === open.session_id && ack.params.status === "accepted") {
        const pct = buf.byteLength
          ? Math.min(100, Math.round(((ack.params.offset + ack.params.length) / buf.byteLength) * 100))
          : 100;
        setUploadStatus(`${t("detail.files.uploading")}: ${pct}%`);
      }
    });

    try {
      while (offset < buf.byteLength) {
        const slice = buf.subarray(offset, offset + chunkSize);
        client.sendBinaryFrame(BinaryFrameKind.UploadChunk, open.session_id, BigInt(offset), slice);
        offset += slice.byteLength;
      }
      await client.request("mcsl.file.upload.close", { session_id: open.session_id });
      setUploadStatus(null);
      await loadDir(cwd);
    } finally {
      unsub();
    }
  }

  async function handleDownloadFile(entry: DirEntry) {
    if (!client) return;
    const target = toFsPath(cwd === "." ? entry.name : `${cwd}/${entry.name}`);
    const open = await client.request<{ session_id: string; size: number; max_chunk_size: number }>(
      "mcsl.file.download.open",
      { path: target },
    );
    const parts: BlobPart[] = [];
    let offset = 0;
    let done = false;

    const waitNextChunk = () =>
      new Promise<Uint8Array>((resolve) => {
        const unsub = client.onBinary((frame) => {
          if (frame.header.sessionId === open.session_id) {
            unsub();
            resolve(new Uint8Array(frame.payload));
          }
        });
      });

    while (!done) {
      const chunkPromise = waitNextChunk();
      const resp = await client.request<{ length: number; is_final: boolean }>(
        "mcsl.file.download.read",
        { session_id: open.session_id, offset, length: open.max_chunk_size },
      );
      const chunk = await chunkPromise;
      parts.push(new Uint8Array(chunk));
      offset += resp.length;
      done = resp.is_final;
    }
    await client.request("mcsl.file.download.close", { session_id: open.session_id });

    const blob = new Blob(parts);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = entry.name;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // Backup handlers
  async function handleCreateBackup(e: React.FormEvent) {
    e.preventDefault();
    if (!client || !id) return;
    setBackupError(null);
    try {
      await client.request("mcsl.backup.create", {
        instance_id: id,
        label: backupLabel.trim() || "manual",
      });
      await loadBackups();
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDeleteBackup(backupId: string) {
    if (!client) return;
    await client.request("mcsl.backup.delete", { id: backupId });
    await loadBackups();
  }

  async function handlePruneBackups() {
    if (!client || !id) return;
    await client.request("mcsl.backup.prune", { instance_id: id, keep_latest: 3 });
    await loadBackups();
  }

  async function handlePlanRestore(backupId: string) {
    if (!client) return;
    setBackupError(null);
    const res = await client.request<{ plan: RestorePlan }>("mcsl.backup.restore.plan", {
      backup_id: backupId,
    });
    setRestorePlan(res.plan);
    setRestoreTokenInput("");
  }

  async function handleConfirmAndExecuteRestore(e: React.FormEvent) {
    e.preventDefault();
    if (!client || !restorePlan) return;
    setBackupError(null);
    try {
      await client.request("mcsl.backup.restore.confirm", {
        plan_id: restorePlan.id,
        confirm_token: restoreTokenInput.trim(),
      });
      await client.request("mcsl.backup.restore.execute", {
        plan_id: restorePlan.id,
      });
      setRestorePlan(null);
      setRestoreTokenInput("");
      setSavedNotice(t("action.saved"));
      setTimeout(() => setSavedNotice(null), 1800);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : String(err));
    }
  }

  // Schedule handlers
  async function handleCreateSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!client || !id) return;
    setSchedError(null);
    try {
      await client.request("mcsl.schedule.create", {
        instance_id: id,
        name: schedName.trim() || "schedule",
        cron: schedCron.trim(),
        action: schedAction.trim() || "backup",
        enabled: true,
      });
      await loadSchedules();
    } catch (err) {
      setSchedError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleToggleSchedule(s: ScheduleRecord) {
    if (!client) return;
    await client.request("mcsl.schedule.enable", { id: s.id, enabled: !s.enabled });
    await loadSchedules();
  }

  async function handleTriggerSchedule(schedId: string) {
    if (!client) return;
    await client.request("mcsl.schedule.trigger", { id: schedId });
    await loadSchedules();
  }

  async function handleDeleteSchedule(schedId: string) {
    if (!client) return;
    await client.request("mcsl.schedule.delete", { id: schedId });
    await loadSchedules();
  }

  async function handleSaveSettingsMeta(nextMeta: InstanceSettingsMeta) {
    if (!client || !id) return;
    await client.request("mcsl.instance.settings.update", {
      instance_id: id,
      settings: nextMeta,
    });
    setSettingsMeta(nextMeta);
    setSettingsJson(JSON.stringify(nextMeta, null, 2));
    setSavedNotice(t("action.saved"));
    setTimeout(() => setSavedNotice(null), 1800);
  }

  async function handleSaveSettingsRaw(raw: string) {
    if (!client || !id) return;
    const parsed = JSON.parse(raw) as InstanceSettingsMeta;
    await handleSaveSettingsMeta(parsed);
  }

  async function handleSaveRules(nextRules: EventRuleItem[]) {
    if (!client || !id) return;
    await client.request("mcsl.instance.event-rules.update", {
      instance_id: id,
      rules: nextRules,
    });
    setEventRules(nextRules);
    setSavedNotice(t("action.saved"));
    setTimeout(() => setSavedNotice(null), 1800);
  }

  const isLogOnly = proc?.log_only_after_restart === true;
  const isRunning = proc?.observed_state === "running" || proc?.observed_state === "starting";
  const canSendCommand = proc?.console_attachable === true && !isLogOnly;

  const tabs: Array<[TabId, string]> = [
    ["board", isZh ? "概览" : "Board"],
    ["console", t("detail.tab.console")],
    ["files", t("detail.tab.files")],
    ["components", isZh ? "模组 / 插件" : "Mods & Plugins"],
    ["backups", t("detail.tab.backups")],
    ["schedules", t("detail.tab.schedules")],
    ["rules", isZh ? "事件触发" : "Event Triggers"],
    ["settings", t("detail.tab.settings")],
  ];

  return (
    <section className="space-y-5">
      <div className="flex items-center gap-3">
        <Link to="/instances">
          <Button size="sm" variant="ghost">
            <ArrowLeft className="h-4 w-4" />
            {t("nav.instances")}
          </Button>
        </Link>
      </div>

      {/* Single authoritative state badge + single contextual action + tucked power menu */}
      <PageHeader
        title={instance?.name ?? id}
        actions={
          <>
            {proc && (
              <Badge tone={isLogOnly ? "warning" : isRunning ? "success" : "neutral"}>
                {statusLabel(proc.observed_state, isZh, t("status.log_only"), isLogOnly)}
              </Badge>
            )}
            {!isRunning ? (
              <Button size="sm" variant="primary" onClick={() => void handleStart()}>
                <Play className="h-3.5 w-3.5" />
                {t("action.start")}
              </Button>
            ) : (
              <Button size="sm" variant="danger" onClick={() => void handleHalt(false)}>
                <Square className="h-3.5 w-3.5" />
                {t("action.stop")}
              </Button>
            )}
            <div className="relative">
              <Button
                size="sm"
                variant="secondary"
                isIconOnly
                title={isZh ? "更多操作" : "More"}
                onClick={() => setPowerMenuOpen((v) => !v)}
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
              {powerMenuOpen && (
                <div className="absolute right-0 top-10 z-30 min-w-36 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1 shadow-lg">
                  {isRunning ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleRestart()}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--default)]"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                        {isZh ? "重启" : "Restart"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleHalt(true)}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-amber-500 hover:bg-amber-500/10"
                      >
                        <Skull className="h-3.5 w-3.5" />
                        {isZh ? "强制结束" : "Kill"}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleStart()}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--default)]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {t("action.start")}
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        }
      />

      {/* WPF InstanceConsole/Window.xaml top navigation tabs */}
      {actionError && <p className="text-xs text-rose-500">{actionError}</p>}
      <div className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-2">
        {tabs.map(([tabId, label]) => (
          <Button
            key={tabId}
            size="sm"
            variant={tab === tabId ? "primary" : "ghost"}
            onClick={() => setTab(tabId)}
          >
            {label}
          </Button>
        ))}
      </div>

      <motion.div
        key={tab}
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      >
        {tab === "board" && (
          <BoardTab
            client={client}
            nodeId={activeNodeId}
            instanceId={id}
            nodeName={activeNode?.name}
            endpointUrl={activeNode?.endpointUrl}
            proc={proc}
            mon={mon}
            meta={settingsMeta}
            version={instance?.version ?? "-"}
          />
        )}

        {tab === "console" && (
          <div
            className={
              consoleFullscreen
                ? "fixed inset-0 z-50 flex flex-col gap-3 bg-[var(--background)] p-4"
                : "space-y-3"
            }
          >
            {isLogOnly && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                {t("detail.console.log_only_warning")}
              </div>
            )}

            {/* WPF CommandPage clean console toolbar with search filter & Copy All */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="hidden truncate text-xs text-[var(--muted)] sm:inline">
                  {settingsMeta.core_path
                    ? `${settingsMeta.core_path}${settingsMeta.mc_version ? ` · ${settingsMeta.mc_version}` : ""}`
                    : isZh
                      ? "实时控制台"
                      : "Live Console"}
                </span>
                <div className="relative max-w-60 flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
                  <input
                    type="text"
                    value={logFilter}
                    onChange={(e) => setLogFilter(e.target.value)}
                    placeholder={isZh ? "筛选日志..." : "Filter logs..."}
                    className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] pl-8 pr-2.5 text-xs outline-none focus:border-[var(--brand-text)]"
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void handleCopyLogs()}
                  title={isZh ? "复制全部日志" : "Copy All Logs"}
                >
                  {logsCopied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void loadLogs()}
                  title={t("action.refresh")}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConsoleFullscreen((v) => !v)}
                  title={consoleFullscreen ? (isZh ? "退出全屏" : "Exit Fullscreen") : (isZh ? "全屏" : "Fullscreen")}
                >
                  {consoleFullscreen ? (
                    <Minimize2 className="h-3.5 w-3.5" />
                  ) : (
                    <Maximize2 className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
            </div>

            <Card
              className={`overflow-hidden bg-neutral-950 p-2 ${consoleFullscreen ? "flex-1 min-h-0" : ""}`}
            >
              <div
                ref={termContainerRef}
                className={consoleFullscreen ? "h-full w-full" : "h-[380px] w-full sm:h-[420px]"}
              />
            </Card>

            <form onSubmit={(e) => void handleSendCommand(e)} className="flex gap-2">
              <Input
                value={command}
                onChange={(e) => {
                  setCommand(e.target.value);
                  setCmdHistoryIdx(-1);
                }}
                onKeyDown={handleCommandKeyDown}
                placeholder={
                  canSendCommand
                    ? t("detail.console.command_placeholder")
                    : t("detail.console.not_running_hint")
                }
                disabled={!canSendCommand}
              />
              <Button type="submit" variant="primary" disabled={!canSendCommand || !command.trim()}>
                <Send className="h-4 w-4" />
                {t("action.send")}
              </Button>
            </form>
          </div>
        )}

        {tab === "files" && (
          <div
            className={`space-y-4 rounded-2xl transition-colors ${
              filesDragOver ? "ring-2 ring-[var(--brand-text)] ring-offset-2" : ""
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              setFilesDragOver(true);
            }}
            onDragLeave={() => setFilesDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setFilesDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void handleUploadFile(f);
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm text-[var(--muted)]">
                <Button size="sm" variant="ghost" isIconOnly isDisabled={dirHistIdx <= 0} onClick={handleNavBack} title={isZh ? "后退" : "Back"}>
                  <ArrowLeft className="h-3.5 w-3.5" />
                </Button>
                <Button size="sm" variant="ghost" isIconOnly isDisabled={dirHistIdx >= dirHistory.length - 1} onClick={handleNavForward} title={isZh ? "前进" : "Forward"}>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  isIconOnly
                  isDisabled={cwd === "."}
                  onClick={() => {
                    const parts = cwd.split("/");
                    parts.pop();
                    void loadDir(parts.length ? parts.join("/") : ".");
                  }}
                  title={isZh ? "上一级" : "Up"}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </Button>
                <Button size="sm" variant="ghost" isIconOnly onClick={() => void loadDir(cwd, false)} title={t("action.refresh")}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
                <span className="ml-1">
                  {t("detail.files.path")}: <code className="font-mono">{cwd}</code>
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {selectedFiles.size > 0 && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => void handleCompressSelected()}>
                      <FolderArchive className="h-3.5 w-3.5" />
                      {isZh ? `打包 (${selectedFiles.size})` : `Archive (${selectedFiles.size})`}
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => void handleBatchDeleteFiles()}>
                      <Trash2 className="h-3.5 w-3.5" />
                      {isZh ? "批量删除" : "Delete"}
                    </Button>
                  </>
                )}
                <Button
                  size="sm"
                  onClick={() => {
                    setPromptValue("");
                    setPromptMode("folder");
                  }}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  {t("action.new_folder")}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setPromptValue("");
                    setPromptMode("file");
                  }}
                >
                  <FilePlus className="h-3.5 w-3.5" />
                  {t("action.new_file")}
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-3.5 w-3.5" />
                  {t("action.upload")}
                </Button>
              </div>
            </div>

            {uploadStatus && <p className="text-xs text-[var(--brand-text)]">{uploadStatus}</p>}

            {editingPath ? (
              <div className="space-y-2">
                {savedNotice && <p className="text-xs text-[var(--brand-text)]">{savedNotice}</p>}
                <Suspense
                  fallback={
                    <Card className="p-10 text-center text-xs text-[var(--muted)]">
                      {t("detail.files.editor_loading")}
                    </Card>
                  }
                >
                  <CodeEditor
                    filename={editingPath}
                    value={editingContent}
                    onChange={setEditingContent}
                    dirty={editingContent !== editingOriginal}
                    showToolbar
                    height="520px"
                    onSave={() => void handleSaveFile()}
                    onReload={() => void handleReloadFile()}
                    onClose={() => setEditingPath(null)}
                  />
                </Suspense>
              </div>
            ) : (
              <Card className="p-0">
                {entries.length === 0 ? (
                  <EmptyState message={t("detail.files.empty")} />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-[var(--border)] bg-[var(--background)] text-xs uppercase text-[var(--muted)]">
                        <tr>
                          <th className="w-10 px-4 py-3">
                            <Checkbox
                              isSelected={entries.length > 0 && selectedFiles.size === entries.length}
                              onChange={(checked) =>
                                setSelectedFiles(checked ? new Set(entries.map((e) => e.name)) : new Set())
                              }
                            >
                              <Checkbox.Content>
                                <Checkbox.Control>
                                  <Checkbox.Indicator />
                                </Checkbox.Control>
                              </Checkbox.Content>
                            </Checkbox>
                          </th>
                          <th className="whitespace-nowrap px-4 py-3">{t("detail.files.name")}</th>
                          <th className="whitespace-nowrap px-4 py-3">{isZh ? "修改时间" : "Modified"}</th>
                          <th className="whitespace-nowrap px-4 py-3">{t("detail.files.type")}</th>
                          <th className="whitespace-nowrap px-4 py-3">{t("detail.files.size")}</th>
                          <th className="whitespace-nowrap px-4 py-3 text-right">
                            {t("instances.actions")}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]">
                        {entries.map((entry) => (
                          <tr key={entry.name}>
                            <td className="px-4 py-2.5">
                              <Checkbox
                                isSelected={selectedFiles.has(entry.name)}
                                onChange={() =>
                                  setSelectedFiles((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(entry.name)) next.delete(entry.name);
                                    else next.add(entry.name);
                                    return next;
                                  })
                                }
                              >
                                <Checkbox.Content>
                                  <Checkbox.Control>
                                    <Checkbox.Indicator />
                                  </Checkbox.Control>
                                </Checkbox.Content>
                              </Checkbox>
                            </td>
                            <td className="px-4 py-2.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => void handleOpenFile(entry)}
                                className="max-w-full justify-start truncate px-2 font-medium text-[var(--brand-text)]"
                              >
                                {entry.name}
                              </Button>
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-[var(--muted)]">
                              {formatModified(entry.modified_ms)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-xs text-[var(--muted)]">
                              {entry.is_dir ? t("detail.files.dir") : t("detail.files.file")}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-xs text-[var(--muted)]">
                              {entry.is_dir ? "-" : `${entry.size} B`}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right">
                              <div className="inline-flex gap-1">
                                {!entry.is_dir && isArchiveFile(entry.name) && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    isIconOnly
                                    onClick={() => void handleExtractArchive(entry)}
                                    title={isZh ? "解压到当前目录" : "Extract here"}
                                  >
                                    <Archive className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  isIconOnly
                                  onClick={() => {
                                    setRenameTarget(entry);
                                    setRenameValue(entry.name);
                                  }}
                                  title={t("action.rename")}
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </Button>
                                {!entry.is_dir && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    isIconOnly
                                    onClick={() => void handleDownloadFile(entry)}
                                    title={t("action.download")}
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="danger"
                                  isIconOnly
                                  onClick={() => void handleDeleteEntry(entry)}
                                  title={t("action.delete")}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            )}
          </div>
        )}

        {tab === "components" && (
          <ComponentsTab
            client={client}
            nodeId={activeNodeId}
            instanceId={id}
            onLocateDir={(subDir) => {
              setTab("files");
              void loadDir(subDir);
            }}
          />
        )}

        {tab === "backups" && (
          <BackupsTab
            t={t}
            backups={backups}
            backupLabel={backupLabel}
            backupError={backupError}
            savedNotice={savedNotice}
            onBackupLabelChange={setBackupLabel}
            onCreateBackup={(e) => void handleCreateBackup(e)}
            onPruneBackups={() => void handlePruneBackups()}
            onPlanRestore={(backupId) => void handlePlanRestore(backupId)}
            onDeleteBackup={(backupId) => void handleDeleteBackup(backupId)}
          />
        )}

        {tab === "schedules" && (
          <SchedulesTab
            t={t}
            schedules={schedules}
            schedName={schedName}
            schedCron={schedCron}
            schedAction={schedAction}
            schedError={schedError}
            onNameChange={setSchedName}
            onCronChange={setSchedCron}
            onActionChange={setSchedAction}
            onCreate={(e) => void handleCreateSchedule(e)}
            onToggle={(s) => void handleToggleSchedule(s)}
            onTrigger={(schedId) => void handleTriggerSchedule(schedId)}
            onDelete={(schedId) => void handleDeleteSchedule(schedId)}
          />
        )}

        {tab === "settings" && (
          <SettingsTab
            t={t}
            client={client}
            nodeId={activeNodeId}
            instanceId={id}
            instanceName={instance?.name}
            meta={settingsMeta}
            rawJson={settingsJson}
            savedNotice={savedNotice}
            onRenamed={() => void refreshInstances()}
            onSaveMeta={(next) => void handleSaveSettingsMeta(next)}
            onSaveRawJson={(raw) => void handleSaveSettingsRaw(raw)}
          />
        )}

        {tab === "rules" && (
          <EventRulesTab
            t={t}
            rules={eventRules}
            savedNotice={savedNotice}
            onChange={setEventRules}
            onSave={(next) => void handleSaveRules(next)}
          />
        )}
      </motion.div>

      {/* HeroUI v3 Modal for New Folder / New File (replaces window.prompt) */}
      <Modal isOpen={promptMode !== null} onOpenChange={(open) => !open && setPromptMode(null)}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <form onSubmit={(e) => void handleSubmitPrompt(e)}>
                <Modal.Header>
                  <Modal.Heading>
                    {promptMode === "folder"
                      ? t("detail.files.new_folder_title")
                      : t("detail.files.new_file_title")}
                  </Modal.Heading>
                </Modal.Header>
                <Modal.Body>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t("detail.files.prompt_name")}</Label>
                    <Input
                      autoFocus
                      value={promptValue}
                      onChange={(e) => setPromptValue(e.target.value)}
                    />
                  </div>
                </Modal.Body>
                <Modal.Footer>
                  <Button variant="ghost" onClick={() => setPromptMode(null)}>
                    {t("action.cancel")}
                  </Button>
                  <Button type="submit" variant="primary" disabled={!promptValue.trim()}>
                    {t("action.create")}
                  </Button>
                </Modal.Footer>
              </form>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Inline Image Preview Modal */}
      <Modal
        isOpen={previewImg !== null}
        onOpenChange={(open) => {
          if (!open && previewImg) {
            URL.revokeObjectURL(previewImg.url);
            setPreviewImg(null);
          }
        }}
      >
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <Modal.Header>
                <Modal.Heading>{previewImg?.name}</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="flex justify-center">
                {previewImg && (
                  <img
                    src={previewImg.url}
                    alt={previewImg.name}
                    className="max-h-[70vh] max-w-full rounded-lg object-contain"
                  />
                )}
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* HeroUI v3 Modal for Rename File / Folder */}
      <Modal
        isOpen={renameTarget !== null}
        onOpenChange={(open) => !open && setRenameTarget(null)}
      >
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <form onSubmit={(e) => void handleSubmitRename(e)}>
                <Modal.Header>
                  <Modal.Heading>{t("action.rename")}</Modal.Heading>
                </Modal.Header>
                <Modal.Body>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t("detail.files.prompt_name")}</Label>
                    <Input
                      autoFocus
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                    />
                  </div>
                </Modal.Body>
                <Modal.Footer>
                  <Button variant="ghost" onClick={() => setRenameTarget(null)}>
                    {t("action.cancel")}
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={
                      !renameValue.trim() ||
                      renameValue.trim() === renameTarget?.name ||
                      renameValue.includes("/")
                    }
                  >
                    {t("action.save")}
                  </Button>
                </Modal.Footer>
              </form>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* HeroUI v3 Modal for Backup Restore confirmation token */}
      <Modal isOpen={restorePlan !== null} onOpenChange={(open) => !open && setRestorePlan(null)}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <form onSubmit={(e) => void handleConfirmAndExecuteRestore(e)}>
                <Modal.Header>
                  <Modal.Heading>{t("detail.backups.restore_title")}</Modal.Heading>
                </Modal.Header>
                <Modal.Body className="space-y-3">
                  <p className="text-sm text-[var(--muted)]">{t("detail.backups.restore_warning")}</p>
                  <div className="rounded-lg border border-[var(--border)] bg-[var(--background)] p-2.5">
                    <code className="break-all font-mono text-xs">{restorePlan?.confirm_token}</code>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t("detail.backups.confirm_token")}</Label>
                    <Input
                      autoFocus
                      value={restoreTokenInput}
                      onChange={(e) => setRestoreTokenInput(e.target.value)}
                    />
                  </div>
                  {backupError && <p className="text-xs text-rose-500">{backupError}</p>}
                </Modal.Body>
                <Modal.Footer>
                  <Button variant="ghost" onClick={() => setRestorePlan(null)}>
                    {t("action.cancel")}
                  </Button>
                  <Button
                    type="submit"
                    variant="danger"
                    disabled={restoreTokenInput.trim() !== restorePlan?.confirm_token}
                  >
                    {t("detail.backups.confirm_execute")}
                  </Button>
                </Modal.Footer>
              </form>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </section>
  );
}
