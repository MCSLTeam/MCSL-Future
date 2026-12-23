import { Suspense, lazy } from "react";
import { Save } from "lucide-react";

import type { TranslationKey } from "@mcslteam/mcsl-locales";
import { Button, Card, Label } from "@mcslteam/mcsl-ui-kit";

const CodeEditor = lazy(() => import("../../components/CodeEditor.tsx"));

interface JsonEditorTabProps {
  t: (key: TranslationKey) => string;
  labelKey: TranslationKey;
  value: string;
  savedNotice: string | null;
  onChange: (val: string) => void;
  onSave: () => void;
}

export function JsonEditorTab({
  t,
  labelKey,
  value,
  savedNotice,
  onChange,
  onSave,
}: JsonEditorTabProps) {
  return (
    <Card className="space-y-3 p-5">
      <Label className="text-sm font-semibold">{t(labelKey)}</Label>
      <Suspense
        fallback={
          <div className="p-8 text-center text-xs text-[var(--muted)]">
            {t("detail.files.editor_loading")}
          </div>
        }
      >
        <CodeEditor language="json" value={value} onChange={onChange} height="320px" onSave={onSave} />
      </Suspense>
      <div className="flex items-center gap-3">
        <Button variant="primary" size="sm" onClick={onSave}>
          <Save className="h-3.5 w-3.5" />
          {t("action.save")}
        </Button>
        {savedNotice && <span className="text-xs text-[var(--brand-text)]">{savedNotice}</span>}
      </div>
    </Card>
  );
}

interface ReportTabProps {
  t: (key: TranslationKey) => string;
  consoleAttachable: boolean;
  isLogOnly: boolean;
  version: number | string;
}

export function ReportTab({ t, consoleAttachable, isLogOnly, version }: ReportTabProps) {
  return (
    <Card className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-3">
      <div>
        <div className="text-xs text-[var(--muted)]">{t("detail.report.attachable")}</div>
        <div className="mt-1 font-semibold">
          {consoleAttachable ? t("common.enabled") : t("common.disabled")}
        </div>
      </div>
      <div>
        <div className="text-xs text-[var(--muted)]">{t("detail.report.log_only")}</div>
        <div className="mt-1 font-semibold">
          {isLogOnly ? t("common.enabled") : t("common.disabled")}
        </div>
      </div>
      <div>
        <div className="text-xs text-[var(--muted)]">{t("detail.report.version")}</div>
        <div className="mt-1 font-mono font-semibold">{version}</div>
      </div>
    </Card>
  );
}
