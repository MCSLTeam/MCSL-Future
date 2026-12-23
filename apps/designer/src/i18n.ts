/**
 * Lightweight i18n for the designer (en + zh-CN).
 *
 * Covers the shell chrome and primary actions; JSON5/schema identifiers stay
 * as-is. Language is persisted in localStorage; `useLang()` re-renders on
 * switch.
 */

import { useCallback, useEffect, useState } from "react";

export type DesignerLang = "en" | "zh-CN" | "ja" | "ru" | "zh-HK" | "zh-TW";

const STORAGE_KEY = "mcsl.designer.lang";
const DESIGNER_LANG_VALUES: readonly DesignerLang[] = ["en", "zh-CN", "ja", "ru", "zh-HK", "zh-TW"];

export const DESIGNER_LANG_OPTIONS: { value: DesignerLang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "zh-CN", label: "简体中文" },
  { value: "ja", label: "日本語" },
  { value: "ru", label: "Русский" },
  { value: "zh-HK", label: "繁體中文 (香港)" },
  { value: "zh-TW", label: "正體中文 (台灣)" },
];

const DICTIONARIES: Record<DesignerLang, Record<string, string>> = {
  en: {
    "shell.subtitle": "author · preview · build",
    "tab.manifest": "Manifest",
    "tab.ui": "UI Schema",
    "tab.theme": "Theme",
    "tab.build": "Build",
    "tab.load": "Load .mpx",
    "action.reset": "Reset",
    "action.resetConfirm": "Reset the project to the default sample?",
    "action.download": "Download",
    "action.build": "Build .mpx package",
    "action.building": "Building…",
    "action.load": "Load .mpx package",
    "action.validate": "Validate",
    "action.addResource": "+ Add resource (png/jpeg/webp)",
    "action.addBundle": "+ Add daemon bundle zip",
    "action.buildFolder": "+ Build bundle from folder (C# build output)",
    "action.removeBundle": "Remove daemon bundle",
    "action.addCommand": "+ Add command",
    "action.saveState": "Save state to project",
    "action.apply": "Apply",

    "editor.header.valid": "valid",
    "editor.header.issues": "{0} issue(s)",

    "manifest.valid": "Manifest fields are valid.",
    "manifest.package": "Package",
    "manifest.packageId": "Package id",
    "manifest.version": "Version",
    "manifest.publisher": "Publisher",
    "manifest.displayName": "Display name",
    "manifest.runtime": "Runtime compatibility",
    "manifest.uiRuntime": "UI runtime",
    "manifest.daemonApi": "Daemon API",
    "manifest.javascript": "JavaScript",
    "manifest.permissions": "Permissions",
    "manifest.hostCapabilities": "Host capabilities",
    "manifest.eventPermissions": "Daemon event permissions",
    "manifest.extensionPoints": "Extension points",
    "manifest.commands": "Daemon commands",
    "manifest.target": "target",

    "ui.editor.title": "UI Schema (authoring JSON5)",
    "ui.preview": "Live preview",
    "ui.mockState": "Mock state (JSON):",
    "ui.runtimeJson": "Normalized runtime JSON",
    "ui.previewHint": "Fix the schema errors above to see the preview.",

    "theme.editor.title": "Theme (authoring JSON5)",
    "theme.tokens": "Design tokens",
    "theme.cssVariables": "CSS variables",
    "theme.previewHint": "Fix the theme errors above to preview tokens.",

    "build.resources": "Resources",
    "build.diagnostics": "Build diagnostics",
    "build.validationOk": "Offline validation passed (client validator)",
    "build.validationFailed": "Validation failed",
    "build.summary": "Package UI preview",
    "build.daemonBundle": "Daemon bundle",

    "load.hint": "Validate an existing package and inspect its manifest, payloads and UI.",
    "load.valid": "Valid package",
    "load.invalid": "Invalid package",
    "load.uiPreview": "UI preview",
    "load.themeTokens": "Theme tokens",
    "load.openInEditors": "Open in editors",
    "load.redownload": "Re-download",
  },
  "zh-CN": {
    "shell.subtitle": "编写 · 预览 · 构建",
    "tab.manifest": "清单",
    "tab.ui": "UI Schema",
    "tab.theme": "主题",
    "tab.build": "构建",
    "tab.load": "载入 .mpx",
    "action.reset": "重置",
    "action.resetConfirm": "将项目重置为默认示例？",
    "action.download": "下载",
    "action.build": "构建 .mpx 包",
    "action.building": "构建中…",
    "action.load": "载入 .mpx 包",
    "action.validate": "校验",
    "action.addResource": "+ 添加资源（png/jpeg/webp）",
    "action.addBundle": "+ 添加 daemon bundle zip",
    "action.buildFolder": "+ 从文件夹构建 bundle（C# 构建输出）",
    "action.removeBundle": "移除 daemon bundle",
    "action.addCommand": "+ 添加命令",
    "action.saveState": "将状态保存到项目",
    "action.apply": "应用",

    "editor.header.valid": "有效",
    "editor.header.issues": "{0} 个问题",

    "manifest.valid": "清单字段有效。",
    "manifest.package": "包",
    "manifest.packageId": "包 ID",
    "manifest.version": "版本",
    "manifest.publisher": "发布者",
    "manifest.displayName": "显示名称",
    "manifest.runtime": "运行时兼容性",
    "manifest.uiRuntime": "UI 运行时",
    "manifest.daemonApi": "Daemon API",
    "manifest.javascript": "JavaScript",
    "manifest.permissions": "权限",
    "manifest.hostCapabilities": "宿主能力",
    "manifest.eventPermissions": "Daemon 事件权限",
    "manifest.extensionPoints": "扩展点",
    "manifest.commands": "Daemon 命令",
    "manifest.target": "目标",

    "ui.editor.title": "UI Schema（JSON5 编写格式）",
    "ui.preview": "实时预览",
    "ui.mockState": "模拟状态（JSON）：",
    "ui.runtimeJson": "规范化运行时 JSON",
    "ui.previewHint": "修复上面的 schema 错误即可看到预览。",

    "theme.editor.title": "主题（JSON5 编写格式）",
    "theme.tokens": "设计令牌",
    "theme.cssVariables": "CSS 变量",
    "theme.previewHint": "修复上面的主题错误即可预览令牌。",

    "build.resources": "资源",
    "build.diagnostics": "构建诊断",
    "build.validationOk": "离线校验通过（客户端校验器）",
    "build.validationFailed": "校验失败",
    "build.summary": "包 UI 预览",
    "build.daemonBundle": "Daemon bundle",

    "load.hint": "校验现有包并检查其清单、负载与 UI。",
    "load.valid": "包有效",
    "load.invalid": "包无效",
    "load.uiPreview": "UI 预览",
    "load.themeTokens": "主题令牌",
    "load.openInEditors": "在编辑器中打开",
    "load.redownload": "重新下载",
  },
  "ja": {
      "shell.subtitle": "作成 · プレビュー · ビルド",
      "tab.manifest": "マニフェスト",
      "tab.ui": "UI Schema",
      "tab.theme": "テーマ",
      "tab.build": "ビルド",
      "tab.load": ".mpx を開く",
      "action.reset": "リセット",
      "action.resetConfirm": "プロジェクトをデフォルトのサンプルにリセットしますか？",
      "action.download": "ダウンロード",
      "action.build": ".mpx パッケージをビルド",
      "action.building": "ビルド中…",
      "action.load": ".mpx パッケージを開く",
      "action.validate": "検証",
      "action.addResource": "+ リソース追加（png/jpeg/webp）",
      "action.addBundle": "+ daemon bundle zip を追加",
      "action.buildFolder": "+ フォルダから bundle をビルド（C# ビルド出力）",
      "action.removeBundle": "daemon bundle を削除",
      "action.addCommand": "+ コマンド追加",
      "action.saveState": "状態をプロジェクトに保存",
      "action.apply": "適用",
      "editor.header.valid": "有効",
      "editor.header.issues": "{0} 件の問題",
      "manifest.valid": "マニフェスト項目は有効です。",
      "manifest.package": "パッケージ",
      "manifest.packageId": "パッケージ ID",
      "manifest.version": "バージョン",
      "manifest.publisher": "発行者",
      "manifest.displayName": "表示名",
      "manifest.runtime": "ランタイム互換性",
      "manifest.uiRuntime": "UI ランタイム",
      "manifest.daemonApi": "Daemon API",
      "manifest.javascript": "JavaScript",
      "manifest.permissions": "権限",
      "manifest.hostCapabilities": "ホスト機能",
      "manifest.eventPermissions": "Daemon イベント権限",
      "manifest.extensionPoints": "拡張ポイント",
      "manifest.commands": "Daemon コマンド",
      "manifest.target": "ターゲット",
      "ui.editor.title": "UI Schema（JSON5 作成形式）",
      "ui.preview": "ライブプレビュー",
      "ui.mockState": "モック状態（JSON）：",
      "ui.runtimeJson": "正規化されたランタイム JSON",
      "ui.previewHint": "上記の schema エラーを修正するとプレビューが表示されます。",
      "theme.editor.title": "テーマ（JSON5 作成形式）",
      "theme.tokens": "デザイントークン",
      "theme.cssVariables": "CSS 変数",
      "theme.previewHint": "上記のテーマエラーを修正するとトークンをプレビューできます。",
      "build.resources": "リソース",
      "build.diagnostics": "ビルド診断",
      "build.validationOk": "オフライン検証に合格（クライアント検証）",
      "build.validationFailed": "検証失敗",
      "build.summary": "パッケージ UI プレビュー",
      "build.daemonBundle": "Daemon bundle",
      "load.hint": "既存のパッケージを検証し、マニフェスト・ペイロード・UI を確認します。",
      "load.valid": "有効なパッケージ",
      "load.invalid": "無効なパッケージ",
      "load.uiPreview": "UI プレビュー",
      "load.themeTokens": "テーマトークン",
      "load.openInEditors": "エディタで開く",
      "load.redownload": "再ダウンロード"
    },
  "ru": {
      "shell.subtitle": "создание · просмотр · сборка",
      "tab.manifest": "Манифест",
      "tab.ui": "UI Schema",
      "tab.theme": "Тема",
      "tab.build": "Сборка",
      "tab.load": "Открыть .mpx",
      "action.reset": "Сброс",
      "action.resetConfirm": "Сбросить проект к примеру по умолчанию?",
      "action.download": "Скачать",
      "action.build": "Собрать .mpx",
      "action.building": "Сборка…",
      "action.load": "Открыть .mpx",
      "action.validate": "Проверить",
      "action.addResource": "+ Ресурс (png/jpeg/webp)",
      "action.addBundle": "+ Добавить daemon bundle zip",
      "action.buildFolder": "+ Собрать bundle из папки (вывод C#)",
      "action.removeBundle": "Удалить daemon bundle",
      "action.addCommand": "+ Добавить команду",
      "action.saveState": "Сохранить состояние в проект",
      "action.apply": "Применить",
      "editor.header.valid": "валидно",
      "editor.header.issues": "{0} проблем(ы)",
      "manifest.valid": "Поля манифеста валидны.",
      "manifest.package": "Пакет",
      "manifest.packageId": "ID пакета",
      "manifest.version": "Версия",
      "manifest.publisher": "Издатель",
      "manifest.displayName": "Отображаемое имя",
      "manifest.runtime": "Совместимость рантайма",
      "manifest.uiRuntime": "UI рантайм",
      "manifest.daemonApi": "Daemon API",
      "manifest.javascript": "JavaScript",
      "manifest.permissions": "Разрешения",
      "manifest.hostCapabilities": "Возможности хоста",
      "manifest.eventPermissions": "Разрешения событий Daemon",
      "manifest.extensionPoints": "Точки расширения",
      "manifest.commands": "Команды Daemon",
      "manifest.target": "Цель",
      "ui.editor.title": "UI Schema (формат JSON5)",
      "ui.preview": "Живой предпросмотр",
      "ui.mockState": "Мок-состояние (JSON):",
      "ui.runtimeJson": "Нормализованный рантайм JSON",
      "ui.previewHint": "Исправьте ошибки schema выше, чтобы увидеть предпросмотр.",
      "theme.editor.title": "Тема (формат JSON5)",
      "theme.tokens": "Токены дизайна",
      "theme.cssVariables": "CSS-переменные",
      "theme.previewHint": "Исправьте ошибки темы выше для предпросмотра токенов.",
      "build.resources": "Ресурсы",
      "build.diagnostics": "Диагностика сборки",
      "build.validationOk": "Офлайн-проверка пройдена (клиентский валидатор)",
      "build.validationFailed": "Проверка не пройдена",
      "build.summary": "Предпросмотр UI пакета",
      "build.daemonBundle": "Daemon bundle",
      "load.hint": "Проверьте существующий пакет: манифест, payload и UI.",
      "load.valid": "Пакет валиден",
      "load.invalid": "Пакет невалиден",
      "load.uiPreview": "Предпросмотр UI",
      "load.themeTokens": "Токены темы",
      "load.openInEditors": "Открыть в редакторах",
      "load.redownload": "Скачать снова"
    },
  "zh-HK": {
      "shell.subtitle": "編寫 · 預覽 · 構建",
      "tab.manifest": "清單",
      "tab.ui": "UI Schema",
      "tab.theme": "主題",
      "tab.build": "構建",
      "tab.load": "載入 .mpx",
      "action.reset": "重設",
      "action.resetConfirm": "將專案重設為預設範例？",
      "action.download": "下載",
      "action.build": "構建 .mpx 套件",
      "action.building": "構建中…",
      "action.load": "載入 .mpx 套件",
      "action.validate": "驗證",
      "action.addResource": "+ 新增資源（png/jpeg/webp）",
      "action.addBundle": "+ 新增 daemon bundle zip",
      "action.buildFolder": "+ 從資料夾構建 bundle（C# 建置輸出）",
      "action.removeBundle": "移除 daemon bundle",
      "action.addCommand": "+ 新增命令",
      "action.saveState": "將狀態儲存到專案",
      "action.apply": "套用",
      "editor.header.valid": "有效",
      "editor.header.issues": "{0} 個問題",
      "manifest.valid": "清單欄位有效。",
      "manifest.package": "套件",
      "manifest.packageId": "套件 ID",
      "manifest.version": "版本",
      "manifest.publisher": "發佈者",
      "manifest.displayName": "顯示名稱",
      "manifest.runtime": "執行階段相容性",
      "manifest.uiRuntime": "UI 執行階段",
      "manifest.daemonApi": "Daemon API",
      "manifest.javascript": "JavaScript",
      "manifest.permissions": "權限",
      "manifest.hostCapabilities": "主機能力",
      "manifest.eventPermissions": "Daemon 事件權限",
      "manifest.extensionPoints": "擴充點",
      "manifest.commands": "Daemon 命令",
      "manifest.target": "目標",
      "ui.editor.title": "UI Schema（JSON5 編寫格式）",
      "ui.preview": "即時預覽",
      "ui.mockState": "模擬狀態（JSON）：",
      "ui.runtimeJson": "正規化執行階段 JSON",
      "ui.previewHint": "修正上面的 schema 錯誤即可看到預覽。",
      "theme.editor.title": "主題（JSON5 編寫格式）",
      "theme.tokens": "設計權杖",
      "theme.cssVariables": "CSS 變數",
      "theme.previewHint": "修正上面的主題錯誤即可預覽權杖。",
      "build.resources": "資源",
      "build.diagnostics": "建置診斷",
      "build.validationOk": "離線驗證通過（用戶端驗證器）",
      "build.validationFailed": "驗證失敗",
      "build.summary": "套件 UI 預覽",
      "build.daemonBundle": "Daemon bundle",
      "load.hint": "驗證現有套件並檢查其清單、負載與 UI。",
      "load.valid": "套件有效",
      "load.invalid": "套件無效",
      "load.uiPreview": "UI 預覽",
      "load.themeTokens": "主題權杖",
      "load.openInEditors": "在編輯器中開啟",
      "load.redownload": "重新下載"
    },
  "zh-TW": {
      "shell.subtitle": "編寫 · 預覽 · 構建",
      "tab.manifest": "清單",
      "tab.ui": "UI Schema",
      "tab.theme": "主題",
      "tab.build": "構建",
      "tab.load": "載入 .mpx",
      "action.reset": "重設",
      "action.resetConfirm": "將專案重設為預設範例？",
      "action.download": "下載",
      "action.build": "構建 .mpx 套件",
      "action.building": "構建中…",
      "action.load": "載入 .mpx 套件",
      "action.validate": "驗證",
      "action.addResource": "+ 新增資源（png/jpeg/webp）",
      "action.addBundle": "+ 新增 daemon bundle zip",
      "action.buildFolder": "+ 從資料夾構建 bundle（C# 建置輸出）",
      "action.removeBundle": "移除 daemon bundle",
      "action.addCommand": "+ 新增命令",
      "action.saveState": "將狀態儲存到專案",
      "action.apply": "套用",
      "editor.header.valid": "有效",
      "editor.header.issues": "{0} 個問題",
      "manifest.valid": "清單欄位有效。",
      "manifest.package": "套件",
      "manifest.packageId": "套件 ID",
      "manifest.version": "版本",
      "manifest.publisher": "發佈者",
      "manifest.displayName": "顯示名稱",
      "manifest.runtime": "執行階段相容性",
      "manifest.uiRuntime": "UI 執行階段",
      "manifest.daemonApi": "Daemon API",
      "manifest.javascript": "JavaScript",
      "manifest.permissions": "權限",
      "manifest.hostCapabilities": "主機能力",
      "manifest.eventPermissions": "Daemon 事件權限",
      "manifest.extensionPoints": "擴充點",
      "manifest.commands": "Daemon 命令",
      "manifest.target": "目標",
      "ui.editor.title": "UI Schema（JSON5 編寫格式）",
      "ui.preview": "即時預覽",
      "ui.mockState": "模擬狀態（JSON）：",
      "ui.runtimeJson": "正規化執行階段 JSON",
      "ui.previewHint": "修正上面的 schema 錯誤即可看到預覽。",
      "theme.editor.title": "主題（JSON5 編寫格式）",
      "theme.tokens": "設計權杖",
      "theme.cssVariables": "CSS 變數",
      "theme.previewHint": "修正上面的主題錯誤即可預覽權杖。",
      "build.resources": "資源",
      "build.diagnostics": "建置診斷",
      "build.validationOk": "離線驗證通過（用戶端驗證器）",
      "build.validationFailed": "驗證失敗",
      "build.summary": "套件 UI 預覽",
      "build.daemonBundle": "Daemon bundle",
      "load.hint": "驗證現有套件並檢查其清單、負載與 UI。",
      "load.valid": "套件有效",
      "load.invalid": "套件無效",
      "load.uiPreview": "UI 預覽",
      "load.themeTokens": "主題權杖",
      "load.openInEditors": "在編輯器中開啟",
      "load.redownload": "重新下載"
    },
};

