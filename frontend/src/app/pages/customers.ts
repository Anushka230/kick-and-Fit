import { Component, inject } from '@angular/core';
import { Api } from '../core/api';
import { liveData } from '../core/live';
import { int, money } from '../core/fmt';
import { Kpi, State, Unavailable } from '../ui/ui';

@Component({
  standalone: true, imports: [Kpi, State, Unavailable],
  template: `
  <div class="page-head"><div><h1>Customers</h1><p>Unique and repeat customers, spend and retention. Customer data is only shown to the signed-in owner.</p></div></div>
  <kf-state [loading]="d.loading() && !d.data()" [error]="d.error()">
  @if (d.data(); as v) {
    @if (!v.available) {
      <kf-unavailable title="Customer analytics are not possible with this data" [reason]="v.reason" [required]="v.required"/>
      <div class="note">All sales are treated as walk-in sales. Totals elsewhere in the dashboard are unaffected.</div>
    } @else {
      <div class="grid g-kpi"><kf-kpi label="Unique customers" [value]="int(v.unique_customers)"/><kf-kpi label="Repeat customers" [value]="int(v.repeat_customers)"/></div>
      <div class="card"><h2>Top customers</h2><div class="table-wrap"><table><thead><tr><th>Customer</th><th class="num">Orders</th><th class="num">Spend</th><th>Last order</th></tr></thead>
        <tbody>@for (c of v.top; track c.customer_id) { <tr><td>{{ c.customer_id }}</td><td class="num">{{ c.orders }}</td><td class="num">{{ money(c.spend) }}</td><td>{{ c.last_order }}</td></tr> }</tbody></table></div></div>
    }
  }
  </kf-state>`,
})
export class CustomersPage {
  private api = inject(Api); int = int; money = money;
  d = liveData((p) => this.api.get('/customers', p));
}
