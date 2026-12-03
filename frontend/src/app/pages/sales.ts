import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin, map } from 'rxjs';
import { Api } from '../core/api';
import { liveData } from '../core/live';
import { RangeService } from '../core/range';
import { DOW, day, delta, hourLabel, int, money, money0 } from '../core/fmt';
import { Columns, Kpi, LineChart, State } from '../ui/ui';
import { granularityFor } from './overview';

@Component({
  standalone: true, imports: [FormsModule, LineChart, Columns, Kpi, State],
  template: `
  <div class="page-head"><div><h1>Sales analytics</h1><p>{{ rs.label() }} · trends, busiest times, discounts and returns.</p></div>
    <div class="seg" role="group" aria-label="Grouping">
      @for (g of grans; track g) { <button [class.on]="gran() === g" (click)="gran.set(g); d.reload()">{{ g }}</button> }
    </div>
  </div>
  <kf-state [loading]="d.loading() && !d.data()" [error]="d.error()">
  @if (d.data(); as v) {
    <div class="grid g-2">
      <div class="card"><h2>Revenue trend <small>sales vs returns, before tax</small></h2>
        <kf-line-chart [labels]="v.labels" [series]="v.rev" [fmt]="money0" label="Revenue trend"/></div>
      <div class="card"><h2>Orders &amp; average order value</h2>
        <kf-line-chart [labels]="v.labels" [series]="v.orders" [fmt]="int" label="Orders"/>
        <div style="height:12px"></div>
        <kf-line-chart [labels]="v.labels" [series]="v.aov" [fmt]="money" label="Average order value"/></div>
    </div>
    <div class="grid g-2">
      <div class="card"><h2>Sales by hour <small>store local time</small></h2><kf-columns [data]="v.hour" [fmt]="money0"/></div>
      <div class="card"><h2>Sales by day of week</h2><kf-columns [data]="v.dow" [fmt]="money0"/></div>
    </div>
    <div class="grid g-2">
      <div class="card"><h2>Discounts <small>line discounts on sales</small></h2>
        <kf-line-chart [labels]="v.labels" [series]="v.disc" [fmt]="money" label="Discounts"/>
        <p class="muted">Discounts are rare in this POS data: {{ money(v.totalDisc) }} in the selected period.</p></div>
      <div class="card"><h2>Returns trend <small>amount refunded before tax</small></h2>
        <kf-line-chart [labels]="v.labels" [series]="v.ret" [fmt]="money" label="Returns"/></div>
    </div>
    <div class="card"><h2>Compare two periods</h2>
      <div class="toolbar">
        <span class="muted">A</span><input class="field" type="date" [(ngModel)]="a1"><input class="field" type="date" [(ngModel)]="a2">
        <span class="muted">vs B</span><input class="field" type="date" [(ngModel)]="b1"><input class="field" type="date" [(ngModel)]="b2">
        <button class="btn" [disabled]="!(a1 && a2 && b1 && b2)" (click)="compare()">Compare</button>
      </div>
      @if (cmp(); as c) {
        <div class="grid g-kpi">
          <kf-kpi label="Net sales" [value]="money(c.a.net_sales)" [change]="dl(c.a.net_sales, c.b.net_sales)" [hint]="'B: ' + money(c.b.net_sales)"/>
          <kf-kpi label="Orders" [value]="int(c.a.orders)" [change]="dl(c.a.orders, c.b.orders)" [hint]="'B: ' + int(c.b.orders)"/>
          <kf-kpi label="Average order value" [value]="money(c.a.avg_order_value)" [change]="dl(c.a.avg_order_value, c.b.avg_order_value)" [hint]="'B: ' + money(c.b.avg_order_value)"/>
          <kf-kpi label="Returns" [value]="money(c.a.returns_pretax)" [change]="dl(c.a.returns_pretax, c.b.returns_pretax)" [good]="false" [hint]="'B: ' + money(c.b.returns_pretax)"/>
        </div>
        <p class="muted">Percentages show period A compared with period B.</p>
      }
    </div>
  }
  </kf-state>`,
})
export class SalesPage {
  private api = inject(Api); rs = inject(RangeService);
  money = money; money0 = money0; int = int;
  grans = ['auto', 'day', 'week', 'month', 'year']; gran = signal('auto');
  a1 = ''; a2 = ''; b1 = ''; b2 = ''; cmp = signal<any>(null);
  dl = (a: number, b: number) => delta(+a, b);
  d = liveData((p) => {
    const g = this.gran() === 'auto' ? granularityFor(p) : this.gran();
    return forkJoin({
      s: this.api.get<any[]>('/sales/series', { ...p, granularity: g }),
      hour: this.api.get<any[]>('/sales/breakdown', { ...p, by: 'hour' }), dow: this.api.get<any[]>('/sales/breakdown', { ...p, by: 'dow' }),
    }).pipe(map((o) => {
      const lab = (x: string) => (g === 'month' ? x.slice(0, 7) : g === 'year' ? x.slice(0, 4) : day(x).replace(/, \d{4}$/, ''));
      const col = (k: string) => o.s.map((x) => +x[k]);
      return {
        labels: o.s.map((x) => lab(x.period)),
        rev: [{ name: 'Sales', values: col('sales') }, { name: 'Returns', values: col('returns') }],
        orders: [{ name: 'Orders', values: col('orders') }], aov: [{ name: 'Average order value', values: col('avg_order_value') }],
        disc: [{ name: 'Discounts', values: col('discounts') }], ret: [{ name: 'Returns', values: col('returns') }],
        totalDisc: col('discounts').reduce((a, b) => a + b, 0),
        hour: o.hour.map((x) => ({ label: hourLabel(+x.bucket), value: +x.sales })), dow: o.dow.map((x) => ({ label: DOW[+x.bucket], value: +x.sales })),
      };
    }));
  });
  compare() {
    forkJoin({
      a: this.api.get('/kpis', { range: 'custom', from: this.a1, to: this.a2 }), b: this.api.get('/kpis', { range: 'custom', from: this.b1, to: this.b2 }),
    }).subscribe((r: any) => this.cmp.set({ a: r.a.current, b: r.b.current }));
  }
}
