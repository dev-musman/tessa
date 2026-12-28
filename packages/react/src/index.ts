import { createElement, forwardRef, useEffect, useImperativeHandle, useRef, type CSSProperties } from "react";
import { EditorUI, type UIOptions, Tessa } from "@dev-usma-07/ui";
import type { DocumentEnvelope } from "@dev-usma-07/serialization";

export type TessaViewProps = {
  /** Controlled HTML. When it differs from the editor's content the editor is updated (no loop with onChange). */
  value?: string; defaultValue?: string;
  onChange?: (html: string, envelope: DocumentEnvelope) => void;
  onReady?: (editor: Tessa) => void; onError?: (e: { code: string; message: string }) => void;
  readOnly?: boolean; placeholder?: string; toolbar?: boolean; statusBar?: boolean;
  /** Everything else (mentions, media, links, plugins, saveAdapter…). Read once at mount; remount with a `key` to change. */
  options?: Omit<UIOptions, "content" | "json" | "readOnly" | "placeholder" | "toolbar" | "statusBar">;
  className?: string; style?: CSSProperties;
};
export type TessaHandle = { editor: Tessa | null };

/** React wrapper. Safe under StrictMode (the editor is created in an effect and destroyed in its cleanup). */
export const TessaView = forwardRef<TessaHandle, TessaViewProps>(function TessaView(p, ref) {
  const host = useRef<HTMLDivElement>(null);
  const ui = useRef<EditorUI | null>(null);
  const latest = useRef(p); latest.current = p;
  const lastEmitted = useRef<string | null>(null);
  useImperativeHandle(ref, () => ({ get editor() { return ui.current?.editor ?? null; } }), []);

  useEffect(() => {
    const el = host.current!; const first = latest.current;
    const u = new EditorUI(el, { ...first.options, content: first.value ?? first.defaultValue ?? "", readOnly: first.readOnly, placeholder: first.placeholder, toolbar: first.toolbar, statusBar: first.statusBar } as UIOptions);
    ui.current = u; lastEmitted.current = null;
    const o1 = u.editor.on("change", ({ envelope }) => { lastEmitted.current = envelope.html; latest.current.onChange?.(envelope.html, envelope); });
    const o2 = u.editor.on("error", (e) => latest.current.onError?.({ code: e.code, message: e.message }));
    latest.current.onReady?.(u.editor);
    return () => { o1(); o2(); u.destroy(); ui.current = null; };
  }, []);

  useEffect(() => { const e = ui.current?.editor; if (e && p.value !== undefined && p.value !== lastEmitted.current && p.value !== e.getHTML()) e.setHTML(p.value); }, [p.value]);
  useEffect(() => { ui.current?.editor.setReadOnly(!!p.readOnly); }, [p.readOnly]);
  return createElement("div", { ref: host, className: p.className, style: p.style, "data-ips-editor": "" });
});

/** Imperative access without a ref: `const { ref, editor } = useTessaRef()`. */
export function useTessaRef() {
  const ref = useRef<TessaHandle>(null);
  return { ref, get editor() { return ref.current?.editor ?? null; } };
}
