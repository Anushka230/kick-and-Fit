import { Component, computed, inject } from '@angular/core';
import { forkJoin, map } from 'rxjs';
import { Api } from '../core/api';
import { liveData } from '../core/live';
import { RangeService } from '../core/range';
import { delta, int, money, money0, day } from '../core/fmt';
import { Bars, Donut, Kpi, LineChart, State } from '../ui/ui';

export function granularityFor(p: Record<string, string>): string {
  switch (p['range']) {
    case 'today': case 'yesterday': case 'last7': case 'last30': case 'last90': return 'day';
    case 'thisYear': return 'week';
    case 'custom': {
      const d = (new Date(p['to']).getTime() - new Date(p['from']).getTime()) / 86400000;
      return d <= 100 ? 'day' : d <= 400 ? 'week' : 'month';
    }
    default: return 'month';
  }
}

@Component({
  standalone: true, imports: [Kpi, LineChart, Donut, Bars, State],
  template: `
  <div class="page-head"><div><h1>Overview</h1><p>{{ rs.label() }} · closed POS invoices only. Compared with the previous period of the same length.</p></div></div>
  <kf-state [loading]="d.loading() && !d.data()" [error]="d.error()">
  @if (d.data(); as v) {
    @if (v.k.current; as c) {
      @let p = v.k.previous;
      <div class="grid g-kpi">
        <kf-kpi label="Total revenue" [value]="money(c.gross_sales)" [change]="ch(c.gross_sales, p?.gross_sales)" hint="Gross sales on closed invoices, before discounts, returns and tax"/>
        <kf-kpi label="Net sales" [value]="money(c.net_sales)" [change]="ch(c.net_sales, p?.net_sales)" hint="Sales minus returns, before tax"/>
        <kf-kpi label="Total orders" [value]="int(c.orders)" [change]="ch(c.orders, p?.orders)" hint="Closed sale invoices. Open (unpaid) invoices are not counted"/>
        <kf-kpi label="Average order value" [value]="money(c.avg_order_value)" [change]="ch(c.avg_order_value, p?.avg_order_value)" hint="Sales per order, before tax"/>
        <kf-kpi label="Units sold" [value]="int(c.units_sold)" [change]="ch(c.units_sold, p?.units_sold)" hint="Units on sale lines"/>
        <kf-kpi label="Returns" [value]="money(c.returns_pretax)" [change]="ch(c.returns_pretax, p?.returns_pretax)" [good]="false" [hint]="int(c.return_invoices) + ' return invoices, ' + int(c.units_returned) + ' units. Before tax'"/>
      </div>
      <p class="muted small">Also in this period: discounts {{ money(c.discounts) }} · tax {{ money(c.net_tax) }} · payments received {{ money(c.payments_net) }} · {{ int(c.open_invoices) }} open invoices ({{ money(c.open_invoices_amount) }}, not counted as sales). Profit is not shown because product cost is not in the POS data.</p>
    }
    <div class="grid g-2">
      <div class="card"><h2>Revenue trend <small>before tax</small>
          <span class="seg" role="group" aria-label="Group by">@for (g of grans; track g[0]) { <button [class.on]="gran === g[0]" (click)="setGran(g[0])">{{ g[1] }}</button> }</span></h2>
        <kf-line-chart [labels]="v.labels" [series]="v.trend" [fmt]="money0" label="Sales trend"/></div>
      <div class="card"><h2>Payment mix <small>net by method</small></h2>
        <kf-donut [data]="v.mix" [fmt]="money0" [center]="money0(v.mixTotal)" sub="net received"/></div>
    </div>
    <div class="grid g-2">
      <div class="card"><h2>Sales vs returns <small>before tax</small></h2>
        <kf-line-chart [labels]="v.labels" [series]="v.vsReturns" [fmt]="money0" label="Sales versus returns"/></div>
      <div class="card"><h2>Sales by category <small>sale lines, before tax</small></h2><kf-bars [data]="v.dept" [fmt]="money0"/></div>
    </div>
    <div class="grid g-2">
      <div class="card"><h2>Top-selling products <small>by units</small></h2><kf-bars [data]="v.top" [fmt]="fmtInt" color="var(--s2)"/></div>
      <div class="card"><h2>Inventory movement <small>units out through sales and back through returns</small></h2>
        @if (v.mvLabels.length) { <kf-line-chart [labels]="v.mvLabels" [series]="v.mv" [fmt]="fmtInt" label="Units sold and returned"/> } @else { <p class="muted">No movement in this period.</p> }
        <p class="muted small">Stock received and manual adjustments are not in the POS data, so this shows sales movement only, not stock levels.</p></div>
    </div>
  }
  </kf-state>`,
})
export class OverviewPage {
  private api = inject(Api); rs = inject(RangeService);
  gran = 'auto'; grans = [['auto', 'Auto'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
  setGran(g: string) { this.gran = g; this.d.reload(); }
  money = money; money0 = money0; int = int; fmtInt = (v: number) => int(v);
  ch = (cur: number, prev: number | null | undefined) => delta(+cur, prev);
  d = liveData((p) => {
    const g = this.gran === 'auto' ? granularityFor(p) : this.gran;
    return forkJoin({
      k: this.api.get('/kpis', p), s: this.api.get<any[]>('/sales/series', { ...p, granularity: g }), pay: this.api.get('/payments/summary', p),
      mv: this.api.get('/drill/movement', { ...p, grain: g }),
      dept: this.api.get<any[]>('/sales/by', { ...p, group: 'category', limit: 8 }), top: this.api.get<any[]>('/sales/by', { ...p, group: 'product', sort: 'units', limit: 8 }),
    }).pipe(map((o) => {
      const fmtLabel = (x: string) => (g === 'month' ? x.slice(0, 7) : day(x).replace(/, \d{4}$/, ''));
      const mix = (o.pay.by_type as any[]).map((t) => ({ label: t.pay_type, value: +t.net }));
      return {
        k: o.k, labels: o.s.map((x) => fmtLabel(x.period)),
        trend: [{ name: 'Sales (before tax)', values: o.s.map((x) => +x.sales) }],
        mvLabels: ((o.mv as any).periods ?? []).map((x: any) => fmtLabel(String(x.period))),
        mv: [{ name: 'Units sold', values: ((o.mv as any).periods ?? []).map((x: any) => +x.units_sold) }, { name: 'Units returned', values: ((o.mv as any).periods ?? []).map((x: any) => Math.abs(+x.units_returned)) }],
        vsReturns: [{ name: 'Sales', values: o.s.map((x) => +x.sales) }, { name: 'Returns', values: o.s.map((x) => +x.returns) }],
        mix, mixTotal: mix.reduce((a, b) => a + b.value, 0),
        dept: (o.dept as any[]).map((x) => ({ label: x.name, value: +x.revenue })),
        top: (o.top as any[]).map((x) => ({ label: x.name, value: +x.units_sold })),
      };
    }));
  });
}
