import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import { RangeService } from '../core/range';
import { dt, int, money } from '../core/fmt';
import { Pager, State } from '../ui/ui';

@Component({
  standalone: true, imports: [FormsModule, State, Pager],
  template: `
  <div class="page-head"><div><h1>Orders</h1><p>{{ rs.label() }} · every POS invoice. Open one for its lines, payments and returns.</p></div></div>
  <div class="toolbar">
    <input class="field" placeholder="Invoice number…" [(ngModel)]="q" (keyup.enter)="apply()" aria-label="Search invoice number">
    <select class="field" [(ngModel)]="status" (change)="apply()" aria-label="Status"><option value="">All statuses</option><option value="closed">Closed (paid)</option><option value="open">Open (unpaid)</option></select>
    <select class="field" [(ngModel)]="kind" (change)="apply()" aria-label="Type"><option value="">Sales &amp; returns</option><option value="SALE">Sales</option><option value="RETURN">Returns</option><option value="ZERO">Zero-value</option></select>
    <select class="field" [(ngModel)]="payType" (change)="apply()" aria-label="Payment method"><option value="">Any payment</option><option value="CASH">Cash</option><option value="CARD">Card</option></select>
    <input class="field" type="number" placeholder="Min $" style="width:90px" [(ngModel)]="min" (change)="apply()" aria-label="Minimum total">
    <input class="field" type="number" placeholder="Max $" style="width:90px" [(ngModel)]="max" (change)="apply()" aria-label="Maximum total">
    <button class="btn" (click)="apply()">Search</button>
  </div>
  <div class="note">Customer search is not available: every POS invoice is a walk-in (CustomerId 0). Tax is shown as grand total minus sub-total.</div>
  <div class="card">
    <kf-state [loading]="loading() && !page()" [error]="error()" [empty]="page()?.rows?.length === 0" emptyText="No invoices match these filters.">
    @if (page(); as p) {
      <div class="table-wrap"><table>
        <thead><tr>
          <th class="sortable" (click)="sortBy('id')">Invoice</th><th class="sortable" (click)="sortBy('date')">Date</th><th>Type</th><th>Status</th>
          <th class="num">Items</th><th class="num sortable" (click)="sortBy('subtotal')">Amount</th><th class="num">Discount</th><th class="num">Tax</th>
          <th class="num sortable" (click)="sortBy('total')">Total</th><th>Payment</th><th>Terminal</th></tr></thead>
        <tbody>@for (r of p.rows; track r.invoice_id) {
          <tr class="click" (click)="open(r.invoice_id)" tabindex="0" (keyup.enter)="open(r.invoice_id)">
            <td>{{ r.invoice_id }}</td><td>{{ dt(r.started_at) }}</td>
            <td><span class="pill" [class.bad]="r.kind === 'RETURN'" [class.info]="r.kind === 'SALE'">{{ r.kind === 'RETURN' ? 'Return' : r.kind === 'SALE' ? 'Sale' : 'Zero' }}</span></td>
            <td><span class="pill" [class.good]="r.status.trim() === 'C'" [class.warn]="r.status.trim() === 'O'">{{ r.status.trim() === 'C' ? 'Closed' : 'Open' }}</span></td>
            <td class="num">{{ int(r.units) }}</td><td class="num">{{ money(r.sub_total) }}</td><td class="num">{{ money(r.discount) }}</td><td class="num">{{ money(r.tax_amount) }}</td>
            <td class="num"><b>{{ money(r.grand_total) }}</b></td><td>{{ r.pay_methods || '—' }}</td><td>{{ r.terminal_id }}</td></tr>
        }</tbody></table></div>
      <kf-pager [page]="p.page" [size]="p.size" [total]="p.total" (go)="goto($event)"/>
    }
    </kf-state>
  </div>
  @if (detail(); as o) {
    <div class="drawer-bg" (click)="detail.set(null)"></div>
    <aside class="drawer" role="dialog" aria-label="Invoice detail">
      <div style="display:flex;justify-content:space-between;align-items:center"><h1 style="font-size:24px">Invoice {{ o.invoice.invoice_id }}</h1><button class="btn ghost sm" (click)="detail.set(null)">Close</button></div>
      <p>@if (o.invoice.kind === 'RETURN') { <span class="pill bad">Return / refund</span> } @else if (o.invoice.kind === 'SALE') { <span class="pill info">Sale</span> }
        <span class="pill" [class.good]="o.invoice.status.trim() === 'C'" [class.warn]="o.invoice.status.trim() === 'O'">{{ o.invoice.status.trim() === 'C' ? 'Closed' : 'Open — unpaid' }}</span></p>
      <dl class="dl">
        <dt>Date</dt><dd>{{ dt(o.invoice.started_at) }}</dd><dt>Terminal / cashier</dt><dd>{{ o.invoice.terminal_id }} / {{ o.invoice.user_id }}</dd>
        <dt>Customer</dt><dd>{{ o.invoice.customer_id > 0 ? o.invoice.customer_id : 'Walk-in (not recorded)' }}</dd>
        <dt>Sub-total</dt><dd>{{ money(o.invoice.sub_total) }}</dd><dt>Tax</dt><dd>{{ money(o.invoice.tax_amount) }}</dd><dt>Grand total</dt><dd><b>{{ money(o.invoice.grand_total) }}</b></dd>
        <dt>Tendered / change</dt><dd>{{ money(o.invoice.amt_tendered) }} / {{ money(o.invoice.amt_change) }}</dd>
      </dl>
      <h2>Products</h2>
      <div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Discount</th><th class="num">Line</th></tr></thead>
        <tbody>@for (l of o.lines; track l.line_number) { <tr><td>{{ l.product_name }}<br><small class="muted">{{ l.department || 'No department' }} · item {{ l.item_id }}</small></td>
          <td class="num">{{ l.quantity }}</td><td class="num">{{ money(l.unit_price) }}</td><td class="num">{{ money(l.discount) }}</td><td class="num">{{ money(l.line_amount) }}</td></tr> }
          @if (!o.lines.length) { <tr><td colspan="5" class="muted">No lines recorded for this invoice.</td></tr> }</tbody></table></div>
      <p class="muted">{{ o.sizeColourNote }}</p>
      <h2 style="margin-top:16px">Payments</h2>
      <div class="table-wrap"><table><thead><tr><th>Method</th><th>When</th><th class="num">Paid</th><th class="num">Change</th><th class="num">Net</th></tr></thead>
        <tbody>@for (x of o.payments; track x.payment_id) { <tr><td>{{ x.pay_type }}</td><td>{{ dt(x.created_at) }}</td><td class="num">{{ money(x.pay_amount) }}</td><td class="num">{{ money(x.amt_change) }}</td><td class="num">{{ money(x.net_amount) }}</td></tr> }
          @if (!o.payments.length) { <tr><td colspan="5" class="muted">No payments recorded.</td></tr> }</tbody></table></div>
    </aside>
  }`,
})
export class OrdersPage {
  private api = inject(Api); rs = inject(RangeService);
  money = money; int = int; dt = dt;
  q = ''; status = ''; kind = ''; payType = ''; min: number | null = null; max: number | null = null;
  sort = 'date'; dir = 'desc'; pageNo = 0;
  page = signal<any>(null); loading = signal(true); error = signal<string | null>(null); detail = signal<any>(null);
  constructor() {
    effect(() => { this.rs.params(); this.rs.tick(); if (!this.rs.customReady()) return; untracked(() => { this.pageNo = 0; this.load(); }); });
  }
  apply() { this.pageNo = 0; this.load(); }
  goto(p: number) { this.pageNo = p; this.load(); }
  sortBy(c: string) { this.dir = this.sort === c && this.dir === 'desc' ? 'asc' : 'desc'; this.sort = c; this.apply(); }
  load() {
    this.loading.set(true);
    this.api.get('/orders', { ...this.rs.params(), q: this.q, status: this.status, kind: this.kind, payType: this.payType, min: this.min, max: this.max, sort: this.sort, dir: this.dir, page: this.pageNo, size: 25 })
      .subscribe({ next: (p) => { this.page.set(p); this.loading.set(false); this.error.set(null); }, error: (e) => { this.error.set(errorText(e)); this.loading.set(false); } });
  }
  open(id: number) { this.api.get('/orders/' + id).subscribe((o) => this.detail.set(o)); }
}
