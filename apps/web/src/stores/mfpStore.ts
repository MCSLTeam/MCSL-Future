import { create } from "zustand";
import { MfpClient, type EventNotification, type MfpConnectionState } from "@mcslteam/mcsl-protocol-ts";

import type { DaemonNodeEntry, InstanceSummary } from "../api/types.ts";
import { useAuthStore } from "./authStore.ts";

const NODES_STORAGE_KEY = "mcsl.nodes";

function loadNodes(): DaemonNodeEntry[] {
  try {
    const raw = localStorage.getItem(NODES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DaemonNodeEntry[]) : [];
  } catch {
    return [];
  }
}

function saveNodes(nodes: DaemonNodeEntry[]) {
  localStorage.setItem(NODES_STORAGE_KEY, JSON.stringify(nodes));
}

export type ConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting";

export interface NodeConnection {
  nodeId: string;
  connState: ConnectionState;
  connError: string | null;
  client: MfpClient | null;
  instances: InstanceSummary[];
  lastCatalogSeq: number;
  discoveredRpcCount: number;
}

function emptyConnection(nodeId: string): NodeConnection {
  return {
    nodeId,
    connState: "disconnected",
    connError: null,
    client: null,
    instances: [],
    lastCatalogSeq: 0,
    discoveredRpcCount: 0,
  };
}

function mapClientState(state: MfpConnectionState): ConnectionState {
  if (state === "connected") return "connected";
  if (state === "reconnecting") return "reconnecting";
  if (state === "connecting") return "connecting";
  return "disconnected";
}

function activeSnapshot(connections: Record<string, NodeConnection>, activeNodeId: string | null) {
  const active = activeNodeId ? connections[activeNodeId] : undefined;
  return {
    connState: active?.connState ?? ("disconnected" as ConnectionState),
    connError: active?.connError ?? null,
    client: active?.client ?? null,
    instances: active?.instances ?? [],
    lastCatalogSeq: active?.lastCatalogSeq ?? 0,
    discoveredRpcCount: active?.discoveredRpcCount ?? 0,
  };
}

interface ServerNodeDto {
  id: string;
  name: string;
  endpoint_url: string;
  tofu_fingerprint?: string | null;
  has_credential?: boolean;
}

function mapServerNode(node: ServerNodeDto): DaemonNodeEntry {
  return {
    id: node.id,
    name: node.name,
    endpointUrl: node.endpoint_url,
    token: "",
    tofuFingerprint: node.tofu_fingerprint ?? undefined,
    hasCredential: Boolean(node.has_credential),
    managed: true,
  };
}

function buildNodeWsUrl(node: DaemonNodeEntry): string {
  if (node.managed) {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const base = `${proto}//${window.location.host}/proxy/${encodeURIComponent(node.id)}/api/v2`;
    const jwt = useAuthStore.getState().token;
    return jwt ? `${base}?client_token=${encodeURIComponent(jwt)}` : base;
  }
  return node.token.trim()
    ? `${node.endpointUrl}${node.endpointUrl.includes("?") ? "&" : "?"}token=${encodeURIComponent(node.token.trim())}`
    : node.endpointUrl;
}

interface MfpState {
  nodes: DaemonNodeEntry[];
  managedByServer: boolean;
  nodesLoaded: boolean;
  nodesError: string | null;
  connections: Record<string, NodeConnection>;
  activeNodeId: string | null;
  connState: ConnectionState;
  connError: string | null;
  client: MfpClient | null;
  instances: InstanceSummary[];
  lastCatalogSeq: number;
  discoveredRpcCount: number;
  loadServerNodes: () => Promise<void>;
  addNode: (node: Omit<DaemonNodeEntry, "id">) => Promise<DaemonNodeEntry | null>;
  updateNode: (
    id: string,
    patch: { name: string; endpointUrl: string; token?: string },
  ) => Promise<DaemonNodeEntry | null>;
  removeNode: (id: string) => Promise<void>;
  setActiveNode: (id: string) => void;
  connectNode: (id: string) => Promise<void>;
  disconnectNode: (id: string) => void;
  disconnect: () => void;
  resetOnLogout: () => void;
  refreshInstances: (nodeId?: string) => Promise<void>;
  syncEventsOrSnapshot: (nodeId?: string) => Promise<void>;
}

