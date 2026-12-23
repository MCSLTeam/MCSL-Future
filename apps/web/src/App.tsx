import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { AppShell } from "./layout/AppShell.tsx";
import { AuthGate } from "./pages/AuthGate.tsx";
import { CreateInstancePage } from "./pages/CreateInstancePage.tsx";
import { DaemonsPage } from "./pages/DaemonsPage.tsx";
import { DownloadsPage } from "./pages/DownloadsPage.tsx";
import { ExtensionsPage } from "./pages/EcosystemPages.tsx";
import { FirstSetupPage } from "./pages/FirstSetupPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { InstanceDetailPage } from "./pages/InstanceDetailPage.tsx";
import { InstancesPage } from "./pages/InstancesPage.tsx";
import { HelpPage, SettingsPage } from "./pages/MetaPages.tsx";
import { useAuthStore } from "./stores/authStore.ts";
import { useMfpStore } from "./stores/mfpStore.ts";
import { useUiStore } from "./stores/uiStore.ts";

const queryClient = new QueryClient();

export function App() {
  const setupDone = useUiStore((s) => s.setupDone);
  const dark = useUiStore((s) => s.dark);
  const themeMode = useUiStore((s) => s.themeMode);
  const setThemeMode = useUiStore((s) => s.setThemeMode);
  const locale = useUiStore((s) => s.locale);
  const { checked, requireAuth, user, checkStatus } = useAuthStore();
  const loadServerNodes = useMfpStore((s) => s.loadServerNodes);
  const managedByServer = useMfpStore((s) => s.managedByServer);
  const nodesLoaded = useMfpStore((s) => s.nodesLoaded);
  const nodeCount = useMfpStore((s) => s.nodes.length);

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  useEffect(() => {
    if (checked && (!requireAuth || user)) {
      void loadServerNodes();
    }
  }, [checked, requireAuth, user, loadServerNodes]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", dark);
    root.setAttribute("data-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    if (themeMode !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setThemeMode("system");
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, [themeMode, setThemeMode]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  if (!checked) {
    return <div className="min-h-screen bg-[var(--background)]" />;
  }

  if (requireAuth && !user) {
    return (
      <MotionConfig reducedMotion="user">
        <QueryClientProvider client={queryClient}>
          <AuthGate />
        </QueryClientProvider>
      </MotionConfig>
    );
  }

  // Skip blocking first-setup wizard when running unified mode with an auto-registered daemon,
  // unless the user explicitly clicked "Re-run First Setup Wizard" in Settings.
  const explicitlyReopenedWizard = localStorage.getItem("mcsl.setup_done") === "false";
  if (!setupDone && !explicitlyReopenedWizard && !nodesLoaded) {
    return <div className="min-h-screen bg-[var(--background)]" />;
  }
  const autoReady = managedByServer && nodeCount > 0 && !explicitlyReopenedWizard;

  if (!setupDone && !autoReady) {
    return (
      <MotionConfig reducedMotion="user">
        <QueryClientProvider client={queryClient}>
          <FirstSetupPage />
        </QueryClientProvider>
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={<HomePage />} />
              <Route path="/instances" element={<InstancesPage />} />
              <Route path="/instances/new" element={<CreateInstancePage />} />
              <Route path="/instances/:id" element={<InstanceDetailPage />} />
              <Route path="/create" element={<Navigate to="/instances/new" replace />} />
              <Route path="/daemons" element={<DaemonsPage />} />
              <Route path="/downloads" element={<DownloadsPage />} />
              <Route path="/extensions" element={<ExtensionsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/help" element={<HelpPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    </MotionConfig>
  );
}
