import { create } from "zustand";
import {
  detectBrowserLocale,
  translate,
  type Locale,
  type TranslationKey,
} from "@mcslteam/mcsl-locales";

export type ThemeMode = "light" | "dark" | "system";
export type InstanceOpenAction = "board" | "console";
export type DownloadErrorAction = "retry" | "stop";

interface UiState {
  locale: Locale;
  themeMode: ThemeMode;
  dark: boolean;
  defaultDownloadProvider: string;
  defaultAutoEula: boolean;
  defaultOfflineMode: boolean;
  useLoaderMirrors: boolean;
  instanceDoubleClickAction: InstanceOpenAction;
  downloadThreads: number;
  downloadErrorAction: DownloadErrorAction;
  sidebarCollapsed: boolean;
  setupDone: boolean;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  setDark: (dark: boolean) => void;
  toggleDark: () => void;
  setDefaultDownloadProvider: (providerId: string) => void;
  setPref: <K extends "defaultAutoEula" | "defaultOfflineMode" | "useLoaderMirrors" | "instanceDoubleClickAction" | "downloadThreads" | "downloadErrorAction">(
    key: K,
    value: UiState[K],
  ) => void;
  toggleSidebar: () => void;
  setSetupDone: (done: boolean) => void;
  t: (key: TranslationKey) => string;
}

function readBool(key: string, fallback: boolean): boolean {
  const v = localStorage.getItem(key);
  if (v === "true") return true;
  if (v === "false") return false;
  return fallback;
}

function initialLocale(): Locale {
  const saved = localStorage.getItem("mcsl.locale");
  if (saved === "zh-CN" || saved === "en-US") return saved;
  return detectBrowserLocale();
}

function initialThemeMode(): ThemeMode {
  const saved = localStorage.getItem("mcsl.theme");
  if (saved === "light" || saved === "dark" || saved === "system") return saved;
  return "system";
}

function resolveDark(mode: ThemeMode): boolean {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

function applyDark(dark: boolean): void {
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
}

const initMode = initialThemeMode();

export const useUiStore = create<UiState>((set, get) => ({
  locale: initialLocale(),
  themeMode: initMode,
  dark: resolveDark(initMode),
  defaultDownloadProvider: localStorage.getItem("mcsl.download_provider") || "fastmirror",
  defaultAutoEula: readBool("mcsl.pref.auto_eula", true),
  defaultOfflineMode: readBool("mcsl.pref.offline_mode", false),
  useLoaderMirrors: readBool("mcsl.pref.loader_mirrors", true),
  instanceDoubleClickAction:
    localStorage.getItem("mcsl.pref.instance_dblclick") === "console" ? "console" : "board",
  downloadThreads: Math.max(1, Math.min(16, Number(localStorage.getItem("mcsl.pref.dl_threads")) || 4)),
  downloadErrorAction:
    localStorage.getItem("mcsl.pref.dl_error_action") === "stop" ? "stop" : "retry",
  sidebarCollapsed: false,
  setupDone: localStorage.getItem("mcsl.setup_done") === "true",

  setLocale: (locale) => {
    localStorage.setItem("mcsl.locale", locale);
    document.documentElement.lang = locale;
    set({ locale });
  },
  toggleLocale: () => {
    const next = get().locale === "zh-CN" ? "en-US" : "zh-CN";
    get().setLocale(next);
  },
  setThemeMode: (mode) => {
    localStorage.setItem("mcsl.theme", mode);
    const dark = resolveDark(mode);
    applyDark(dark);
    set({ themeMode: mode, dark });
  },
  setDark: (dark) => {
    get().setThemeMode(dark ? "dark" : "light");
  },
  toggleDark: () => get().setThemeMode(get().dark ? "light" : "dark"),
  setDefaultDownloadProvider: (providerId) => {
    localStorage.setItem("mcsl.download_provider", providerId);
    set({ defaultDownloadProvider: providerId });
  },
  setPref: (key, value) => {
    const storageKeys: Record<string, string> = {
      defaultAutoEula: "mcsl.pref.auto_eula",
      defaultOfflineMode: "mcsl.pref.offline_mode",
      useLoaderMirrors: "mcsl.pref.loader_mirrors",
      instanceDoubleClickAction: "mcsl.pref.instance_dblclick",
      downloadThreads: "mcsl.pref.dl_threads",
      downloadErrorAction: "mcsl.pref.dl_error_action",
    };
    localStorage.setItem(storageKeys[key], String(value));
    set({ [key]: value } as Partial<UiState>);
  },
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setSetupDone: (done) => {
    localStorage.setItem("mcsl.setup_done", done ? "true" : "false");
    set({ setupDone: done });
  },
  t: (key) => translate(get().locale, key),
}));
