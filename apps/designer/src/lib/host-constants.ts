/** Host capability + event constants (extracted from the Web host-api). */

export const PLUGIN_HOST_CAPABILITIES = [
  "ui.state",
  "ui.notification",
  "daemon.system.query",
  "daemon.instance.query",
  "daemon.event.subscribe",
  "storage.private",
] as const;

export const PLUGIN_HOST_EVENTS = [
  "daemon.instance.catalog.changed",
  "daemon.instance.log",
  "daemon.report",
  "daemon.notification",
] as const;
