export type TabId =
  | "board"
  | "console"
  | "files"
  | "components"
  | "backups"
  | "schedules"
  | "rules"
  | "settings";

export interface BackupRecord {
  id: string;
  instance_id: string;
  label: string;
  size_bytes: number;
  created_at_ms: number;
}

export interface RestorePlan {
  id: string;
  backup_id: string;
  confirm_token: string;
  confirmed: boolean;
  executed: boolean;
}

export interface ScheduleRecord {
  id: string;
  instance_id?: string | null;
  name: string;
  cron: string;
  action: string;
  enabled: boolean;
  last_triggered_at_ms?: number | null;
}
