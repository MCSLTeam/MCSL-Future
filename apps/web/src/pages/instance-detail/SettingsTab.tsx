import { Suspense, lazy, useEffect, useState } from "react";
import { Save } from "lucide-react";

import type { TranslationKey } from "@mcslteam/mcsl-locales";
import { Button, Card, Input, Label } from "@mcslteam/mcsl-ui-kit";

import { useUiStore } from "../../stores/uiStore.ts";
import type { InstanceSettingsMeta } from "../../utils/instanceStart.ts";

const CodeEditor = lazy(() => import("../../components/CodeEditor.tsx"));

interface SettingsTabProps {
  t: (key: TranslationKey) => string;
  meta: InstanceSettingsMeta;
  rawJson: string;
  savedNotice: string | null;
  onSaveMeta: (next: InstanceSettingsMeta) => void;
  onSaveRawJson: (raw: string) => void;
}

/**
 * User-friendly WPF `InstanceSettingsPage.xaml` equivalent.
 * Puts executable/core/JVM/directory fields in a clean form and tucks raw JSON under `<details>`.
 */
export function SettingsTab({
  t,
  meta,
  rawJson,
  savedNotice,
  onSaveMeta,
  onSaveRawJson,
}: SettingsTabProps) {
  const isZh = useUiStore((s) => s.locale) === "zh-CN";
  const [program, setProgram] = useState(meta.program ?? "");
  const [corePath, setCorePath] = useState(meta.core_path ?? "");
  const [mcVersion, setMcVersion] = useState(meta.mc_version ?? "");
  const [loaderVersion, setLoaderVersion] = useState(meta.loader_version ?? "");
  const [jvmArgs, setJvmArgs] = useState(meta.jvm_args ?? "");
  const [cwd, setCwd] = useState(meta.cwd ?? "");
  const [runCommand, setRunCommand] = useState(meta.run_command ?? "");
  const [advancedJson, setAdvancedJson] = useState(rawJson);

  useEffect(() => {
    setProgram(meta.program ?? "");
    setCorePath(meta.core_path ?? "");
    setMcVersion(meta.mc_version ?? "");
    setLoaderVersion(meta.loader_version ?? "");
    setJvmArgs(meta.jvm_args ?? "");
    setCwd(meta.cwd ?? "");
    setRunCommand(meta.run_command ?? "");
  }, [meta]);

  useEffect(() => {
    setAdvancedJson(rawJson);
  }, [rawJson]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onSaveMeta({
      ...meta,
      program: program.trim() || null,
      core_path: corePath.trim() || null,
      mc_version: mcVersion.trim() || null,
      loader_version: loaderVersion.trim() || null,
      jvm_args: jvmArgs.trim() || null,
      cwd: cwd.trim() || null,
      run_command: runCommand.trim() || null,
    });
  }

  return (
    <div className="space-y-4">
      <form onSubmit={handleSubmit}>
        <Card className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "启动程序 / Java 路径" : "Executable / Java Path"}
              </Label>
              <Input
                value={program}
                onChange={(e) => setProgram(e.target.value)}
                placeholder="/opt/jdk-17/bin/java"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "核心 / Jar 文件" : "Core / Jar Path"}
              </Label>
              <Input
                value={corePath}
                onChange={(e) => setCorePath(e.target.value)}
                placeholder="fabric-server.jar"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "游戏版本" : "Minecraft Version"}
              </Label>
              <Input
                value={mcVersion}
                onChange={(e) => setMcVersion(e.target.value)}
                placeholder="1.18.2"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "加载器版本（可选）" : "Loader Version (optional)"}
              </Label>
              <Input
                value={loaderVersion}
                onChange={(e) => setLoaderVersion(e.target.value)}
                placeholder="0.20.1"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-medium">
              {isZh ? "JVM 启动参数" : "JVM Arguments"}
            </Label>
            <Input
              value={jvmArgs}
              onChange={(e) => setJvmArgs(e.target.value)}
              placeholder="-Xms1024M -Xmx2048M"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-medium">
              {isZh ? "工作目录" : "Working Directory"}
            </Label>
            <Input
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
              placeholder="/path/to/instance"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-medium">
              {isZh ? "自定义运行参数（非 JVM 实例）" : "Custom Run Command (non-JVM)"}
            </Label>
            <Input
              value={runCommand}
              onChange={(e) => setRunCommand(e.target.value)}
              placeholder=""
            />
          </div>

          <div className="flex items-center gap-3 pt-1">
            <Button type="submit" variant="primary" size="sm">
              <Save className="h-3.5 w-3.5" />
              {t("action.save")}
            </Button>
            {savedNotice && <span className="text-xs text-[var(--brand-text)]">{savedNotice}</span>}
          </div>
        </Card>
      </form>

      {/* Advanced raw JSON tucked away cleanly */}
      <details className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <summary className="cursor-pointer text-xs font-medium text-[var(--muted)]">
          {isZh ? "高级：查看或编辑原始配置 JSON" : "Advanced: Raw Configuration JSON"}
        </summary>
        <div className="mt-3 space-y-3">
          <Suspense
            fallback={
              <div className="p-6 text-center text-xs text-[var(--muted)]">
                {t("detail.files.editor_loading")}
              </div>
            }
          >
            <CodeEditor
              language="json"
              value={advancedJson}
              onChange={setAdvancedJson}
              height="240px"
              onSave={() => onSaveRawJson(advancedJson)}
            />
          </Suspense>
          <Button size="sm" variant="secondary" onClick={() => onSaveRawJson(advancedJson)}>
            <Save className="h-3.5 w-3.5" />
            {isZh ? "保存原始 JSON" : "Save Raw JSON"}
          </Button>
        </div>
      </details>
    </div>
  );
}
