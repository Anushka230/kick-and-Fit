import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import { dt, int, money } from '../core/fmt';
import { Kpi, Pager, State } from '../ui/ui';

@Component({
  standalone: true, imports: [FormsModule, Kpi, State, Pager],
  template: `
  <div class="page-head"><div><h1>Customers</h1><p>Loyalty tags for repeat customers. Customers are recorded here and attached to sales from the Orders page.</p></div>
    <button class="btn" (click)="startNew()">Add customer</button></div>
  @if (sum(); as s) {
    <div class="grid g-kpi">
      <kf-kpi label="Customers" [value]="int(s.customers)"/><kf-kpi label="Loyal" [value]="int(s.loyal_customers)"/>
      <kf-kpi label="Repeat" [value]="int(s.repeat_customers)"/><kf-kpi label="New" [value]="int(s.new_customers)"/>
    </div>
    <div class="note">{{ s.rules.text }} {{ int(s.identified_sales) }} of {{ int(s.sales) }} sales ({{ s.identified_share_pct }}%) are linked to a customer.</div>
  }
  <div class="toolbar">
    <input class="field" placeholder="Search name, phone or email…" [(ngModel)]="q" (keyup.enter)="apply()" aria-label="Search customers">
    <select class="field" [(ngModel)]="tag" (change)="apply()" aria-label="Loyalty tag"><option value="">All tags</option><option value="LOYAL">Loyal</option><option value="REPEAT">Repeat</option><option value="NEW">New</option><option value="NONE">No orders yet</option></select>
    <button class="btn" (click)="apply()">Search</button>
  </div>
  <div class="card">
    <kf-state [loading]="loading() && !page()" [error]="error()" [empty]="page()?.rows?.length === 0" emptyText="No customers yet. Add one, then attach them to a sale from the Orders page.">
    @if (page(); as p) {
      <div class="table-wrap"><table>
        <thead><tr><th class="sortable" (click)="sortBy('name')">Customer</th><th>Phone</th><th>Tag</th><th class="num sortable" (click)="sortBy('orders')">Orders</th><th class="num sortable" (click)="sortBy('spend')">Spend</th><th class="sortable" (click)="sortBy('last')">Last order</th></tr></thead>
        <tbody>@for (c of p.rows; track c.id) {
          <tr class="click" (click)="open(c.id)" tabindex="0" (keyup.enter)="open(c.id)"><td>{{ c.name }}</td><td>{{ c.phone }}</td>
            <td><span class="pill" [class.good]="c.tag === 'LOYAL'" [class.info]="c.tag === 'REPEAT'" [class.warn]="c.tag === 'NEW'">{{ c.tag === 'NONE' ? 'No orders' : c.tag }}</span></td>
            <td class="num">{{ int(c.orders) }}</td><td class="num">{{ money(c.spend) }}</td><td>{{ c.last_order ? dt(c.last_order) : '—' }}</td></tr>
        }</tbody></table></div>
      <kf-pager [page]="p.page" [size]="p.size" [total]="p.total" (go)="goto($event)"/>
    }
    </kf-state>
  </div>
  @if (form(); as f) {
    <div class="drawer-bg" (click)="close()"></div>
    <aside class="drawer" role="dialog" aria-label="Customer">
      <div style="display:flex;justify-content:space-between;align-items:center"><h1 style="font-size:24px">{{ f.id ? 'Customer' : 'New customer' }}</h1><button class="btn ghost sm" (click)="close()">Close</button></div>
      @if (f.id) { <p><span class="pill" [class.good]="f.tag === 'LOYAL'" [class.info]="f.tag === 'REPEAT'" [class.warn]="f.tag === 'NEW'">{{ f.tag === 'NONE' ? 'No orders' : f.tag }}</span>
        {{ int(f.orders) }} order(s) · {{ money(f.spend) }} lifetime</p> }
      <div class="toolbar" style="flex-direction:column;align-items:stretch">
        <input class="field" placeholder="Name" [(ngModel)]="f.name" aria-label="Name" maxlength="100">
        <input class="field" placeholder="Phone (7-15 digits)" [(ngModel)]="f.phone" aria-label="Phone">
        <input class="field" placeholder="Email (optional)" [(ngModel)]="f.email" aria-label="Email">
        <input class="field" placeholder="Notes (optional)" [(ngModel)]="f.notes" aria-label="Notes" maxlength="500">
      </div>
      @if (msg()) { <p style="color:var(--bad)">{{ msg() }}</p> }
      <p><button class="btn" (click)="save()">Save</button>
        @if (f.id) { <button class="btn ghost" (click)="remove()">{{ confirmDel() ? 'Click again to delete' : 'Delete' }}</button> }</p>
      @if (f.purchases; as h) {
        <h2>Purchase history</h2>
        <div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Type</th><th class="num">Items</th><th class="num">Total</th></tr></thead>
          <tbody>@for (r of h.rows; track r.invoice_id) { <tr><td>{{ r.invoice_id }}</td><td>{{ dt(r.started_at) }}</td><td>{{ r.kind === 'RETURN' ? 'Return' : r.kind === 'SALE' ? 'Sale' : 'Zero' }}{{ r.status.trim() === 'O' ? ' (open)' : '' }}</td>
            <td class="num">{{ int(r.units) }}</td><td class="num">{{ money(r.grand_total) }}</td></tr> }
            @if (!h.rows.length) { <tr><td colspan="5" class="muted">No sales attached yet. Open an invoice on the Orders page and attach this customer.</td></tr> }</tbody></table></div>
      }
    </aside>
  }`,
})
export class CustomersPage {
  private api = inject(Api); int = int; money = money; dt = dt;
  q = ''; tag = ''; sort = 'last'; dir = 'desc'; pageNo = 0;
  page = signal<any>(null); sum = signal<any>(null); loading = signal(true); error = signal<string | null>(null);
  form = signal<any>(null); msg = signal(''); confirmDel = signal(false);
  constructor() { this.load(); }
  apply() { this.pageNo = 0; this.load(); }
  goto(p: number) { this.pageNo = p; this.load(); }
  sortBy(c: string) { this.dir = this.sort === c && this.dir === 'desc' ? 'asc' : 'desc'; this.sort = c; this.apply(); }
  load() {
    this.loading.set(true);
    this.api.get('/customers/summary').subscribe((s) => this.sum.set(s));
    this.api.get('/customers', { q: this.q, tag: this.tag, sort: this.sort, dir: this.dir, page: this.pageNo, size: 25 })
      .subscribe({ next: (p) => { this.page.set(p); this.loading.set(false); this.error.set(null); }, error: (e) => { this.error.set(errorText(e)); this.loading.set(false); } });
  }
  startNew() { this.msg.set(''); this.confirmDel.set(false); this.form.set({ name: '', phone: '', email: '', notes: '' }); }
  open(id: number) { this.msg.set(''); this.confirmDel.set(false); this.api.get('/customers/' + id, { size: 50 }).subscribe((c) => this.form.set(c)); }
  close() { this.form.set(null); }
  save() {
    const f = this.form(); const body = { name: f.name, phone: f.phone, email: f.email || null, notes: f.notes || null };
    const req = f.id ? this.api.put('/customers/' + f.id, body) : this.api.post('/customers', body);
    req.subscribe({ next: (c: any) => { this.load(); this.open(c.id); }, error: (e) => this.msg.set(errorText(e)) });
  }
  remove() {
    if (!this.confirmDel()) { this.confirmDel.set(true); return; }
    this.api.delete('/customers/' + this.form().id).subscribe({ next: () => { this.close(); this.load(); }, error: (e) => this.msg.set(errorText(e)) });
  }
}
