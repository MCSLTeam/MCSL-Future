import { Archive, RotateCcw, Trash2 } from "lucide-react";

import type { TranslationKey } from "@mcslteam/mcsl-locales";
import { Button, Card, EmptyState, Input, Label } from "@mcslteam/mcsl-ui-kit";

import type { BackupRecord } from "./types.ts";

interface BackupsTabProps {
  t: (key: TranslationKey) => string;
  backups: BackupRecord[];
  backupLabel: string;
  backupError: string | null;
  savedNotice: string | null;
  onBackupLabelChange: (val: string) => void;
  onCreateBackup: (e: React.FormEvent) => void;
  onPruneBackups: () => void;
  onPlanRestore: (backupId: string) => void;
  onDeleteBackup: (backupId: string) => void;
}

export function BackupsTab({
  t,
  backups,
  backupLabel,
  backupError,
  savedNotice,
  onBackupLabelChange,
  onCreateBackup,
  onPruneBackups,
  onPlanRestore,
  onDeleteBackup,
}: BackupsTabProps) {
  return (
    <div className="space-y-4">
      <form onSubmit={onCreateBackup}>
        <Card className="flex flex-wrap items-end gap-3 p-4">
          <div className="min-w-48 flex-1 space-y-1">
            <Label className="text-xs font-medium">{t("detail.backups.label")}</Label>
            <Input
              value={backupLabel}
              onChange={(e) => onBackupLabelChange(e.target.value)}
              placeholder={t("detail.backups.label_placeholder")}
            />
          </div>
          <Button type="submit" variant="primary" size="sm">
            <Archive className="h-3.5 w-3.5" />
            {t("detail.backups.create")}
          </Button>
          <Button type="button" size="sm" onClick={onPruneBackups}>
            {t("detail.backups.prune")}
          </Button>
        </Card>
      </form>

      {backupError && <p className="text-xs text-rose-500">{backupError}</p>}
      {savedNotice && <p className="text-xs text-[var(--brand-text)]">{savedNotice}</p>}

      <Card className="p-0">
        {backups.length === 0 ? (
          <EmptyState message={t("detail.backups.empty")} />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {backups.map((b) => (
              <li
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="space-y-0.5">
                  <div className="font-medium">{b.label}</div>
                  <div className="font-mono text-xs text-[var(--muted)]">
                    {b.size_bytes} B · {new Date(b.created_at_ms).toLocaleString()}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button size="sm" onClick={() => onPlanRestore(b.id)}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    {t("detail.backups.restore")}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    isIconOnly
                    title={t("action.delete")}
                    onClick={() => onDeleteBackup(b.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
