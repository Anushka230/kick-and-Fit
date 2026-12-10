import { Component, OnDestroy, OnInit, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Auth } from '../core/auth';
import { PRESETS, RangeService } from '../core/range';
import { dt } from '../core/fmt';

const NAV: { group: string; items: [string, string][] }[] = [
  { group: 'Business', items: [['overview', 'Overview'], ['sales', 'Sales analytics'], ['drilldown', 'Drill-down reports'], ['orders', 'Orders'], ['payments', 'Payments'], ['returns', 'Returns & refunds']] },
  { group: 'Catalogue', items: [['products', 'Products'], ['performance', 'Product performance'], ['inventory', 'Inventory'], ['variants', 'Size & colour']] },
  { group: 'Product catalogue', items: [['catalogue', 'Catalogue'], ['catalogue/new', 'Add product'], ['catalogue/ai', 'AI product creation'], ['catalogue-setup', 'Brands, categories & suppliers']] },
  { group: 'People & tools', items: [['customers', 'Customers'], ['assistant', 'Ask the store'], ['data', 'Data & sync']] },
];

@Component({
  standalone: true, imports: [RouterOutlet, RouterLink, RouterLinkActive, FormsModule],
  template: `
  <div class="shell">
    <aside class="side" [class.open]="open()" (click)="open.set(false)">
      <div class="brand">Kicks <b>&amp;</b> Fits<small>MERCHANT DASHBOARD</small></div>
      @for (g of nav; track g.group) {
        <div class="grp">{{ g.group }}</div>
        @for (i of g.items; track i[0]) { <a class="nav" [routerLink]="'/' + i[0]" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">{{ i[1] }}</a> }
      }
      <div class="foot">Signed in as owner<br><a routerLink="/account" style="color:#fff">Change password</a> · <a href="#" (click)="$event.preventDefault(); auth.logout()" style="color:#fff">Sign out</a></div>
    </aside>
    <div class="main">
      <div class="topbar">
        <button class="btn ghost sm menu-btn" (click)="open.set(true)" aria-label="Open menu">☰ Menu</button>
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
        @if (rs.meta(); as m) {
          <span class="live"><i></i> Live · data to {{ m.last_date }} · {{ m.timezone }}</span>
        }
      </div>
      <main class="content"><router-outlet/></main>
    </div>
  </div>
  @if (toast()) { <div class="toast" role="status">{{ toast() }}</div> }`,
})
export class Shell implements OnInit, OnDestroy {
  auth = inject(Auth); rs = inject(RangeService);
  nav = NAV; presets = PRESETS; open = signal(false); toast = signal('');
  private sub?: { unsubscribe(): void };
  private first = true;
  constructor() {
    // tell the owner when new POS data arrives; pages reload themselves from rs.tick
    effect(() => {
      this.rs.tick();
      untracked(() => { if (this.first) { this.first = false; return; } this.toast.set('New POS data received. Dashboard updated.'); setTimeout(() => this.toast.set(''), 4000); });
    });
  }
  ngOnInit() { this.sub = this.rs.startPolling(); }
  ngOnDestroy() { this.sub?.unsubscribe(); }
}
