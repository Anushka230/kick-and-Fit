import { Component, inject, signal } from '@angular/core';
import { forkJoin, map } from 'rxjs';
import { Api } from '../core/api';
import { liveData } from '../core/live';
import { RangeService } from '../core/range';
import { int, money, money0, pct } from '../core/fmt';
import { Bars, LineChart, State } from '../ui/ui';
import { Col, DataTable } from '../ui/table';

@Component({
  standalone: true, imports: [Bars, LineChart, State, DataTable],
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
      <kf-table [columns]="cols" [rows]="v.table" rowKey="id" searchPlaceholder="Search products…" exportName="product-performance.csv" defaultSort="revenue" [clickable]="true" (rowClick)="trend($event)"/>
      <p class="muted small">Click a row to see its monthly units.</p>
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
  cols: Col[] = [
    { key: 'name', label: 'Product', strong: true }, { key: 'units_sold', label: 'Units sold', num: true, value: (r) => +r.units_sold, text: (r) => int(r.units_sold) },
    { key: 'revenue', label: 'Revenue', num: true, value: (r) => +r.revenue, text: (r) => money(r.revenue) }, { key: 'orders', label: 'Orders', num: true, value: (r) => +r.orders, text: (r) => int(r.orders) },
    { key: 'units_returned', label: 'Units returned', num: true, value: (r) => +r.units_returned, text: (r) => int(r.units_returned) },
    { key: 'return_rate', label: 'Return rate', num: true, value: (r) => (r.return_rate == null ? null : +r.return_rate), text: (r) => pct(r.return_rate) },
  ];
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
