import { Component, ElementRef, EventEmitter, NgZone, forwardRef, inject, type OnChanges, type OnDestroy, type AfterViewInit, type SimpleChanges } from "@angular/core";
import { NG_VALUE_ACCESSOR, type ControlValueAccessor } from "@angular/forms";
import { EditorUI, type UIOptions } from "@dev-usma-07/ui";
import type { Tessa } from "@dev-usma-07/core";

export type IpsEditorOptions = Omit<UIOptions, "content" | "json" | "readOnly" | "placeholder" | "toolbar" | "statusBar">;

/**
 * Angular standalone component: `<ips-editor [(ngModel)]="html" [options]="opts" (ready)="ed = $event">`. Works with template-driven and reactive forms (ControlValueAccessor, HTML string value).
 * Options are read once when the view initialises; recreate the component (e.g. *ngIf / @if) to change them. The editor runs outside Angular's zone, and change events re-enter it.
 * Written without the decorator syntax so it compiles under the repo's plain TypeScript settings; Angular's compiler reads the same metadata.
 */
class IpsEditorBase implements AfterViewInit, OnChanges, OnDestroy, ControlValueAccessor {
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
  // ControlValueAccessor
  writeValue(v: string | null) { this.value = v ?? ""; const e = this.ui?.editor; if (e && this.value !== this.lastEmitted && this.value !== e.getHTML()) this.zone.runOutsideAngular(() => e.setHTML(this.value)); }
  registerOnChange(fn: (v: string) => void) { this.onChange = fn; } registerOnTouched(fn: () => void) { this.onTouched = fn; }
  setDisabledState(d: boolean) { this.disabled = d; this.ui?.editor.setReadOnly(d || this.readOnly); }
}

export const IpsEditorComponent = Component({
  selector: "ips-editor", standalone: true, template: `<div data-ips-editor></div>`,
  inputs: ["value", "options", "readOnly", "placeholder", "toolbar", "statusBar"], outputs: ["change", "ready", "error"],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => IpsEditorComponent), multi: true }],
})(IpsEditorBase) as typeof IpsEditorBase;
export type IpsEditorComponent = IpsEditorBase;
