import { Clock, Plus, Trash2 } from "lucide-react";

import type { TranslationKey } from "@mcslteam/mcsl-locales";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  ListBox,
  Select,
} from "@mcslteam/mcsl-ui-kit";

import { useUiStore } from "../../stores/uiStore.ts";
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

const CRON_PRESETS = [
  { cron: "0 3 * * *", zh: "每天 03:00", en: "Daily 03:00" },
  { cron: "0 */6 * * *", zh: "每 6 小时", en: "Every 6h" },
  { cron: "0 * * * *", zh: "每小时", en: "Hourly" },
  { cron: "0 4 * * 1", zh: "每周一 04:00", en: "Weekly Mon" },
] as const;

const ACTION_OPTIONS = [
  { id: "backup", zh: "创建备份", en: "Create Backup" },
  { id: "stop", zh: "停止实例", en: "Stop Instance" },
  { id: "notify", zh: "发送通知", en: "Send Notification" },
] as const;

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
  const isZh = useUiStore((s) => s.locale) === "zh-CN";
  const actionLabel = (id: string) => {
    const found = ACTION_OPTIONS.find((a) => a.id === id);
    return found ? (isZh ? found.zh : found.en) : id;
  };

  return (
    <div className="space-y-4">
      <form onSubmit={onCreate}>
        <Card className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4 md:items-end">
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
              <Select
                fullWidth
                selectedKey={ACTION_OPTIONS.some((a) => a.id === schedAction) ? schedAction : "backup"}
                onSelectionChange={(key) => {
                  if (key) onActionChange(String(key));
                }}
              >
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {ACTION_OPTIONS.map((a) => (
                      <ListBox.Item key={a.id} id={a.id} textValue={isZh ? a.zh : a.en}>
                        {isZh ? a.zh : a.en}
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>
            </div>
            <Button type="submit" variant="primary" size="sm">
              <Plus className="h-3.5 w-3.5" />
              {t("detail.schedules.create")}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[var(--muted)]">
              {isZh ? "常用周期：" : "Presets:"}
            </span>
            {CRON_PRESETS.map((p) => (
              <Button
                key={p.cron}
                type="button"
                size="sm"
                variant={schedCron === p.cron ? "primary" : "ghost"}
                onClick={() => onCronChange(p.cron)}
              >
                {isZh ? p.zh : p.en}
              </Button>
            ))}
          </div>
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
                  <div className="text-xs text-[var(--muted)]">
                    <span className="font-mono">{s.cron}</span> · {actionLabel(s.action)}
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
