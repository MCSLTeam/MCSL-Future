import { create } from "zustand";
import {
  detectBrowserLocale,
  translate,
  type Locale,
  type TranslationKey,
} from "@mcslteam/mcsl-locales";

export type ThemeMode = "light" | "dark" | "system";

interface UiState {
  locale: Locale;
  themeMode: ThemeMode;
  dark: boolean;
  defaultDownloadProvider: string;
  sidebarCollapsed: boolean;
  setupDone: boolean;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  setDark: (dark: boolean) => void;
  toggleDark: () => void;
  setDefaultDownloadProvider: (providerId: string) => void;
  toggleSidebar: () => void;
  setSetupDone: (done: boolean) => void;
  t: (key: TranslationKey) => string;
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
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setSetupDone: (done) => {
    localStorage.setItem("mcsl.setup_done", done ? "true" : "false");
    set({ setupDone: done });
  },
  t: (key) => translate(get().locale, key),
}));
