import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import { RangeService } from '../core/range';
import { dt, int, money } from '../core/fmt';
import { Col, DataTable, TableQuery } from '../ui/table';

@Component({
  standalone: true, imports: [FormsModule, DataTable],
  template: `
  <div class="page-head"><div><h1>Products</h1><p>The POS item master with all-time sales per item. Items in this POS are product types (for example “MEN's JEANS”), not individual sizes or colours.</p></div></div>
  <div class="card">
    <kf-table #t [columns]="cols" [rows]="page()?.rows ?? []" [total]="page()?.total ?? 0" [loading]="loading()" [error]="error()" rowKey="item_id"
      searchPlaceholder="Search name, SKU or barcode…" defaultSort="revenue" defaultDir="desc" exportName="pos-products.csv" emptyText="No products match." (query)="onQuery($event)">
      <ng-container filters>
        <select class="field" [(ngModel)]="department" (change)="t.go(0)" aria-label="Department"><option value="">All departments</option>@for (x of filters()?.departments; track x.id) { <option [value]="x.id">{{ x.name }}</option> }</select>
        <select class="field" [(ngModel)]="category" (change)="t.go(0)" aria-label="Category"><option value="">All categories</option>@for (x of filters()?.categories; track x.id) { <option [value]="x.id">{{ x.name }}</option> }</select>
        <select class="field" [(ngModel)]="status" (change)="t.go(0)" aria-label="Status"><option value="">Any status</option><option value="active">Active</option><option value="disabled">Disabled</option></select>
        <select class="field" [(ngModel)]="stock" (change)="t.go(0)" aria-label="Stock"><option value="">Any stock level</option><option value="negative">Negative stock</option><option value="zero">Zero stock</option><option value="positive">In stock</option><option value="low">Below reorder level</option></select>
      </ng-container>
    </kf-table>
    <p class="muted">Selling price shows the item-master price (0.001 is a placeholder; real prices are keyed at the till and appear on invoice lines). Supplier is exported only as a numeric VendorId, with no supplier names.</p>
  </div>`,
})
export class ProductsPage {
  private api = inject(Api); rs = inject(RangeService);
  department = ''; category = ''; status = ''; stock = '';
  tq = signal<TableQuery | null>(null);
  filters = signal<any>(null); page = signal<any>(null); loading = signal(true); error = signal<string | null>(null);
  cols: Col[] = [
    { key: 'name', label: 'Product', sort: 'name', strong: true }, { key: 'item_id', label: 'SKU', sort: false }, { key: 'barcode', label: 'Barcode', sort: false, text: (r) => r.barcode || '—' },
    { key: 'department', label: 'Department', sort: false, text: (r) => r.department || '—' }, { key: 'category', label: 'Category', sort: false, text: (r) => r.category || 'Unclassified' },
    { key: 'price', label: 'Price', num: true, sort: 'price', text: (r) => money(r.price) },
    { key: 'cost', label: 'Cost', num: true, sort: false, hidden: true, text: (r) => (+r.cost > 0 ? money(r.cost) : 'Not set') },
    { key: 'in_stock_qty', label: 'Stock', num: true, sort: 'stock', text: (r) => int(r.in_stock_qty) },
    { key: 'units_sold', label: 'Units sold', num: true, sort: 'units', text: (r) => int(r.units_sold) }, { key: 'revenue', label: 'Revenue', num: true, sort: 'revenue', text: (r) => money(r.revenue) },
    { key: 'status', label: 'Status', sort: false, badge: (r) => ({ text: r.status, tone: r.status === 'Active' ? 'good' : 'neutral' }) },
  ];
  constructor() { this.api.get('/products/filters').subscribe((f) => this.filters.set(f)); effect(() => { this.rs.tick(); untracked(() => this.load()); }); }
  onQuery(q: TableQuery) { this.tq.set(q); this.load(); }
  load() {
    const q = this.tq(); if (!q) return;
    this.loading.set(true);
    this.api.get('/products', { q: q.q, department: this.department, category: this.category, status: this.status, stock: this.stock, sort: q.sort, dir: q.dir, page: q.page, size: q.size })
      .subscribe({ next: (p) => { this.page.set(p); this.loading.set(false); this.error.set(null); }, error: (e) => { this.error.set(errorText(e)); this.loading.set(false); } });
  }
}
