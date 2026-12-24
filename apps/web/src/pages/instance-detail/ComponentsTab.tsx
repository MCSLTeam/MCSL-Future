import { useEffect, useRef, useState } from "react";
import { FolderOpen, Package, Power, RefreshCw, Trash2, Upload } from "lucide-react";

import { BinaryFrameKind, type MfpClient } from "@mcslteam/mcsl-protocol-ts";
import { Badge, Button, Card, Checkbox, EmptyState } from "@mcslteam/mcsl-ui-kit";

import { useAuthStore } from "../../stores/authStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";

interface ComponentItem {
  name: string;
  filename: string;
  enabled: boolean;
  size_bytes: number;
  version?: string | null;
  description?: string | null;
  client_only?: boolean;
}

interface ComponentsTabProps {
  client: MfpClient | null;
  nodeId: string | null;
  instanceId: string;
  onLocateDir?: (subDir: "mods" | "plugins") => void;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/**
 * WPF-aligned Mods / Plugins component manager scanning `mods/` and `plugins/`
 * inside the instance directory, parsing `.jar` metadata (`fabric.mod.json`, `quilt.mod.json`,
 * `mods.toml`, `neoforge.mods.toml`, `plugin.yml`, `velocity-plugin.json`), with drag-and-drop
 * upload, batch selection, enable/disable toggle, and Locate in Files.
 */
export function ComponentsTab({ client, nodeId, instanceId, onLocateDir }: ComponentsTabProps) {
  const isZh = useUiStore((s) => s.locale) === "zh-CN";
  const token = useAuthStore((s) => s.token);
  const [kind, setKind] = useState<"mods" | "plugins">("mods");
  const [mods, setMods] = useState<ComponentItem[]>([]);
  const [plugins, setPlugins] = useState<ComponentItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragOver, setDragOver] = useState(false);
  const [loading, setLoading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  async function loadComponents() {
    if (!nodeId || !instanceId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/client/daemon/${nodeId}/components/${instanceId}`, {
        headers: authHeaders,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { mods?: ComponentItem[]; plugins?: ComponentItem[] };
      setMods(data.mods ?? []);
      setPlugins(data.plugins ?? []);
      setSelected(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadComponents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId, instanceId]);

  async function handleToggle(item: ComponentItem) {
    if (!nodeId || !instanceId) return;
    setError(null);
    try {
      const res = await fetch(`/api/client/daemon/${nodeId}/components/${instanceId}/toggle`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ kind, filename: item.filename }),
      });
      if (!res.ok) throw new Error(await res.text());
      await loadComponents();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(item: ComponentItem) {
    if (!client || !instanceId) return;
    setError(null);
    try {
      await client.request("mcsl.file.delete", {
        path: `instances/${instanceId}/${kind}/${item.filename}`,
      });
      await loadComponents();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleBatchAction(mode: "enable" | "disable" | "delete") {
    const items = kind === "mods" ? mods : plugins;
    const targets = items.filter((it) => selected.has(it.filename));
    for (const item of targets) {
      if (mode === "delete") {
        await handleDelete(item);
      } else if ((mode === "enable" && !item.enabled) || (mode === "disable" && item.enabled)) {
        await fetch(`/api/client/daemon/${nodeId}/components/${instanceId}/toggle`, {
          method: "POST",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ kind, filename: item.filename }),
        }).catch(() => {});
      }
    }
    await loadComponents();
  }

  async function uploadJarFiles(files: FileList | File[]) {
    if (!client || !instanceId) return;
    const jars = Array.from(files).filter((f) => f.name.toLowerCase().endsWith(".jar"));
    if (jars.length === 0) {
      setError(isZh ? "仅支持上传 .jar 文件。" : "Only .jar files are supported.");
      return;
    }
    setError(null);
    try {
      for (const file of jars) {
        const target = `instances/${instanceId}/${kind}/${file.name}`;
        setUploadStatus(isZh ? `正在上传 ${file.name}...` : `Uploading ${file.name}...`);
        const open = await client.request<{ session_id: string; max_chunk_size: number }>(
          "mcsl.file.upload.open",
          { path: target, max_chunk_size: 262_144 },
        );
        const buf = new Uint8Array(await file.arrayBuffer());
        const chunkSize = open.max_chunk_size;
        let offset = 0;
        while (offset < buf.byteLength) {
          const slice = buf.subarray(offset, offset + chunkSize);
          client.sendBinaryFrame(BinaryFrameKind.UploadChunk, open.session_id, BigInt(offset), slice);
          offset += slice.byteLength;
        }
        await client.request("mcsl.file.upload.close", { session_id: open.session_id });
      }
      setUploadStatus(null);
      await loadComponents();
    } catch (err) {
      setUploadStatus(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function toggleSelect(filename: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(filename)) next.delete(filename);
      else next.add(filename);
      return next;
    });
  }

  const items = kind === "mods" ? mods : plugins;

  return (
    <div
      className={`space-y-4 rounded-2xl transition-colors ${
        dragOver ? "ring-2 ring-[var(--brand-text)] ring-offset-2" : ""
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) void uploadJarFiles(e.dataTransfer.files);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={kind === "mods" ? "primary" : "secondary"}
            onClick={() => {
              setKind("mods");
              setSelected(new Set());
            }}
          >
            <Package className="h-3.5 w-3.5" />
            {isZh ? `模组 (${mods.length})` : `Mods (${mods.length})`}
          </Button>
          <Button
            size="sm"
            variant={kind === "plugins" ? "primary" : "secondary"}
            onClick={() => {
              setKind("plugins");
              setSelected(new Set());
            }}
          >
            <Package className="h-3.5 w-3.5" />
            {isZh ? `插件 (${plugins.length})` : `Plugins (${plugins.length})`}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selected.size > 0 && (
            <>
              <Button size="sm" variant="secondary" onClick={() => void handleBatchAction("enable")}>
                {isZh ? `启用 (${selected.size})` : `Enable (${selected.size})`}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void handleBatchAction("disable")}>
                {isZh ? "禁用" : "Disable"}
              </Button>
              <Button size="sm" variant="danger" onClick={() => void handleBatchAction("delete")}>
                <Trash2 className="h-3.5 w-3.5" />
                {isZh ? "删除" : "Delete"}
              </Button>
            </>
          )}
          {onLocateDir && (
            <Button size="sm" variant="ghost" onClick={() => onLocateDir(kind)}>
              <FolderOpen className="h-3.5 w-3.5" />
              {isZh ? "在文件中打开" : "Locate"}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => void loadComponents()} isDisabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".jar"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void uploadJarFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button size="sm" variant="primary" onClick={() => fileRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            {isZh ? "上传 .jar" : "Upload .jar"}
          </Button>
        </div>
      </div>

      {uploadStatus && <p className="text-xs text-[var(--brand-text)]">{uploadStatus}</p>}
      {error && <p className="text-xs text-rose-500">{error}</p>}

      <Card className="p-0">
        {items.length === 0 ? (
          <EmptyState
            message={
              kind === "mods"
                ? isZh
                  ? "mods 目录暂无模组文件（.jar），可直接拖拽文件到此处上传。"
                  : "No mods (.jar) found in mods/. Drag & drop .jar files here to upload."
                : isZh
                  ? "plugins 目录暂无插件文件（.jar），可直接拖拽文件到此处上传。"
                  : "No plugins (.jar) found in plugins/. Drag & drop .jar files here to upload."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border)] bg-[var(--background)] text-xs uppercase text-[var(--muted)]">
                <tr>
                  <th className="w-10 px-4 py-3">
                    <Checkbox
                      isSelected={items.length > 0 && selected.size === items.length}
                      onChange={(checked) =>
                        setSelected(checked ? new Set(items.map((i) => i.filename)) : new Set())
                      }
                    >
                      <Checkbox.Content>
                        <Checkbox.Control>
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                      </Checkbox.Content>
                    </Checkbox>
                  </th>
                  <th className="whitespace-nowrap px-4 py-3">{isZh ? "名称 / 描述" : "Name / Description"}</th>
                  <th className="whitespace-nowrap px-4 py-3">{isZh ? "版本" : "Version"}</th>
                  <th className="whitespace-nowrap px-4 py-3">{isZh ? "状态" : "State"}</th>
                  <th className="whitespace-nowrap px-4 py-3">{isZh ? "大小" : "Size"}</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">{isZh ? "操作" : "Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {items.map((item) => (
                  <tr key={item.filename}>
                    <td className="px-4 py-2.5">
                      <Checkbox
                        isSelected={selected.has(item.filename)}
                        onChange={() => toggleSelect(item.filename)}
                      >
                        <Checkbox.Content>
                          <Checkbox.Control>
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                        </Checkbox.Content>
                      </Checkbox>
                    </td>
                    <td className="max-w-md px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{item.name}</span>
                        {item.client_only && (
                          <Badge tone="warning">{isZh ? "仅客户端" : "Client-side"}</Badge>
                        )}
                      </div>
                      {item.description && (
                        <div className="line-clamp-1 text-xs text-[var(--muted)]">{item.description}</div>
                      )}
                      <div className="font-mono text-[11px] text-[var(--muted)]">{item.filename}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-[var(--muted)]">
                      {item.version || "-"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <Badge tone={item.enabled ? "success" : "neutral"}>
                        {item.enabled ? (isZh ? "已启用" : "Enabled") : isZh ? "已禁用" : "Disabled"}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-[var(--muted)]">
                      {formatSize(item.size_bytes)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <div className="inline-flex gap-1">
                        <Button
                          size="sm"
                          variant={item.enabled ? "secondary" : "primary"}
                          onClick={() => void handleToggle(item)}
                        >
                          <Power className="h-3.5 w-3.5" />
                          {item.enabled ? (isZh ? "禁用" : "Disable") : isZh ? "启用" : "Enable"}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          isIconOnly
                          onClick={() => void handleDelete(item)}
                          title={isZh ? "删除" : "Delete"}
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
    </div>
  );
}
