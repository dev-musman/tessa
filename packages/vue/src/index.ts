import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch, type PropType } from "vue";
import { EditorUI, type UIOptions } from "@dev-usma-07/ui";

type Size = number | string;

/** Vue 3 editor with v-model (HTML). Content, read-only, placeholder and height update in place; other options are read once at mount (remount with :key to change them). */
export const TessaView = defineComponent({
  name: "TessaView",
  props: {
    modelValue: { type: String, default: undefined }, readOnly: Boolean, placeholder: String,
    toolbar: { type: Boolean, default: true }, statusBar: { type: Boolean, default: true },
    minHeight: { type: [Number, String] as PropType<Size>, default: undefined },
    maxHeight: { type: [Number, String] as PropType<Size>, default: undefined },
    toolbarButtons: { type: Array as PropType<string[]>, default: undefined },
    options: { type: Object as PropType<Omit<UIOptions, "content" | "json" | "readOnly" | "placeholder" | "toolbar" | "statusBar" | "minHeight" | "maxHeight" | "toolbarButtons">>, default: () => ({}) },
  },
  emits: ["update:modelValue", "change", "ready", "error", "focus", "blur"],
  setup(props, { emit, expose }) {
    const el = ref<HTMLElement | null>(null);
    let ui: EditorUI | null = null; let lastEmitted: string | null = null; const offs: (() => void)[] = [];
    onMounted(() => {
      ui = new EditorUI(el.value!, { ...props.options, content: props.modelValue ?? "", readOnly: props.readOnly, placeholder: props.placeholder, toolbar: props.toolbar, statusBar: props.statusBar, minHeight: props.minHeight, maxHeight: props.maxHeight, toolbarButtons: props.toolbarButtons } as UIOptions);
      offs.push(
        ui.editor.on("change", ({ envelope }) => { lastEmitted = envelope.html; emit("update:modelValue", envelope.html); emit("change", envelope.html, envelope); }),
        ui.editor.on("error", (e) => emit("error", { code: e.code, message: e.message })),
        ui.editor.on("focus", () => emit("focus")),
        ui.editor.on("blur", () => emit("blur")),
      );
      emit("ready", ui.editor);
    });
    watch(() => props.modelValue, (v) => { const e = ui?.editor; if (e && v !== undefined && v !== lastEmitted && v !== e.getHTML()) e.setHTML(v); });
    watch(() => props.readOnly, (v) => ui?.editor.setReadOnly(!!v));
    watch(() => [props.minHeight, props.maxHeight] as const, ([minHeight, maxHeight]) => ui?.setSize({ minHeight, maxHeight }));
    onBeforeUnmount(() => { offs.forEach((f) => f()); ui?.destroy(); ui = null; });
    expose({ get editor() { return ui?.editor ?? null; }, get ui() { return ui; } });
    return () => h("div", { ref: el, "data-ips-editor": "" });
  },
});
/** Same component, under the name used in the Vue usage examples. */
export const TessaEditor = TessaView;
export default TessaView;
