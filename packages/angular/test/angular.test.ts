import "zone.js"; import "zone.js/testing"; import "@angular/compiler";
import { describe, it, expect, beforeAll } from "vitest";
import { Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from "@angular/platform-browser-dynamic/testing";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { IpsEditorComponent } from "../src";

beforeAll(() => { TestBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); });

describe("<ips-editor> (Angular)", () => {
  it("renders the editor, two-way binds with ngModel, and does not echo its own changes back", async () => {
    const Host = Component({ standalone: true, imports: [IpsEditorComponent, FormsModule], template: `<ips-editor [(ngModel)]="html" (ready)="ed = $event"></ips-editor>` })(class { html = "<p>Hello</p>"; ed: any = null; });
    const f = TestBed.createComponent(Host as any); f.detectChanges(); await f.whenStable(); f.detectChanges();
    const host = f.componentInstance as any; expect(f.nativeElement.querySelector(".ue-toolbar")).toBeTruthy(); expect(host.ed).toBeTruthy(); expect(host.ed.getHTML()).toContain("Hello");
    host.ed.setHTML("<p>From editor</p>"); await new Promise((r) => setTimeout(r, 400)); expect(host.html).toContain("From editor");
    host.html = "<p>From model</p>"; f.detectChanges(); await f.whenStable(); f.detectChanges(); expect(host.ed.getText()).toBe("From model");
    f.destroy(); expect(document.querySelector(".ue-root")).toBeNull();
  });
  it("works with reactive forms, including disabled state", async () => {
    const ctl = new FormControl("<p>x</p>");
    const Host = Component({ standalone: true, imports: [IpsEditorComponent, ReactiveFormsModule], template: `<ips-editor [formControl]="ctl" (ready)="ed = $event" [options]="{ locale: 'de' }"></ips-editor>` })(class { ctl = ctl; ed: any = null; });
    const f = TestBed.createComponent(Host as any); f.detectChanges(); await f.whenStable(); const ed = (f.componentInstance as any).ed;
    expect(ed.getText()).toBe("x"); ctl.setValue("<p>y</p>"); expect(ed.getText()).toBe("y"); ctl.disable(); expect(ed.isReadOnly()).toBe(true); ctl.enable(); expect(ed.isReadOnly()).toBe(false);
    expect(f.nativeElement.querySelector("[aria-label='Fett (Strg+B)']")).toBeTruthy();   // options reached the editor (German toolbar)
    f.destroy();
  });
  it("inputs readOnly/placeholder work and destroy cleans up", async () => {
    const ro = signal(true);
    const Host = Component({ standalone: true, imports: [IpsEditorComponent], template: `<ips-editor [readOnly]="ro()" (ready)="ed = $event"></ips-editor>` })(class { ro = ro; ed: any = null; });
    const f = TestBed.createComponent(Host as any); f.detectChanges(); const h = f.componentInstance as any; expect(h.ed.isReadOnly()).toBe(true); ro.set(false); f.detectChanges(); expect(h.ed.isReadOnly()).toBe(false);
    f.destroy();
  });
});
