import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import { dt, int, money } from '../core/fmt';
import { Kpi } from '../ui/ui';
import { Badge, Confirm, Drawer, Field, Toast } from '../ui/kit';
import { Col, DataTable, TableQuery, Tone, download, toCsv } from '../ui/table';

@Component({
  standalone: true, imports: [FormsModule, Kpi, DataTable, Drawer, Field, Badge],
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
  <div class="card">
    <kf-table #t [columns]="cols" [rows]="page()?.rows ?? []" [total]="page()?.total ?? 0" [loading]="loading()" [error]="error()" rowKey="id" [clickable]="true"
      searchPlaceholder="Search name, phone or email…" defaultSort="last" defaultDir="desc" exportName="customers.csv" [serverExport]="true"
      emptyText="No customers yet. Add one, then attach them to a sale from the Orders page." (query)="onQuery($event)" (rowClick)="open($event.id)" (exportAll)="exportAll()">
      <ng-container filters>
        <select class="field" [(ngModel)]="tag" (change)="t.go(0)" aria-label="Loyalty tag"><option value="">All tags</option><option value="LOYAL">Loyal</option><option value="REPEAT">Repeat</option><option value="NEW">New</option><option value="NONE">No orders yet</option></select>
      </ng-container>
    </kf-table>
  </div>
  <kf-drawer [open]="!!form()" [title]="form()?.id ? 'Customer' : 'New customer'" (closed)="close()">
    @if (form(); as f) {
      @if (f.id) { <p><kf-badge [tone]="tagTone(f.tag)">{{ f.tag === 'NONE' ? 'No orders' : f.tag }}</kf-badge> {{ int(f.orders) }} order(s) · {{ money(f.spend) }} lifetime</p> }
      <div class="form-grid" style="grid-template-columns:1fr">
        <kf-field label="Name" [required]="true" [error]="errs().name"><input [(ngModel)]="f.name" maxlength="100" aria-label="Name"></kf-field>
        <kf-field label="Phone" hint="7-15 digits" [required]="true" [error]="errs().phone"><input [(ngModel)]="f.phone" aria-label="Phone"></kf-field>
        <kf-field label="Email" hint="optional" [error]="errs().email"><input [(ngModel)]="f.email" aria-label="Email"></kf-field>
        <kf-field label="Notes" hint="optional"><input [(ngModel)]="f.notes" maxlength="500" aria-label="Notes"></kf-field>
      </div>
      @if (msg()) { <p style="color:var(--bad)" role="alert">{{ msg() }}</p> }
      <div class="actions"><button class="btn" [disabled]="saving()" (click)="save()">{{ saving() ? 'Saving…' : 'Save' }}</button>
        @if (f.id) { <button class="btn ghost" [disabled]="saving()" (click)="remove()">Delete</button> }</div>
      @if (f.purchases; as h) {
        <h2>Purchase history</h2>
        <div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Type</th><th class="num">Items</th><th class="num">Total</th></tr></thead>
          <tbody>@for (r of h.rows; track r.invoice_id) { <tr><td>{{ r.invoice_id }}</td><td>{{ dt(r.started_at) }}</td><td>{{ r.kind === 'RETURN' ? 'Return' : r.kind === 'SALE' ? 'Sale' : 'Zero' }}{{ r.status.trim() === 'O' ? ' (open)' : '' }}</td>
            <td class="num">{{ int(r.units) }}</td><td class="num">{{ money(r.grand_total) }}</td></tr> }
            @if (!h.rows.length) { <tr><td colspan="5" class="muted">No sales attached yet. Open an invoice on the Orders page and attach this customer.</td></tr> }</tbody></table></div>
      }
    }
  </kf-drawer>`,
})
export class CustomersPage {
  private api = inject(Api); private confirm = inject(Confirm); private toast = inject(Toast);
  int = int; money = money; dt = dt;
  tag = ''; tq = signal<TableQuery | null>(null); table = viewChild(DataTable);
  page = signal<any>(null); sum = signal<any>(null); loading = signal(true); error = signal<string | null>(null);
  form = signal<any>(null); msg = signal(''); saving = signal(false);
  cols: Col[] = [
    { key: 'name', label: 'Customer', sort: 'name', strong: true }, { key: 'phone', label: 'Phone', sort: false },
    { key: 'tag', label: 'Tag', sort: false, badge: (r) => ({ text: r.tag === 'NONE' ? 'No orders' : r.tag, tone: this.tagTone(r.tag) }) },
    { key: 'orders', label: 'Orders', num: true, sort: 'orders', text: (r) => int(r.orders) }, { key: 'spend', label: 'Spend', num: true, sort: 'spend', text: (r) => money(r.spend) },
    { key: 'last_order', label: 'Last order', sort: 'last', text: (r) => (r.last_order ? dt(r.last_order) : '—') },
  ];
  tagTone = (t: string): Tone => (t === 'LOYAL' ? 'good' : t === 'REPEAT' ? 'info' : t === 'NEW' ? 'warn' : 'neutral');
  errs = computed(() => {
    const f = this.form(); if (!f || !this.saving() && !this.tried()) return {} as Record<string, string>;
    const e: Record<string, string> = {};
    if (!f.name?.trim()) e['name'] = 'Name is required.';
    if (!/^\+?[0-9 ()-]{7,20}$/.test(f.phone ?? '') || (f.phone ?? '').replace(/\D/g, '').length < 7 || (f.phone ?? '').replace(/\D/g, '').length > 15) e['phone'] = 'Enter 7-15 digits.';
    if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) e['email'] = 'That email does not look right.';
    return e;
  });
  tried = signal(false);
  constructor() { this.api.get('/customers/summary').subscribe((s) => this.sum.set(s)); }
  onQuery(q: TableQuery) { this.tq.set(q); this.load(); }
  load() {
    const q = this.tq(); if (!q) return;
    this.loading.set(true);
    this.api.get('/customers/summary').subscribe((s) => this.sum.set(s));
    this.api.get('/customers', { q: q.q, tag: this.tag, sort: q.sort, dir: q.dir, page: q.page, size: q.size })
      .subscribe({ next: (p) => { this.page.set(p); this.loading.set(false); this.error.set(null); }, error: (e) => { this.error.set(errorText(e)); this.loading.set(false); } });
  }
  async exportAll() {
    try {
      const q = this.tq()!; const rows: any[] = [];
      for (let pg = 0; pg < 50; pg++) { const r: any = await firstValueFrom(this.api.get('/customers', { q: q.q, tag: this.tag, sort: q.sort, dir: q.dir, page: pg, size: 100 })); rows.push(...r.rows); if (rows.length >= r.total) break; }
      download('customers.csv', toCsv(rows, this.cols));
    } catch (e) { this.error.set(errorText(e)); }
  }
  startNew() { this.msg.set(''); this.tried.set(false); this.form.set({ name: '', phone: '', email: '', notes: '' }); }
  open(id: number) { this.msg.set(''); this.tried.set(false); this.api.get('/customers/' + id, { size: 50 }).subscribe((c) => this.form.set(c)); }
  close() { this.form.set(null); }
  save() {
    if (this.saving()) return;
    this.tried.set(true);
    if (Object.keys(this.errs()).length) return;
    const f = this.form(); const body = { name: f.name.trim(), phone: f.phone, email: f.email || null, notes: f.notes || null };
    this.saving.set(true); this.msg.set('');
    (f.id ? this.api.put('/customers/' + f.id, body) : this.api.post('/customers', body)).subscribe({
      next: (c: any) => { this.saving.set(false); this.toast.ok('Customer saved.'); this.table()?.refresh(); this.open(c.id); },
      error: (e) => { this.saving.set(false); this.msg.set(errorText(e)); } });
  }
  async remove() {
    const f = this.form();
    if (!(await this.confirm.ask({ title: 'Delete customer?', message: `${f.name} will be removed. Their past sales stay in Orders as walk-in sales.`, confirmLabel: 'Delete', danger: true }))) return;
    this.saving.set(true);
    this.api.delete('/customers/' + f.id).subscribe({
      next: () => { this.saving.set(false); this.toast.ok('Customer deleted.'); this.close(); this.table()?.refresh(); },
      error: (e) => { this.saving.set(false); this.msg.set(errorText(e)); } });
  }
}
