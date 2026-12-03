import { map } from 'rxjs';
import { Component, inject } from '@angular/core';
import { Api } from '../core/api';
import { liveData } from '../core/live';
import { RangeService } from '../core/range';
import { int, money, money0, pct } from '../core/fmt';
import { Bars, Kpi, LineChart, State } from '../ui/ui';
import { RouterLink } from '@angular/router';

@Component({
  standalone: true, imports: [Kpi, Bars, LineChart, State, RouterLink],
  template: `
  <div class="page-head"><div><h1>Returns &amp; refunds</h1><p>{{ rs.label() }} · returns are subtracted from sales, never counted as new sales.</p></div></div>
  <kf-state [loading]="d.loading() && !d.data()" [error]="d.error()">
  @if (d.data(); as v) {
    <div class="note warn"><b>How returns are identified:</b> the POS has no return flag, so a closed invoice with a negative total is treated as a return. @for (l of v.limitations.slice(1); track l) { {{ l }} }</div>
    <div class="grid g-kpi">
      <kf-kpi label="Return invoices" [value]="int(v.return_invoices)"/>
      <kf-kpi label="Units returned" [value]="int(v.units_returned)"/>
      <kf-kpi label="Returned amount" [value]="money(v.returned_amount)" [hint]="money(v.returned_amount_with_tax) + ' incl. tax'"/>
      <kf-kpi label="Refunds paid out" [value]="money(v.refunds_paid)" hint="Negative payments"/>
      <kf-kpi label="Return rate" [value]="pct(v.return_rate_pct)" hint="Returned ÷ sales, before tax"/>
      <kf-kpi label="Return reasons" value="Not recorded" [muted]="true" hint="No reason field in the POS data"/>
      <kf-kpi label="Exchanges" value="Not trackable" [muted]="true" hint="Returns are not linked to a new sale"/>
    </div>
    <div class="card" style="margin-bottom:16px"><h2>Return trend <small>amount by month</small></h2>
      <kf-line-chart [labels]="v.labels" [series]="v.series" [fmt]="money0" label="Return trend"/></div>
    <div class="grid g-2">
      <div class="card"><h2>Most returned products <small>units</small></h2><kf-bars [data]="v.prod" [fmt]="f"/></div>
      <div class="card"><h2>Returns by department <small>units</small></h2><kf-bars [data]="v.dept" [fmt]="f" color="var(--s2)"/></div>
    </div>
    <p class="muted">See the individual return invoices in <a routerLink="/orders">Orders</a> (filter Type → Returns).</p>
  }
  </kf-state>`,
})
export class ReturnsPage {
  private api = inject(Api); rs = inject(RangeService);
  money = money; money0 = money0; int = int; pct = pct; f = (x: number) => int(x);
  d = liveData((p) => this.api.get('/returns', p).pipe(map((r: any) => ({
    ...r, labels: r.trend.map((x: any) => x.period.slice(0, 7)), series: [{ name: 'Returned amount', values: r.trend.map((x: any) => +x.amount) }],
    prod: r.by_product.map((x: any) => ({ label: x.name, value: +x.units_returned, note: x.return_rate != null ? pct(x.return_rate) + ' of units sold' : '' })),
    dept: r.by_department.map((x: any) => ({ label: x.name, value: +x.units_returned })),
  }))));
}
