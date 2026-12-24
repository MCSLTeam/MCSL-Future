import { useState } from "react";
import { Plus, Save, Trash2, Zap } from "lucide-react";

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

export interface RuleTrigger {
  type: string;
  keyword?: string;
}

export interface RuleAction {
  type: string;
  payload?: string;
}

export interface EventRuleItem {
  id: string;
  name: string;
  enabled: boolean;
  trigger: string;
  keyword?: string;
  action: string;
  payload?: string;
  triggers?: RuleTrigger[];
  actions?: RuleAction[];
}

const TRIGGERS = [
  { id: "console_output", zh: "控制台输出包含关键词", en: "Console Output Matches" },
  { id: "instance_started", zh: "实例启动时", en: "When Instance Starts" },
  { id: "instance_stopped", zh: "实例停止时", en: "When Instance Stops" },
  { id: "instance_crashed", zh: "实例崩溃时", en: "When Instance Crashes" },
] as const;

const ACTIONS = [
  { id: "send_command", zh: "发送控制台指令", en: "Send Console Command" },
  { id: "notify", zh: "发送消息通知", en: "Send Notification" },
  { id: "backup", zh: "创建备份", en: "Create Backup" },
  { id: "restart", zh: "重启实例", en: "Restart Instance" },
  { id: "stop", zh: "停止实例", en: "Stop Instance" },
] as const;

interface EventRulesTabProps {
  t: (key: TranslationKey) => string;
  rules: EventRuleItem[];
  savedNotice: string | null;
  onChange: (rules: EventRuleItem[]) => void;
  onSave: (rules: EventRuleItem[]) => void;
}

/**
 * User-friendly visual event trigger editor inspired by WPF `EventTriggerPage.xaml`.
 * Replaces the raw JSON rules editor with clear dropdowns and toggleable rule cards.
 */
