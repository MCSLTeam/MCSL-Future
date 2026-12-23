import { useEffect, useRef } from "react";

export interface ExtensionFrameProps {
  pluginId: string;
  entryUrl: string;
  title: string;
  theme: "light" | "dark";
  locale: string;
  onAction?: (action: string, payload: unknown) => void;
}

/**
 * Sandboxed frontend UI extension host (`sandbox="allow-scripts"` without `allow-same-origin`).
 * Communicates strictly via structured `postMessage` envelopes so extensions can never read
 * host cookies, localStorage tokens, or DOM.
 */
export function ExtensionFrame({
  pluginId,
  entryUrl,
  title,
  theme,
  locale,
  onAction,
}: ExtensionFrameProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(
      {
        type: "mcsl.ext.context",
        pluginId,
        theme,
        locale,
      },
      "*",
    );
  }, [pluginId, theme, locale]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data as { type?: string; action?: string; payload?: unknown } | null;
      if (!data || data.type !== "mcsl.ext.action" || typeof data.action !== "string") return;
      onAction?.(data.action, data.payload);
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onAction]);

  return (
    <iframe
      ref={frameRef}
      title={title}
      src={entryUrl}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      className="h-[520px] w-full rounded-xl border border-[var(--border)] bg-[var(--background)]"
    />
  );
}
