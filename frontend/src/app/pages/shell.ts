import { Component, OnDestroy, OnInit, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Auth } from '../core/auth';
import { PRESETS, RangeService } from '../core/range';
import { Overlays, Toast } from '../ui/kit';

/** [path, label, icon]. Each destination appears exactly once. */
export const NAV: { group: string; items: [string, string, string][] }[] = [
  { group: 'Overview', items: [['overview', 'Dashboard', '▦'], ['sales', 'Sales Analytics', '↗'], ['orders', 'Orders', '☰'], ['payments', 'Payments', '₹'], ['returns', 'Returns', '↺'], ['customers', 'Customers', '☺']] },
  { group: 'Product Management', items: [['catalogue', 'Product Catalogue', '▣'], ['catalog-mode', 'Catalog Mode', '✚'], ['categories', 'Categories', '≡'], ['brands', 'Brands', '®'], ['variants', 'Variants', '◫']] },
  { group: 'Operations', items: [['inventory', 'Inventory', '▤'], ['import', 'Data Import', '⇪'], ['reports', 'Reports and Exports', '⇩']] },
  { group: 'Administration', items: [['audit', 'Audit Log', '✎'], ['settings', 'Settings', '⚙'], ['account', 'Account Management', '⚿']] },
];

@Component({
  standalone: true, imports: [RouterOutlet, RouterLink, RouterLinkActive, FormsModule, Overlays],
  template: `
  <div class="shell" [class.collapsed]="collapsed()">
    <aside class="side" [class.open]="open()" aria-label="Main navigation">
      <div class="brand"><span class="brand-full">Kicks <b>&amp;</b> Fits<small>MERCHANT</small></span><span class="brand-mini">K&amp;F</span></div>
      <nav (click)="open.set(false)">
        @for (g of nav; track g.group) {
          <div class="grp">{{ g.group }}</div>
          @for (i of g.items; track i[0]) {
            <a class="nav" [routerLink]="'/' + i[0]" routerLinkActive="active" [attr.title]="collapsed() ? i[1] : null"><span class="ico" aria-hidden="true">{{ i[2] }}</span><span class="lbl">{{ i[1] }}</span></a>
          }
        }
      </nav>
      <div class="foot"><a href="#" (click)="$event.preventDefault(); auth.logout()">Sign out</a></div>
    </aside>
    @if (open()) { <div class="scrim" (click)="open.set(false)"></div> }
    <div class="main">
      <div class="topbar">
        <button class="btn ghost sm menu-btn" (click)="open.set(true)" aria-label="Open menu">☰</button>
        <button class="btn ghost sm collapse-btn" (click)="toggle()" [attr.aria-label]="collapsed() ? 'Expand sidebar' : 'Collapse sidebar'" [attr.aria-pressed]="collapsed()">{{ collapsed() ? '»' : '«' }}</button>
        <select class="field" [ngModel]="rs.name()" (ngModelChange)="rs.set($event)" aria-label="Date range">
          @for (p of presets; track p.id) { <option [value]="p.id">{{ p.label }}</option> }
        </select>
        @if (rs.name() === 'custom') {
          <input class="field" type="date" [ngModel]="rs.from()" (ngModelChange)="rs.setCustom($event, rs.to())" aria-label="From date">
          <span class="muted">to</span>
          <input class="field" type="date" [ngModel]="rs.to()" (ngModelChange)="rs.setCustom(rs.from(), $event)" aria-label="To date">
          @if (!rs.customReady()) { <span class="muted">Pick a valid from/to range</span> }
        }
        <span class="spacer"></span>
        @if (rs.meta(); as m) { <span class="live"><i></i> Data to {{ m.last_date }} · {{ m.timezone }}</span> }
      </div>
      <main class="content"><router-outlet/></main>
    </div>
  </div>
  <kf-overlays/>`,
})
export class Shell implements OnInit, OnDestroy {
  auth = inject(Auth); rs = inject(RangeService); private toast = inject(Toast);
  nav = NAV; presets = PRESETS; open = signal(false);
  collapsed = signal(localStorage.getItem('kf.sidebar') === 'collapsed');
  private sub?: { unsubscribe(): void };
  private first = true;
  constructor() {
    effect(() => {
      this.rs.tick();
      untracked(() => { if (this.first) { this.first = false; return; } this.toast.ok('New POS data received. Dashboard updated.'); });
    });
  }
  toggle() { this.collapsed.update((v) => !v); localStorage.setItem('kf.sidebar', this.collapsed() ? 'collapsed' : 'expanded'); }
  ngOnInit() { this.sub = this.rs.startPolling(); }
  ngOnDestroy() { this.sub?.unsubscribe(); }
}