export function EventRulesTab({
  t,
  rules,
  savedNotice,
  onChange,
  onSave,
}: EventRulesTabProps) {
  const isZh = useUiStore((s) => s.locale) === "zh-CN";
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState("console_output");
  const [keyword, setKeyword] = useState("");
  const [extraTriggers, setExtraTriggers] = useState<RuleTrigger[]>([]);
  const [action, setAction] = useState("notify");
  const [payload, setPayload] = useState("");
  const [extraActions, setExtraActions] = useState<RuleAction[]>([]);

  function addCurrentTrigger() {
    setExtraTriggers((prev) => [
      ...prev,
      { type: trigger, keyword: trigger === "console_output" ? keyword.trim() || undefined : undefined },
    ]);
    setKeyword("");
  }

  function addCurrentAction() {
    setExtraActions((prev) => [
      ...prev,
      { type: action, payload: action === "send_command" ? payload.trim() || undefined : undefined },
    ]);
    setPayload("");
  }

  function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const triggers: RuleTrigger[] =
      extraTriggers.length > 0
        ? extraTriggers
        : [{ type: trigger, keyword: trigger === "console_output" ? keyword.trim() || undefined : undefined }];
    const actions: RuleAction[] =
      extraActions.length > 0
        ? extraActions
        : [{ type: action, payload: action === "send_command" ? payload.trim() || undefined : undefined }];
    const firstT = triggers[0];
    const firstA = actions[0];
    const next: EventRuleItem[] = [
      ...rules,
      {
        id: crypto.randomUUID(),
        name: name.trim() || (isZh ? "新建规则" : "New Rule"),
        enabled: true,
        trigger: firstT.type,
        keyword: firstT.keyword,
        action: firstA.type,
        payload: firstA.payload,
        triggers,
        actions,
      },
    ];
    onChange(next);
    setName("");
    setKeyword("");
    setPayload("");
    setExtraTriggers([]);
    setExtraActions([]);
  }

  function toggleRule(id: string) {
    onChange(rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)));
  }

  function deleteRule(id: string) {
    onChange(rules.filter((r) => r.id !== id));
  }

  const triggerLabel = (id: string) => {
    const f = TRIGGERS.find((x) => x.id === id);
    return f ? (isZh ? f.zh : f.en) : id;
  };
  const actionLabel = (id: string) => {
    const f = ACTIONS.find((x) => x.id === id);
    return f ? (isZh ? f.zh : f.en) : id;
  };

  return (
    <div className="space-y-4">
      <form onSubmit={handleAdd}>
        <Card className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "规则名称" : "Rule Name"}
              </Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isZh ? "例如：崩溃自动通知" : "e.g. Notify on crash"}
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "触发条件" : "When"}
              </Label>
              <Select
                fullWidth
                selectedKey={trigger}
                onSelectionChange={(k) => {
                  if (k) setTrigger(String(k));
                }}
              >
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {TRIGGERS.map((tr) => (
                      <ListBox.Item key={tr.id} id={tr.id} textValue={isZh ? tr.zh : tr.en}>
                        {isZh ? tr.zh : tr.en}
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-medium">
                {isZh ? "执行动作" : "Then"}
              </Label>
              <Select
                fullWidth
                selectedKey={action}
                onSelectionChange={(k) => {
                  if (k) setAction(String(k));
                }}
              >
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {ACTIONS.map((ac) => (
                      <ListBox.Item key={ac.id} id={ac.id} textValue={isZh ? ac.zh : ac.en}>
                        {isZh ? ac.zh : ac.en}
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>
            </div>
          </div>

          {(trigger === "console_output" || action === "send_command") && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {trigger === "console_output" && (
                <div className="space-y-1">
                  <Label className="text-xs font-medium">
                    {isZh ? "匹配关键词" : "Keyword"}
                  </Label>
                  <Input
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder={isZh ? "例如：Done (" : "e.g. Done ("}
                  />
                </div>
              )}
              {action === "send_command" && (
                <div className="space-y-1">
                  <Label className="text-xs font-medium">
                    {isZh ? "控制台指令" : "Command"}
                  </Label>
                  <Input
                    value={payload}
                    onChange={(e) => setPayload(e.target.value)}
                    placeholder="say Server ready!"
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={addCurrentTrigger}>
              <Plus className="h-3 w-3" />
              {isZh ? "追加触发器" : "Add Trigger"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={addCurrentAction}>
              <Plus className="h-3 w-3" />
              {isZh ? "追加动作" : "Add Action"}
            </Button>
            {extraTriggers.map((tr, i) => (
              <Badge key={`tr-${i}`} tone="neutral">
                {triggerLabel(tr.type)}
                {tr.keyword ? `: ${tr.keyword}` : ""}
              </Badge>
            ))}
            {extraActions.map((ac, i) => (
              <Badge key={`ac-${i}`} tone="primary">
                {actionLabel(ac.type)}
                {ac.payload ? `: ${ac.payload}` : ""}
              </Badge>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="submit" size="sm" variant="secondary">
              <Plus className="h-3.5 w-3.5" />
              {isZh ? "添加规则" : "Add Rule"}
            </Button>
            <div className="flex items-center gap-3">
              {savedNotice && <span className="text-xs text-[var(--brand-text)]">{savedNotice}</span>}
              <Button type="button" size="sm" variant="primary" onClick={() => onSave(rules)}>
                <Save className="h-3.5 w-3.5" />
                {t("action.save")}
              </Button>
            </div>
          </div>
        </Card>
      </form>

      <Card className="p-0">
        {rules.length === 0 ? (
          <EmptyState
            message={
              isZh
                ? "暂未设置事件触发规则，在上方添加后点击保存即可生效。"
                : "No event trigger rules yet. Add one above and save to apply."
            }
          />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {rules.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 font-medium">
                    <Zap className="h-3.5 w-3.5 text-[var(--brand-text)]" />
                    <span className="truncate">{r.name}</span>
                    <Badge tone={r.enabled ? "success" : "neutral"}>
                      {r.enabled ? t("common.enabled") : t("common.disabled")}
                    </Badge>
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    {(r.triggers?.length ? r.triggers : [{ type: r.trigger, keyword: r.keyword }])
                      .map((tr) => `${triggerLabel(tr.type)}${tr.keyword ? ` "${tr.keyword}"` : ""}`)
                      .join(" / ")}{" "}
                    →{" "}
                    {(r.actions?.length ? r.actions : [{ type: r.action, payload: r.payload }])
                      .map((ac) => `${actionLabel(ac.type)}${ac.payload ? ` (${ac.payload})` : ""}`)
                      .join(" + ")}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button size="sm" onClick={() => toggleRule(r.id)}>
                    {r.enabled ? t("common.disabled") : t("common.enabled")}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    isIconOnly
                    title={t("action.delete")}
                    onClick={() => deleteRule(r.id)}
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
