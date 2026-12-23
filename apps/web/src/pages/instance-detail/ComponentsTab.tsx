import { useEffect, useRef, useState } from "react";
import { Package, Power, RefreshCw, Trash2, Upload } from "lucide-react";

import { BinaryFrameKind, type MfpClient } from "@mcslteam/mcsl-protocol-ts";
import { Badge, Button, Card, EmptyState } from "@mcslteam/mcsl-ui-kit";

import { useAuthStore } from "../../stores/authStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";

interface ComponentItem {
  name: string;
  filename: string;
  enabled: boolean;
  size_bytes: number;
}

interface ComponentsTabProps {
  client: MfpClient | null;
  nodeId: string | null;
  instanceId: string;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/**
 * WPF-aligned Mods / Plugins component manager scanning `mods/` and `plugins/`
 * inside the instance directory, supporting enable/disable (`.jar` <-> `.jar.disabled`),
 * chunked `.jar` upload, and removal.
 */
export function ComponentsTab({ client, nodeId, instanceId }: ComponentsTabProps) {
  const isZh = useUiStore((s) => s.locale) === "zh-CN";
  const token = useAuthStore((s) => s.token);
  const [kind, setKind] = useState<"mods" | "plugins">("mods");
  const [mods, setMods] = useState<ComponentItem[]>([]);
  const [plugins, setPlugins] = useState<ComponentItem[]>([]);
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
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as { mods?: ComponentItem[]; plugins?: ComponentItem[] };
      setMods(data.mods ?? []);
      setPlugins(data.plugins ?? []);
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
      if (!res.ok) {
        throw new Error(await res.text());
      }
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

  async function handleUpload(file: File | undefined) {
    if (!client || !instanceId || !file) return;
    setError(null);
    const target = `instances/${instanceId}/${kind}/${file.name}`;
    setUploadStatus(isZh ? "正在上传: 0%" : "Uploading: 0%");
    try {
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
        const pct = buf.byteLength ? Math.min(100, Math.round((offset / buf.byteLength) * 100)) : 100;
        setUploadStatus(isZh ? `正在上传: ${pct}%` : `Uploading: ${pct}%`);
      }
      await client.request("mcsl.file.upload.close", { session_id: open.session_id });
      setUploadStatus(null);
      await loadComponents();
    } catch (err) {
      setUploadStatus(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const items = kind === "mods" ? mods : plugins;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={kind === "mods" ? "primary" : "secondary"}
            onClick={() => setKind("mods")}
          >
            <Package className="h-3.5 w-3.5" />
            {isZh ? `模组 (${mods.length})` : `Mods (${mods.length})`}
          </Button>
          <Button
            size="sm"
            variant={kind === "plugins" ? "primary" : "secondary"}
            onClick={() => setKind("plugins")}
          >
            <Package className="h-3.5 w-3.5" />
            {isZh ? `插件 (${plugins.length})` : `Plugins (${plugins.length})`}
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => void loadComponents()} isDisabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".jar"
            className="hidden"
            onChange={(e) => {
              void handleUpload(e.target.files?.[0]);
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
                  ? "mods 目录暂无模组文件（.jar）。"
                  : "No mods (.jar) found in mods/."
                : isZh
                  ? "plugins 目录暂无插件文件（.jar）。"
                  : "No plugins (.jar) found in plugins/."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border)] bg-[var(--background)] text-xs uppercase text-[var(--muted)]">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3">{isZh ? "名称" : "Name"}</th>
                  <th className="whitespace-nowrap px-4 py-3">{isZh ? "状态" : "State"}</th>
                  <th className="whitespace-nowrap px-4 py-3">{isZh ? "大小" : "Size"}</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">{isZh ? "操作" : "Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {items.map((item) => (
                  <tr key={item.filename}>
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{item.name}</div>
                      <div className="font-mono text-[11px] text-[var(--muted)]">{item.filename}</div>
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