type Listener = () => void;
const listeners = new Set<Listener>();

function isDesignerLang(value: string | null): value is DesignerLang {
  return DESIGNER_LANG_VALUES.includes(value as DesignerLang);
}

export function getDesignerLang(): DesignerLang {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (isDesignerLang(value)) return value;
  } catch {
    // ignore
  }
  return "en";
}

export function setDesignerLang(lang: DesignerLang): void {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // ignore
  }
  for (const listener of listeners) listener();
}

export function subscribeLang(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLang(): DesignerLang {
  const [lang, setLang] = useState<DesignerLang>(getDesignerLang());
  useEffect(() => subscribeLang(() => setLang(getDesignerLang())), []);
  return lang;
}

export function translate(lang: DesignerLang, key: string, ...params: (string | number | undefined)[]): string {
  let template = DICTIONARIES[lang][key] ?? DICTIONARIES.en[key] ?? key;
  params.forEach((param, index) => {
    template = template.replaceAll(`{${index}}`, String(param ?? ""));
  });
  return template;
}

export function t(key: string, ...params: (string | number | undefined)[]): string {
  return translate(getDesignerLang(), key, ...params);
}

export function useT(): typeof t {
  const lang = useLang();
  return useCallback((key: string, ...params: (string | number | undefined)[]) => translate(lang, key, ...params), [lang]);
}
