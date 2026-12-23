import { create } from "zustand";

export type UserRole = "admin" | "operator" | "viewer";

export interface AuthUser {
  id: string;
  username: string;
  role: UserRole;
  created_at_secs?: number;
}

const TOKEN_STORAGE_KEY = "mcsl.client_jwt";

interface AuthState {
  checked: boolean;
  requireAuth: boolean;
  initialized: boolean;
  user: AuthUser | null;
  token: string | null;
  error: string | null;
  checkStatus: () => Promise<void>;
  setupAdmin: (username: string, password: string) => Promise<boolean>;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  authHeaders: () => Record<string, string>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  checked: false,
  requireAuth: false,
  initialized: true,
  user: null,
  token: localStorage.getItem(TOKEN_STORAGE_KEY),
  error: null,

  authHeaders: () => {
    const tok = get().token;
    const headers: Record<string, string> = {};
    if (tok) headers.Authorization = `Bearer ${tok}`;
    return headers;
  },

  checkStatus: async () => {
    try {
      const res = await fetch("/api/client/auth/status", { credentials: "same-origin" });
      if (!res.ok) {
        // Running standalone Vite dev server without mcsl-client backend.
        set({ checked: true, requireAuth: false, initialized: true });
        return;
      }
      const data = (await res.json()) as { initialized: boolean; require_auth: boolean };
      if (!data.require_auth) {
        set({ checked: true, requireAuth: false, initialized: data.initialized, error: null });
        return;
      }
      const meRes = await fetch("/api/client/auth/me", {
        credentials: "same-origin",
        headers: get().authHeaders(),
      });
      if (meRes.ok) {
        const meData = (await meRes.json()) as { user: AuthUser };
        set({
          checked: true,
          requireAuth: true,
          initialized: data.initialized,
          user: meData.user,
          error: null,
        });
      } else {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        set({
          checked: true,
          requireAuth: true,
          initialized: data.initialized,
          user: null,
          token: null,
          error: null,
        });
      }
    } catch {
      set({ checked: true, requireAuth: false, initialized: true });
    }
  },

  setupAdmin: async (username, password) => {
    set({ error: null });
    try {
      const res = await fetch("/api/client/auth/setup", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json()) as { user?: AuthUser; token?: string; error?: string };
      if (!res.ok || !data.user || !data.token) {
        set({ error: data.error ?? `HTTP ${res.status}` });
        return false;
      }
      localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
      set({ initialized: true, user: data.user, token: data.token, error: null });
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  login: async (username, password) => {
    set({ error: null });
    try {
      const res = await fetch("/api/client/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json()) as { user?: AuthUser; token?: string; error?: string };
      if (!res.ok || !data.user || !data.token) {
        set({ error: data.error ?? `HTTP ${res.status}` });
        return false;
      }
      localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
      set({ user: data.user, token: data.token, error: null });
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  logout: async () => {
    await fetch("/api/client/auth/logout", {
      method: "POST",
      credentials: "same-origin",
    }).catch(() => {});
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    const { useMfpStore } = await import("./mfpStore.ts");
    useMfpStore.getState().resetOnLogout();
    set({ user: null, token: null });
  },
}));
