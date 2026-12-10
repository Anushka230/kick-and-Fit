import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { map } from 'rxjs';
import { Api, errorText } from '../core/api';
import { liveData } from '../core/live';
import { RangeService } from '../core/range';
import { day, dt, int, money, money0 } from '../core/fmt';
import { Donut, Kpi, LineChart, State } from '../ui/ui';
import { Col, DataTable, TableQuery } from '../ui/table';

@Component({
  standalone: true, imports: [FormsModule, Kpi, Donut, LineChart, State, DataTable],
  template: `
  <div class="page-head"><div><h1>Payments</h1><p>{{ rs.label() }} · net amounts: paid minus change given. Refunds are negative payments.</p></div></div>
  <kf-state [loading]="d.loading() && !d.data()" [error]="d.error()">
  @if (d.data(); as v) {
    <div class="grid g-kpi">
      @for (t of v.by_type; track t.pay_type) { <kf-kpi [label]="t.pay_type === 'CASH' ? 'Cash' : t.pay_type === 'CARD' ? 'Card' : t.pay_type" [value]="money(t.net)" [hint]="int(t.payments) + ' payments · ' + money(t.change_given) + ' change given'"/> }
      <kf-kpi label="Refunds paid" [value]="money(v.refunded)" [hint]="'Negative payments on return invoices'"/>
      <kf-kpi label="Split-payment invoices" [value]="int(v.split_invoices)" hint="Paid with more than one payment"/>
      <kf-kpi label="Voided payments" [value]="int(v.voided_payments)" hint="The POS exports no void flag" [muted]="true"/>
    </div>
    <div class="grid g-2">
      <div class="card"><h2>Payment trend <small>net by day or month</small></h2><kf-line-chart [labels]="v.labels" [series]="v.trend" [fmt]="money0" label="Payment trend"/></div>
      <div class="card"><h2>Method share</h2><kf-donut [data]="v.mix" [fmt]="money0" [center]="money0(v.total)" sub="net received"/></div>
    </div>
    <div class="note">{{ v.void_note }} {{ v.online_note }} @if (+v.unlinked.n > 0) { {{ v.unlinked.n }} payment(s) in this period belong to invoices missing from the data and are excluded from these totals. }</div>
  }
  </kf-state>
  <div class="card"><h2>Payment transactions</h2>
    <kf-table #t [columns]="cols" [rows]="page()?.rows ?? []" [total]="page()?.total ?? 0" [loading]="loading()" [error]="error()" rowKey="payment_id"
      [searchable]="false" defaultSort="" exportName="payments.csv" (query)="onQuery($event)">
      <ng-container filters><select class="field" [(ngModel)]="type" (change)="t.go(0)" aria-label="Method"><option value="">All methods</option><option value="CASH">Cash</option><option value="CARD">Card</option></select></ng-container>
    </kf-table>
  </div>`,
})
export class PaymentsPage {
  private api = inject(Api); rs = inject(RangeService);
  money = money; money0 = money0; int = int; dt = dt;
  type = ''; tq = signal<TableQuery | null>(null); page = signal<any>(null); loading = signal(true); error = signal<string | null>(null);
  d = liveData((p) => this.api.get('/payments/summary', p).pipe(map((s: any) => {
    const dates: string[] = [...new Set<string>(s.trend.map((x: any) => x.date))];
    const monthly = dates.length > 120;
    const key = (x: string) => (monthly ? x.slice(0, 7) : x);
    const labels = [...new Set(dates.map(key))];
    const types: string[] = [...new Set<string>(s.by_type.map((t: any) => t.pay_type))];
    const trend = types.map((t) => ({ name: t, values: labels.map((l) => s.trend.filter((x: any) => x.pay_type === t && key(x.date) === l).reduce((a: number, x: any) => a + +x.net, 0)) }));
    const mix = s.by_type.map((t: any) => ({ label: t.pay_type, value: +t.net }));
    return { ...s, labels: labels.map((l) => (monthly ? l : day(l).replace(/, \d{4}$/, ''))), trend, mix, total: mix.reduce((a: number, b: any) => a + b.value, 0),
      refunded: s.by_type.reduce((a: number, t: any) => a + +t.refunded, 0) };
  })));
  cols: Col[] = [
    { key: 'payment_id', label: 'Payment', sort: false }, { key: 'invoice_id', label: 'Invoice', sort: false, text: (r) => r.invoice_id + (r.linked ? '' : ' (not in data)') },
    { key: 'created_at', label: 'When', sort: false, text: (r) => dt(r.created_at) }, { key: 'pay_type', label: 'Method', sort: false },
    { key: 'pay_amount', label: 'Paid', num: true, sort: false, text: (r) => money(r.pay_amount) }, { key: 'amt_change', label: 'Change', num: true, sort: false, text: (r) => money(r.amt_change) },
    { key: 'net_amount', label: 'Net', num: true, sort: false, strong: true, text: (r) => money(r.net_amount) },
  ];
  constructor() { effect(() => { this.rs.params(); this.rs.tick(); if (!this.rs.customReady()) return; untracked(() => this.load()); }); }
  onQuery(q: TableQuery) { this.tq.set(q); this.load(); }
  load() {
    const q = this.tq(); if (!q) return;
    this.loading.set(true);
    this.api.get('/payments', { ...this.rs.params(), type: this.type, page: q.page, size: q.size })
      .subscribe({ next: (p) => { this.page.set(p); this.loading.set(false); this.error.set(null); }, error: (e) => { this.error.set(errorText(e)); this.loading.set(false); } });
  }
}
