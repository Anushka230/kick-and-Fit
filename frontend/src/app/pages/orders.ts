import { Component, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { Api, errorText } from '../core/api';
import { RangeService } from '../core/range';
import { dt, int, money } from '../core/fmt';
import { Drawer } from '../ui/kit';
import { Col, DataTable, TableQuery, download, toCsv } from '../ui/table';

@Component({
  standalone: true, imports: [FormsModule, DataTable, Drawer],
  template: `
  <div class="page-head"><div><h1>Orders</h1><p>{{ rs.label() }} · every POS invoice. Open one for its lines, payments and returns.</p></div></div>
  <div class="note">The POS records every sale as a walk-in. Attach a customer from an invoice to build loyalty tags (see Customers). Tax is shown as grand total minus sub-total.</div>
  <div class="card">
    <kf-table #t [columns]="cols" [rows]="page()?.rows ?? []" [total]="page()?.total ?? 0" [loading]="loading()" [error]="error()" rowKey="invoice_id" [clickable]="true"
      searchPlaceholder="Invoice number…" defaultSort="date" defaultDir="desc" exportName="orders.csv" [serverExport]="true" emptyText="No invoices match these filters."
      (query)="onQuery($event)" (rowClick)="open($event.invoice_id)" (exportAll)="exportAll()">
      <ng-container filters>
        <select class="field" [(ngModel)]="status" (change)="t.go(0)" aria-label="Status"><option value="">All statuses</option><option value="closed">Closed (paid)</option><option value="open">Open (unpaid)</option></select>
        <select class="field" [(ngModel)]="kind" (change)="t.go(0)" aria-label="Type"><option value="">Sales &amp; returns</option><option value="SALE">Sales</option><option value="RETURN">Returns</option><option value="ZERO">Zero-value</option></select>
        <select class="field" [(ngModel)]="payType" (change)="t.go(0)" aria-label="Payment method"><option value="">Any payment</option><option value="CASH">Cash</option><option value="CARD">Card</option></select>
        <input class="field" type="number" placeholder="Min $" style="width:90px" [(ngModel)]="min" (change)="t.go(0)" aria-label="Minimum total">
        <input class="field" type="number" placeholder="Max $" style="width:90px" [(ngModel)]="max" (change)="t.go(0)" aria-label="Maximum total">
      </ng-container>
    </kf-table>
  </div>
  <kf-drawer [open]="!!detail()" title="Invoice" (closed)="detail.set(null)">
    @if (detail(); as o) {
      <h2>Invoice {{ o.invoice.invoice_id }}</h2>
      <p>@if (o.invoice.kind === 'RETURN') { <span class="pill bad">Return / refund</span> } @else if (o.invoice.kind === 'SALE') { <span class="pill info">Sale</span> }
        <span class="pill" [class.good]="o.invoice.status.trim() === 'C'" [class.warn]="o.invoice.status.trim() === 'O'">{{ o.invoice.status.trim() === 'C' ? 'Closed' : 'Open — unpaid' }}</span></p>
      <dl class="dl">
        <dt>Date</dt><dd>{{ dt(o.invoice.started_at) }}</dd><dt>Terminal / cashier</dt><dd>{{ o.invoice.terminal_id }} / {{ o.invoice.user_id }}</dd>
        <dt>Sub-total</dt><dd>{{ money(o.invoice.sub_total) }}</dd><dt>Tax</dt><dd>{{ money(o.invoice.tax_amount) }}</dd><dt>Grand total</dt><dd><b>{{ money(o.invoice.grand_total) }}</b></dd>
        <dt>Tendered / change</dt><dd>{{ money(o.invoice.amt_tendered) }} / {{ money(o.invoice.amt_change) }}</dd>
      </dl>
      <h2>Customer</h2>
      @if (o.customer; as c) {
        <p><b>{{ c.name }}</b> · {{ c.phone }} <span class="pill" [class.good]="c.tag === 'LOYAL'" [class.info]="c.tag === 'REPEAT'">{{ c.tag }}</span>
          <br><small class="muted">{{ c.orders }} order(s) · {{ money(c.spend) }} lifetime</small></p>
        <button class="btn ghost sm" (click)="attach(null)">Detach customer</button>
      } @else {
        <p class="muted">Walk-in (no customer attached).</p>
        <div class="toolbar"><input class="field" placeholder="Search name or phone…" [(ngModel)]="cq" (input)="find()" aria-label="Find customer"></div>
        @for (c of matches(); track c.id) { <div><button class="btn ghost sm" (click)="attach(c.id)">Attach {{ c.name }} ({{ c.phone }}) · {{ c.tag }}</button></div> }
        @if (cq.trim().length >= 3 && !matches().length) {
          <div class="toolbar"><input class="field" placeholder="New customer name" [(ngModel)]="nn" aria-label="New customer name">
          <input class="field" placeholder="Phone" [(ngModel)]="np" aria-label="New customer phone"><button class="btn sm" (click)="createAttach()">Add and attach</button></div>
        }
        @if (cerr()) { <p class="muted" style="color:var(--bad)">{{ cerr() }}</p> }
      }
      <h2 style="margin-top:16px">Products</h2>
      <div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Discount</th><th class="num">Line</th></tr></thead>
        <tbody>@for (l of o.lines; track l.line_number) { <tr><td>{{ l.product_name }}<br><small class="muted">{{ l.department || 'No department' }} · item {{ l.item_id }}</small></td>
          <td class="num">{{ l.quantity }}</td><td class="num">{{ money(l.unit_price) }}</td><td class="num">{{ money(l.discount) }}</td><td class="num">{{ money(l.line_amount) }}</td></tr> }
          @if (!o.lines.length) { <tr><td colspan="5" class="muted">No lines recorded for this invoice.</td></tr> }</tbody></table></div>
      <p class="muted">{{ o.sizeColourNote }}</p>
      <h2 style="margin-top:16px">Payments</h2>
      <div class="table-wrap"><table><thead><tr><th>Method</th><th>When</th><th class="num">Paid</th><th class="num">Change</th><th class="num">Net</th></tr></thead>
        <tbody>@for (x of o.payments; track x.payment_id) { <tr><td>{{ x.pay_type }}</td><td>{{ dt(x.created_at) }}</td><td class="num">{{ money(x.pay_amount) }}</td><td class="num">{{ money(x.amt_change) }}</td><td class="num">{{ money(x.net_amount) }}</td></tr> }
          @if (!o.payments.length) { <tr><td colspan="5" class="muted">No payments recorded.</td></tr> }</tbody></table></div>
    }
  </kf-drawer>`,
})
export class OrdersPage {
  private api = inject(Api); rs = inject(RangeService);
  money = money; int = int; dt = dt;
  status = ''; kind = ''; payType = ''; min: number | null = null; max: number | null = null;
  tq = signal<TableQuery | null>(null); table = viewChild(DataTable);
  page = signal<any>(null); loading = signal(true); error = signal<string | null>(null); detail = signal<any>(null);
  cols: Col[] = [
    { key: 'invoice_id', label: 'Invoice', sort: 'id' }, { key: 'started_at', label: 'Date', sort: 'date', text: (r) => dt(r.started_at) },
    { key: 'kind', label: 'Type', sort: false, badge: (r) => ({ text: r.kind === 'RETURN' ? 'Return' : r.kind === 'SALE' ? 'Sale' : 'Zero', tone: r.kind === 'RETURN' ? 'bad' : 'info' }) },
    { key: 'status', label: 'Status', sort: false, badge: (r) => ({ text: r.status.trim() === 'C' ? 'Closed' : 'Open', tone: r.status.trim() === 'C' ? 'good' : 'warn' }) },
    { key: 'units', label: 'Items', num: true, sort: false, text: (r) => int(r.units) }, { key: 'sub_total', label: 'Amount', num: true, sort: 'subtotal', text: (r) => money(r.sub_total) },
    { key: 'discount', label: 'Discount', num: true, sort: false, hidden: true, text: (r) => money(r.discount) }, { key: 'tax_amount', label: 'Tax', num: true, sort: false, hidden: true, text: (r) => money(r.tax_amount) },
    { key: 'grand_total', label: 'Total', num: true, sort: 'total', strong: true, text: (r) => money(r.grand_total) },
    { key: 'pay_methods', label: 'Payment', sort: false, text: (r) => r.pay_methods || '—' }, { key: 'customer_name', label: 'Customer', sort: false, text: (r) => r.customer_name || '—' },
  ];
  constructor() {
    effect(() => { this.rs.params(); this.rs.tick(); if (!this.rs.customReady()) return; untracked(() => { if (this.tq()) this.table()?.go(0); }); });
  }
  onQuery(q: TableQuery) { this.tq.set(q); this.load(); }
  private params(extra: Record<string, any> = {}) {
    const q = this.tq()!;
    return { ...this.rs.params(), q: q.q, status: this.status, kind: this.kind, payType: this.payType, min: this.min, max: this.max, sort: q.sort, dir: q.dir, page: q.page, size: q.size, ...extra };
  }
  load() {
    if (!this.tq() || !this.rs.customReady()) return;
    this.loading.set(true);
    this.api.get('/orders', this.params()).subscribe({ next: (p) => { this.page.set(p); this.loading.set(false); this.error.set(null); }, error: (e) => { this.error.set(errorText(e)); this.loading.set(false); } });
  }
  /** exports every invoice that matches the filters (up to 5,000), not just this page */
  async exportAll() {
    try {
      const rows: any[] = [];
      for (let pg = 0; pg < 25; pg++) {
        const r: any = await firstValueFrom(this.api.get('/orders', this.params({ page: pg, size: 200 })));
        rows.push(...r.rows); if (rows.length >= r.total) break;
      }
      download('orders.csv', toCsv(rows, this.cols));
    } catch (e) { this.error.set(errorText(e)); }
  }

  cq = ''; nn = ''; np = ''; matches = signal<any[]>([]); cerr = signal('');
  open(id: number) { this.cq = ''; this.nn = ''; this.np = ''; this.matches.set([]); this.cerr.set(''); this.api.get('/orders/' + id).subscribe((o) => this.detail.set(o)); }
  find() {
    if (this.cq.trim().length < 3) { this.matches.set([]); return; }
    this.api.get('/customers', { q: this.cq.trim(), size: 5 }).subscribe((r) => this.matches.set(r.rows));
  }
  attach(customerId: number | null) {
    const id = this.detail().invoice.invoice_id;
    this.api.post('/customers/attach', { invoiceId: id, customerId }).subscribe({ next: () => { this.open(id); this.load(); }, error: (e) => this.cerr.set(errorText(e)) });
  }
  createAttach() {
    this.api.post('/customers', { name: this.nn, phone: this.np || this.cq }).subscribe({ next: (c: any) => this.attach(c.id), error: (e) => this.cerr.set(errorText(e)) });
  }
}
