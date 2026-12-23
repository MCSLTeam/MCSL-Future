import { Clock, Plus, Trash2 } from "lucide-react";

import type { TranslationKey } from "@mcslteam/mcsl-locales";
import { Badge, Button, Card, EmptyState, Input, Label } from "@mcslteam/mcsl-ui-kit";

import type { ScheduleRecord } from "./types.ts";

interface SchedulesTabProps {
  t: (key: TranslationKey) => string;
  schedules: ScheduleRecord[];
  schedName: string;
  schedCron: string;
  schedAction: string;
  schedError: string | null;
  onNameChange: (val: string) => void;
  onCronChange: (val: string) => void;
  onActionChange: (val: string) => void;
  onCreate: (e: React.FormEvent) => void;
  onToggle: (s: ScheduleRecord) => void;
  onTrigger: (schedId: string) => void;
  onDelete: (schedId: string) => void;
}

export function SchedulesTab({
  t,
  schedules,
  schedName,
  schedCron,
  schedAction,
  schedError,
  onNameChange,
  onCronChange,
  onActionChange,
  onCreate,
  onToggle,
  onTrigger,
  onDelete,
}: SchedulesTabProps) {
  return (
    <div className="space-y-4">
      <form onSubmit={onCreate}>
        <Card className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4 md:items-end">
          <div className="space-y-1">
            <Label className="text-xs font-medium">{t("detail.schedules.name")}</Label>
            <Input value={schedName} onChange={(e) => onNameChange(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium">{t("detail.schedules.cron")}</Label>
            <Input value={schedCron} onChange={(e) => onCronChange(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium">{t("detail.schedules.action")}</Label>
            <Input value={schedAction} onChange={(e) => onActionChange(e.target.value)} />
          </div>
          <Button type="submit" variant="primary" size="sm">
            <Plus className="h-3.5 w-3.5" />
            {t("detail.schedules.create")}
          </Button>
        </Card>
      </form>

      {schedError && <p className="text-xs text-rose-500">{schedError}</p>}

      <Card className="p-0">
        {schedules.length === 0 ? (
          <EmptyState message={t("detail.schedules.empty")} />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {schedules.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 font-medium">
                    <Clock className="h-3.5 w-3.5 text-[var(--brand-text)]" />
                    <span>{s.name}</span>
                    <Badge tone={s.enabled ? "success" : "neutral"}>
                      {s.enabled ? t("common.enabled") : t("common.disabled")}
                    </Badge>
                  </div>
                  <div className="font-mono text-xs text-[var(--muted)]">
                    {s.cron} → {s.action}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button size="sm" onClick={() => onToggle(s)}>
                    {s.enabled ? t("common.disabled") : t("common.enabled")}
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => onTrigger(s.id)}>
                    {t("detail.schedules.trigger")}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    isIconOnly
                    title={t("action.delete")}
                    onClick={() => onDelete(s.id)}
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