export const useMfpStore = create<MfpState>((set, get) => {
  const patchConnection = (nodeId: string, patch: Partial<NodeConnection>) => {
    const prev = get().connections;
    const current = prev[nodeId] ?? emptyConnection(nodeId);
    const connections = { ...prev, [nodeId]: { ...current, ...patch } };
    const activeNodeId = get().activeNodeId;
    set({
      connections,
      ...(activeNodeId === nodeId ? activeSnapshot(connections, activeNodeId) : {}),
    });
  };

  return {
    nodes: loadNodes(),
    managedByServer: false,
    nodesLoaded: false,
    nodesError: null,
    connections: {},
    activeNodeId: null,
    connState: "disconnected",
    connError: null,
    client: null,
    instances: [],
    lastCatalogSeq: 0,
    discoveredRpcCount: 0,

    loadServerNodes: async () => {
      try {
        const res = await fetch("/api/client/nodes", {
          credentials: "same-origin",
          headers: useAuthStore.getState().authHeaders(),
        });
        if (!res.ok) {
          // If standalone Vite dev server (no backend) keep localStorage nodes.
          if (res.status === 404 || res.status === 502 || res.status === 503) {
            set({ managedByServer: false, nodesLoaded: true });
          } else {
            set({ nodesLoaded: true });
          }
          return;
        }
        const contentType = res.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          set({ managedByServer: false, nodesLoaded: true });
          return;
        }
        const data = (await res.json()) as { nodes?: ServerNodeDto[] };
        const serverNodes = (data.nodes ?? []).map(mapServerNode);
        set({ nodes: serverNodes, managedByServer: true, nodesLoaded: true, nodesError: null });

        // Auto-connect to the local daemon (or first registered node) via /proxy/{id}/api/v2.
        const currentActive = get().activeNodeId;
        const currentState = currentActive ? get().connections[currentActive]?.connState : undefined;
        const stillValid = currentActive && serverNodes.some((n) => n.id === currentActive);
        if (serverNodes.length > 0 && (!stillValid || currentState !== "connected")) {
          const preferred = serverNodes.find((n) => n.name === "local") ?? serverNodes[0];
          if (preferred && get().connections[preferred.id]?.connState !== "connecting") {
            void get().connectNode(preferred.id);
          }
        }
      } catch {
        set({ managedByServer: false, nodesLoaded: true });
      }
    },

    addNode: async (input) => {
      set({ nodesError: null });
      if (get().managedByServer) {
        try {
          const res = await fetch("/api/client/nodes", {
            method: "POST",
            credentials: "same-origin",
            headers: {
              "Content-Type": "application/json",
              ...useAuthStore.getState().authHeaders(),
            },
            body: JSON.stringify({
              name: input.name,
              endpoint_url: input.endpointUrl,
              token: input.token.trim() || undefined,
            }),
          });
          const data = (await res.json()) as {
            node?: ServerNodeDto;
            has_credential?: boolean;
            error?: string;
          };
          if (!res.ok || !data.node) {
            set({ nodesError: data.error ?? `HTTP ${res.status}` });
            return null;
          }
          const entry = mapServerNode({
            ...data.node,
            has_credential: data.has_credential,
          });
          const next = [...get().nodes.filter((n) => n.id !== entry.id), entry];
          set({ nodes: next });
          return entry;
        } catch (err) {
          set({ nodesError: err instanceof Error ? err.message : String(err) });
          return null;
        }
      }
      const entry: DaemonNodeEntry = {
        ...input,
        id: crypto.randomUUID(),
      };
      const next = [...get().nodes, entry];
      saveNodes(next);
      set({ nodes: next });
      return entry;
    },

    updateNode: async (id, patch) => {
      set({ nodesError: null });
      if (get().managedByServer) {
        try {
          const payload: Record<string, string> = {
            name: patch.name,
            endpoint_url: patch.endpointUrl,
          };
          if (patch.token !== undefined && patch.token.trim() !== "") {
            payload.token = patch.token.trim();
          }
          const res = await fetch(`/api/client/nodes/${encodeURIComponent(id)}`, {
            method: "PUT",
            credentials: "same-origin",
            headers: {
              "Content-Type": "application/json",
              ...useAuthStore.getState().authHeaders(),
            },
            body: JSON.stringify(payload),
          });
          const data = (await res.json()) as {
            node?: ServerNodeDto;
            has_credential?: boolean;
            error?: string;
          };
          if (!res.ok || !data.node) {
            set({ nodesError: data.error ?? `HTTP ${res.status}` });
            return null;
          }
          const updated = mapServerNode({
            ...data.node,
            has_credential: data.has_credential,
          });
          set({
            nodes: get().nodes.map((n) => (n.id === id ? updated : n)),
          });
          return updated;
        } catch (err) {
          set({ nodesError: err instanceof Error ? err.message : String(err) });
          return null;
        }
      }
      let updated: DaemonNodeEntry | null = null;
      const next = get().nodes.map((n) => {
        if (n.id !== id) return n;
        updated = {
          ...n,
          name: patch.name,
          endpointUrl: patch.endpointUrl,
          token: patch.token !== undefined ? patch.token : n.token,
        };
        return updated;
      });
      saveNodes(next);
      set({ nodes: next });
      return updated;
    },

    removeNode: async (id) => {
      set({ nodesError: null });
      if (get().managedByServer) {
        try {
          const res = await fetch(`/api/client/nodes/${encodeURIComponent(id)}`, {
            method: "DELETE",
            credentials: "same-origin",
            headers: useAuthStore.getState().authHeaders(),
          });
          if (!res.ok && res.status !== 404) {
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            set({ nodesError: data.error ?? `HTTP ${res.status}` });
            return;
          }
        } catch (err) {
          set({ nodesError: err instanceof Error ? err.message : String(err) });
          return;
        }
      }
      get().connections[id]?.client?.close();
      const connections = { ...get().connections };
      delete connections[id];
      const next = get().nodes.filter((n) => n.id !== id);
      if (!get().managedByServer) {
        saveNodes(next);
      }
      const activeNodeId = get().activeNodeId === id ? null : get().activeNodeId;
      set({
        nodes: next,
        connections,
        activeNodeId,
        ...activeSnapshot(connections, activeNodeId),
      });
    },

    setActiveNode: (id) => {
      const connections = get().connections;
      set({
        activeNodeId: id,
        ...activeSnapshot(connections, id),
      });
    },

    connectNode: async (id) => {
      const node = get().nodes.find((n) => n.id === id);
      if (!node) return;
      get().connections[id]?.client?.close();

      // Switch active node while keeping other nodes' connections alive in the pool.
      set({ activeNodeId: id });
      patchConnection(id, { connState: "connecting", connError: null, client: null });

      try {
        const url = buildNodeWsUrl(node);
        const client = new MfpClient({
          url,
          autoReconnect: true,
          initialReconnectDelayMs: 500,
          maxReconnectDelayMs: 15_000,
          onStateChange: (nextState) => {
            patchConnection(id, { connState: mapClientState(nextState) });
          },
          onGapDetected: () => {
            void get().refreshInstances(id);
          },
        });
        await client.connect();

        // Subscribe-Buffer + Snapshot + Cursor: subscribe first, then fetch snapshot.
        client.onEvent((ev: EventNotification) => {
          if (ev.method === "mcsl.event.instance.catalog.changed") {
            const seq = ev.params.sequence;
            const prevSeq = get().connections[id]?.lastCatalogSeq ?? 0;
            if (seq > prevSeq) {
              patchConnection(id, { lastCatalogSeq: seq });
              void get().refreshInstances(id);
            }
          }
        });

        patchConnection(id, { client, connState: "connected", connError: null });
        await client.subscribe("mcsl.event.instance.catalog.changed");
        await get().refreshInstances(id);

        try {
          const discover = await client.request<{ methods?: unknown[] }>("rpc.discover", {});
          patchConnection(id, { discoveredRpcCount: discover.methods?.length ?? 0 });
        } catch {
          // Optional metadata call
        }
      } catch (err) {
        patchConnection(id, {
          client: null,
          connState: "disconnected",
          connError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    disconnectNode: (id) => {
      get().connections[id]?.client?.close();
      patchConnection(id, {
        client: null,
        connState: "disconnected",
        connError: null,
        instances: [],
        lastCatalogSeq: 0,
        discoveredRpcCount: 0,
      });
    },

    disconnect: () => {
      const id = get().activeNodeId;
      if (id) {
        get().disconnectNode(id);
      }
    },

    resetOnLogout: () => {
      for (const conn of Object.values(get().connections)) {
        conn.client?.close();
      }
      const nextNodes = get().managedByServer ? [] : get().nodes;
      set({
        nodes: nextNodes,
        nodesLoaded: false,
        connections: {},
        activeNodeId: null,
        connState: "disconnected",
        connError: null,
        nodesError: null,
        client: null,
        instances: [],
        lastCatalogSeq: 0,
        discoveredRpcCount: 0,
      });
    },

    refreshInstances: async (nodeId) => {
      const targetId = nodeId ?? get().activeNodeId;
      if (!targetId) return;
      const client = get().connections[targetId]?.client;
      if (!client) return;
      const res = await client.request<{ instances: InstanceSummary[] }>(
        "mcsl.instance.catalog.get",
        {},
      );
      patchConnection(targetId, { instances: res.instances ?? [] });
    },

    syncEventsOrSnapshot: async (nodeId) => {
      const targetId = nodeId ?? get().activeNodeId;
      if (!targetId) return;
      const conn = get().connections[targetId];
      if (!conn?.client) return;
      const replay = await conn.client.request<{
        events: EventNotification[];
        gap_detected: boolean;
        latest_sequence: number;
      }>("mcsl.event.replay", {
        event: "mcsl.event.instance.catalog.changed",
        after_sequence: conn.lastCatalogSeq,
      });
      if (replay.gap_detected || replay.events.length > 0) {
        await get().refreshInstances(targetId);
      }
      patchConnection(targetId, { lastCatalogSeq: replay.latest_sequence });
    },
  };
});
