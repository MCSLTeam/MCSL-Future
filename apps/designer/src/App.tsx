import { useEffect, useState } from "react";
import { Boxes, RotateCcw } from "lucide-react";

import { defaultProject, type DesignerProject } from "./project.ts";
import { ManifestEditor } from "./editors/ManifestEditor.tsx";
import { UiEditor } from "./editors/UiEditor.tsx";
import { ThemeEditor } from "./editors/ThemeEditor.tsx";
import { BuildPanel } from "./editors/BuildPanel.tsx";
import { LoadPanel, buildProjectFromPackage, type LoadedProjectInput } from "./editors/LoadPanel.tsx";
import { DESIGNER_LANG_OPTIONS, setDesignerLang, useLang, useT, type DesignerLang } from "./i18n.ts";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Tab = "manifest" | "ui" | "theme" | "build" | "load";

const TABS: { id: Tab; labelKey: string }[] = [
  { id: "manifest", labelKey: "tab.manifest" },
  { id: "ui", labelKey: "tab.ui" },
  { id: "theme", labelKey: "tab.theme" },
  { id: "build", labelKey: "tab.build" },
  { id: "load", labelKey: "tab.load" },
];

const STORAGE_KEY = "mcsl-plugin-designer.project.v1";

export function App() {
  const [project, setProject] = useState<DesignerProject>(() => loadPersisted());
  const [tab, setTab] = useState<Tab>("manifest");
  const [confirmReset, setConfirmReset] = useState(false);
  const lang = useLang();
  const t = useT();

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
    } catch {
      // storage unavailable (private mode) — fine
    }
  }, [project]);

  function patch(change: Partial<DesignerProject>) {
    setProject((previous) => ({ ...previous, ...change }));
  }

  function loadProject(input: LoadedProjectInput) {
    setProject((previous) => ({
      ...previous,
      packageId: input.packageId || previous.packageId,
      version: input.version || previous.version,
      publisher: input.publisher || previous.publisher,
      displayName: input.displayName || previous.displayName,
      uiAuthoringJson5: input.uiJson ?? previous.uiAuthoringJson5,
      themeJson5: input.themeJson ?? previous.themeJson5,
    }));
    setTab("manifest");
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/20 bg-emerald-500/10 text-emerald-300"><Boxes className="size-4" /></div>
          <div className="min-w-0">
            <h1 className="m-0 truncate text-base font-semibold text-zinc-50">MCSL Plugin Designer</h1>
            <p className="m-0 truncate text-[11px] text-zinc-500">{t("shell.subtitle")} · <code className="text-emerald-300">.mpx</code></p>
          </div>
        </div>
        <div className="designer-header-actions">
          <span className="hidden truncate font-mono text-xs text-zinc-500 lg:inline">{project.packageId}@{project.version}</span>
          <Select value={lang} onValueChange={(value) => setDesignerLang(value as DesignerLang)}>
            <SelectTrigger className="h-8 min-w-32 border-zinc-800 bg-zinc-950/70 text-xs"><SelectValue>{DESIGNER_LANG_OPTIONS.find((option) => option.value === lang)?.label}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {DESIGNER_LANG_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
          {confirmReset ? (
            <div className="flex items-center gap-1.5">
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  setProject(defaultProject());
                  setConfirmReset(false);
                }}
              >
                {t("action.reset")}?
              </Button>
              <Button variant="outline" size="sm" onClick={() => setConfirmReset(false)}>
                ×
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="border-zinc-800 bg-zinc-950/70 text-zinc-200 hover:bg-zinc-900"
              onClick={() => setConfirmReset(true)}
            >
              <RotateCcw data-icon="inline-start" /> {t("action.reset")}
            </Button>
          )}
        </div>
      </header>

      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="designer-tabs">
        <div className="designer-tab-scroll">
          <TabsList variant="line" className="tab-bar">
            {TABS.map((item) => <TabsTrigger key={item.id} value={item.id} className="tab">{t(item.labelKey)}</TabsTrigger>)}
          </TabsList>
        </div>
        <main className="app-main designer-page-enter">
          <TabsContent value="manifest"><ManifestEditor project={project} onChange={patch} /></TabsContent>
          <TabsContent value="ui"><UiEditor project={project} onChange={patch} /></TabsContent>
          <TabsContent value="theme"><ThemeEditor project={project} onChange={patch} /></TabsContent>
          <TabsContent value="build"><BuildPanel project={project} onChange={patch} /></TabsContent>
          <TabsContent value="load"><LoadPanel onLoadProject={loadProject} /></TabsContent>
        </main>
      </Tabs>
    </div>
  );
}

function loadPersisted(): DesignerProject {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultProject();
    const parsed = JSON.parse(raw) as DesignerProject;
    return { ...defaultProject(), ...parsed };
  } catch {
    return defaultProject();
  }
}

export { buildProjectFromPackage };
