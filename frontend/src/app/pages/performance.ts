import { Component, inject, signal } from '@angular/core';
import { forkJoin, map } from 'rxjs';
import { Api } from '../core/api';
import { liveData } from '../core/live';
import { RangeService } from '../core/range';
import { int, money, money0, pct } from '../core/fmt';
import { Bars, LineChart, State } from '../ui/ui';

@Component({
  standalone: true, imports: [Bars, LineChart, State],
  template: `
  <div class="page-head"><div><h1>Product performance</h1><p>{{ rs.label() }} · revenue is sale-line value before tax; returns are shown separately, never as sales.</p></div></div>
  <kf-state [loading]="d.loading() && !d.data()" [error]="d.error()">
  @if (d.data(); as v) {
    <div class="grid g-2">
      <div class="card"><h2>Best sellers <small>revenue</small></h2><kf-bars [data]="v.best" [fmt]="money0"/></div>
      <div class="card"><h2>Lowest sellers <small>units, products with at least one sale</small></h2><kf-bars [data]="v.worst" [fmt]="fmtInt" color="var(--s2)"/></div>
    </div>
    <div class="grid g-2">
      <div class="card"><h2>Revenue by department</h2><kf-bars [data]="v.dept" [fmt]="money0"/></div>
      <div class="card"><h2>Revenue by category <small>POS category (TypeGID)</small></h2><kf-bars [data]="v.cat" [fmt]="money0" color="var(--s3)"/></div>
    </div>
    <div class="card"><h2>Product detail</h2>
      <div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Units sold</th><th class="num">Revenue</th><th class="num">Orders</th><th class="num">Units returned</th><th class="num">Return rate</th><th></th></tr></thead>
        <tbody>@for (r of v.table; track r.id) { <tr><td>{{ r.name }}</td><td class="num">{{ int(r.units_sold) }}</td><td class="num">{{ money(r.revenue) }}</td><td class="num">{{ int(r.orders) }}</td>
          <td class="num">{{ int(r.units_returned) }}</td><td class="num">{{ pct(r.return_rate) }}</td><td><button class="btn ghost sm" (click)="trend(r)">Trend</button></td></tr> }</tbody></table></div>
    </div>
    @if (t(); as tr) {
      <div class="card" style="margin-top:16px"><h2>{{ tr.name }} — monthly units <small>all time</small></h2><kf-line-chart [labels]="tr.labels" [series]="tr.series" [fmt]="fmtInt" label="Product trend"/></div>
    }
    <div class="note warn">Margin and profitability are not calculated: product cost is zero in the item master and on nearly every sale line. Brand-wise, size-wise and colour-wise revenue are unavailable for the same reason (brand, size and colour are not set in the POS).</div>
  }
  </kf-state>`,
})
export class PerformancePage {
  private api = inject(Api); rs = inject(RangeService);
  money = money; money0 = money0; int = int; pct = pct; fmtInt = (v: number) => int(v);
  t = signal<any>(null);
  d = liveData((p) => forkJoin({
    best: this.api.get<any[]>('/sales/by', { ...p, group: 'product', sort: 'revenue', limit: 10 }),
    worst: this.api.get<any[]>('/sales/by', { ...p, group: 'product', sort: 'units', dir: 'asc', limit: 300 }),
    dept: this.api.get<any[]>('/sales/by', { ...p, group: 'department', limit: 10 }),
    cat: this.api.get<any[]>('/sales/by', { ...p, group: 'category', limit: 10 }),
    table: this.api.get<any[]>('/sales/by', { ...p, group: 'product', sort: 'revenue', limit: 100 }),
  }).pipe(map((o) => ({
    best: o.best.map((x) => ({ label: x.name, value: +x.revenue })),
    worst: o.worst.filter((x) => +x.units_sold > 0).slice(0, 10).map((x) => ({ label: x.name, value: +x.units_sold })),
    dept: o.dept.map((x) => ({ label: x.name, value: +x.revenue })), cat: o.cat.map((x) => ({ label: x.name, value: +x.revenue })), table: o.table,
  }))));
  trend(r: any) {
    this.api.get<any[]>('/products/' + encodeURIComponent(r.id) + '/trend', { range: 'all', granularity: 'month' })
      .subscribe((rows) => this.t.set({ name: r.name, labels: rows.map((x) => x.period.slice(0, 7)), series: [{ name: 'Units sold', values: rows.map((x) => +x.units) }] }));
  }
}
