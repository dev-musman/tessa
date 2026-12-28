import { ElementRef, EventEmitter, NgZone, forwardRef, inject, type OnChanges, type OnDestroy, type AfterViewInit, type SimpleChanges } from "@angular/core";
import * as i0 from "@angular/core";
import { NG_VALUE_ACCESSOR, type ControlValueAccessor } from "@angular/forms";
import { EditorUI, type UIOptions } from "@dev-usma-07/ui";
import type { Tessa } from "@dev-usma-07/core";

export type IpsEditorOptions = Omit<UIOptions, "content" | "json" | "readOnly" | "placeholder" | "toolbar" | "statusBar">;

/**
 * Angular standalone component: `<ips-editor [(ngModel)]="html" [options]="opts" (ready)="ed = $event">`. Works with template-driven and reactive forms (ControlValueAccessor, HTML string value).
 * Options are read once when the view initialises; recreate the component (e.g. *ngIf / @if) to change them. The editor runs outside Angular's zone, and change events re-enter it.
 * The Ivy definition is written out so production Angular builds do not need the JIT compiler.
 */
export class IpsEditorComponent implements AfterViewInit, OnChanges, OnDestroy, ControlValueAccessor {
  declare static ɵfac: i0.ɵɵFactoryDeclaration<IpsEditorComponent, never>;
  declare static ɵcmp: i0.ɵɵComponentDeclaration<IpsEditorComponent, "ips-editor", never, {
    value: { alias: "value"; required: false };
    options: { alias: "options"; required: false };
    readOnly: { alias: "readOnly"; required: false };
    placeholder: { alias: "placeholder"; required: false };
    toolbar: { alias: "toolbar"; required: false };
    statusBar: { alias: "statusBar"; required: false };
  }, { change: "change"; ready: "ready"; error: "error" }, never, never, true, never>;

  private host = inject<ElementRef<HTMLElement>>(ElementRef); private zone = inject(NgZone);
  value = ""; options: IpsEditorOptions = {}; readOnly = false; placeholder = ""; toolbar = true; statusBar = true;
  change = new EventEmitter<string>(); ready = new EventEmitter<Tessa>(); error = new EventEmitter<{ code: string; message: string }>();
  ui: EditorUI | null = null; get editor(): Tessa | null { return this.ui?.editor ?? null; }
  private onChange: (v: string) => void = () => {}; private onTouched: () => void = () => {}; private lastEmitted: string | null = null; private offs: (() => void)[] = []; private disabled = false;

  ngAfterViewInit() {
    const target = this.host.nativeElement.querySelector("[data-ips-editor]") as HTMLElement;
    this.zone.runOutsideAngular(() => {
      this.ui = new EditorUI(target, { ...this.options, content: this.value, readOnly: this.readOnly || this.disabled, placeholder: this.placeholder || undefined, toolbar: this.toolbar, statusBar: this.statusBar } as UIOptions);
      this.offs.push(
        this.ui.editor.on("change", ({ envelope }) => { this.lastEmitted = envelope.html; this.zone.run(() => { this.onChange(envelope.html); this.change.emit(envelope.html); }); }),
        this.ui.editor.on("error", (e) => this.zone.run(() => this.error.emit({ code: e.code, message: e.message }))),
      );
      target.addEventListener("focusout", () => this.zone.run(() => this.onTouched()));
    });
    this.ready.emit(this.ui!.editor);
  }
  ngOnChanges(c: SimpleChanges) { const e = this.ui?.editor; if (!e) return; if (c["readOnly"]) e.setReadOnly(this.readOnly || this.disabled); if (c["value"] && this.value !== this.lastEmitted && this.value !== e.getHTML()) e.setHTML(this.value); }
  ngOnDestroy() { this.offs.forEach((f) => f()); this.offs = []; this.ui?.destroy(); this.ui = null; }
  writeValue(v: string | null) { this.value = v ?? ""; const e = this.ui?.editor; if (e && this.value !== this.lastEmitted && this.value !== e.getHTML()) this.zone.runOutsideAngular(() => e.setHTML(this.value)); }
  registerOnChange(fn: (v: string) => void) { this.onChange = fn; } registerOnTouched(fn: () => void) { this.onTouched = fn; }
  setDisabledState(d: boolean) { this.disabled = d; this.ui?.editor.setReadOnly(d || this.readOnly); }

  static {
    IpsEditorComponent.ɵfac = function IpsEditorComponent_Factory(__ngFactoryType__?: typeof IpsEditorComponent) { return new (__ngFactoryType__ || IpsEditorComponent)(); };
    IpsEditorComponent.ɵcmp = i0.ɵɵdefineComponent({
      type: IpsEditorComponent, selectors: [["ips-editor"]],
      inputs: { value: "value", options: "options", readOnly: "readOnly", placeholder: "placeholder", toolbar: "toolbar", statusBar: "statusBar" },
      outputs: { change: "change", ready: "ready", error: "error" },
      features: [i0.ɵɵProvidersFeature([{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => IpsEditorComponent), multi: true }]), i0.ɵɵNgOnChangesFeature()],
      decls: 1, vars: 0, consts: [["data-ips-editor", ""]],
      template: function IpsEditorComponent_Template(rf: number) { if (rf & 1) i0.ɵɵelement(0, "div", 0); },
      encapsulation: 2,
    });
  }
}
