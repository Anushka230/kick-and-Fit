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
  <div class="page-head"><div><h1>Overview</h1><p>{{ rs.label() }} · gross sales, returns, net sales and cash collected, all from closed POS invoices.</p></div></div>
  <kf-state [loading]="d.loading() && !d.data()" [error]="d.error()">
  @if (d.data(); as v) {
    @if (v.k.current; as c) {
      @let p = v.k.previous;
      <div class="grid g-kpi">
        <kf-kpi label="Gross sales" [value]="money(c.gross_sales)" [change]="ch(c.gross_sales, p?.gross_sales)" hint="Before discounts, returns and tax"/>
        <kf-kpi label="Discounts" [value]="money(c.discounts)" [change]="ch(c.discounts, p?.discounts)" [good]="false" hint="Line discounts on sales"/>
        <kf-kpi label="Returns" [value]="money(c.returns_pretax)" [change]="ch(c.returns_pretax, p?.returns_pretax)" [good]="false" [hint]="int(c.return_invoices) + ' return invoices · ' + int(c.units_returned) + ' units'"/>
        <kf-kpi label="Net sales" [value]="money(c.net_sales)" [change]="ch(c.net_sales, p?.net_sales)" hint="Sales − returns, before tax"/>
        <kf-kpi label="Tax" [value]="money(c.net_tax)" [change]="ch(c.net_tax, p?.net_tax)" hint="Charged on sales, less tax refunded"/>
        <kf-kpi label="Payments received" [value]="money(c.payments_net)" [change]="ch(c.payments_net, p?.payments_net)" [hint]="'Cash + card, net of change and refunds'"/>
        <kf-kpi label="Orders" [value]="int(c.orders)" [change]="ch(c.orders, p?.orders)" hint="Closed sale invoices"/>
        <kf-kpi label="Average order value" [value]="money(c.avg_order_value)" [change]="ch(c.avg_order_value, p?.avg_order_value)" hint="Before tax"/>
        <kf-kpi label="Products sold" [value]="int(c.units_sold)" [change]="ch(c.units_sold, p?.units_sold)" hint="Units on sale lines"/>
        <kf-kpi label="Open (unpaid) invoices" [value]="int(c.open_invoices)" [hint]="money(c.open_invoices_amount) + ' — not counted as sales'" [muted]="true"/>
        <kf-kpi label="Inventory value" value="Not available" [hint]="'Needs product cost and reliable stock'" [muted]="true"/>
      </div>
    }
    <div class="grid g-2">
      <div class="card"><h2>Sales trend <small>net of returns excluded · before tax</small></h2>
        <kf-line-chart [labels]="v.labels" [series]="v.trend" [fmt]="money0" label="Sales trend"/></div>
      <div class="card"><h2>Payment mix <small>net by method</small></h2>
        <kf-donut [data]="v.mix" [fmt]="money0" [center]="money0(v.mixTotal)" sub="net received"/></div>
    </div>
    <div class="grid g-2">
      <div class="card"><h2>Sales by department <small>sale lines, before tax</small></h2><kf-bars [data]="v.dept" [fmt]="money0"/></div>
      <div class="card"><h2>Top products <small>by units</small></h2><kf-bars [data]="v.top" [fmt]="fmtInt" color="var(--s2)"/></div>
    </div>
  }
  </kf-state>`,
})
export class OverviewPage {
  private api = inject(Api); rs = inject(RangeService);
  money = money; money0 = money0; int = int; fmtInt = (v: number) => int(v);
  ch = (cur: number, prev: number | null | undefined) => delta(+cur, prev);
  d = liveData((p) => {
    const g = granularityFor(p);
    return forkJoin({
      k: this.api.get('/kpis', p), s: this.api.get<any[]>('/sales/series', { ...p, granularity: g }), pay: this.api.get('/payments/summary', p),
      dept: this.api.get<any[]>('/sales/by', { ...p, group: 'department', limit: 8 }), top: this.api.get<any[]>('/sales/by', { ...p, group: 'product', sort: 'units', limit: 8 }),
    }).pipe(map((o) => {
      const fmtLabel = (x: string) => (g === 'month' ? x.slice(0, 7) : day(x).replace(/, \d{4}$/, ''));
      const mix = (o.pay.by_type as any[]).map((t) => ({ label: t.pay_type, value: +t.net }));
      return {
        k: o.k, labels: o.s.map((x) => fmtLabel(x.period)),
        trend: [{ name: 'Sales (before tax)', values: o.s.map((x) => +x.sales) }],
        mix, mixTotal: mix.reduce((a, b) => a + b.value, 0),
        dept: (o.dept as any[]).map((x) => ({ label: x.name, value: +x.revenue })),
        top: (o.top as any[]).map((x) => ({ label: x.name, value: +x.units_sold })),
      };
    }));
  });
}
