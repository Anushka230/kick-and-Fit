import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import { RangeService } from '../core/range';
import { dt, int, money } from '../core/fmt';
import { Pager, State } from '../ui/ui';

@Component({
  standalone: true, imports: [FormsModule, State, Pager],
  template: `
  <div class="page-head"><div><h1>Products</h1><p>The POS item master with all-time sales per item. Items in this POS are product types (for example “MEN's JEANS”), not individual sizes or colours.</p></div></div>
  <div class="toolbar">
    <input class="field" placeholder="Search name, SKU or barcode…" [(ngModel)]="q" (keyup.enter)="apply()" aria-label="Search products">
    <select class="field" [(ngModel)]="department" (change)="apply()" aria-label="Department"><option value="">All departments</option>@for (x of filters()?.departments; track x.id) { <option [value]="x.id">{{ x.name }}</option> }</select>
    <select class="field" [(ngModel)]="category" (change)="apply()" aria-label="Category"><option value="">All categories</option>@for (x of filters()?.categories; track x.id) { <option [value]="x.id">{{ x.name }}</option> }</select>
    <select class="field" [(ngModel)]="status" (change)="apply()" aria-label="Status"><option value="">Any status</option><option value="active">Active</option><option value="disabled">Disabled</option></select>
    <select class="field" [(ngModel)]="stock" (change)="apply()" aria-label="Stock"><option value="">Any stock level</option><option value="negative">Negative stock</option><option value="zero">Zero stock</option><option value="positive">In stock</option><option value="low">Below reorder level</option></select>
    <button class="btn" (click)="apply()">Search</button>
  </div>
  <div class="card">
    <kf-state [loading]="loading() && !page()" [error]="error()" [empty]="page()?.rows?.length === 0" emptyText="No products match.">
    @if (page(); as p) {
      <div class="table-wrap"><table>
        <thead><tr><th class="sortable" (click)="sortBy('name')">Product</th><th>SKU</th><th>Barcode</th><th>Department</th><th>Category</th><th>Brand</th><th>Size</th><th>Colour</th>
          <th class="num sortable" (click)="sortBy('price')">Price</th><th class="num">Cost</th><th class="num sortable" (click)="sortBy('stock')">Stock</th>
          <th class="num sortable" (click)="sortBy('units')">Units sold</th><th class="num sortable" (click)="sortBy('revenue')">Revenue</th><th>Status</th></tr></thead>
        <tbody>@for (r of p.rows; track r.item_id) {
          <tr><td><b>{{ r.name }}</b></td><td>{{ r.item_id }}</td><td>{{ r.barcode || '—' }}</td><td>{{ r.department || '—' }}</td><td>{{ r.category || 'Unclassified' }}</td>
            <td class="muted">{{ r.brand_gid ?? 'Not set' }}</td><td class="muted">{{ r.size_gid ?? 'Not set' }}</td><td class="muted">Not recorded</td>
            <td class="num">{{ money(r.price) }}</td><td class="num muted">{{ +r.cost > 0 ? money(r.cost) : 'Not set' }}</td>
            <td class="num"><span class="pill" [class.bad]="r.stock_status === 'negative'" [class.warn]="r.stock_status === 'out' || r.stock_status === 'low'" [class.good]="r.stock_status === 'ok'">{{ int(r.in_stock_qty) }}</span></td>
            <td class="num">{{ int(r.units_sold) }}</td><td class="num">{{ money(r.revenue) }}</td><td><span class="pill" [class.good]="r.status === 'Active'">{{ r.status }}</span></td></tr>
        }</tbody></table></div>
      <kf-pager [page]="p.page" [size]="p.size" [total]="p.total" (go)="goto($event)"/>
      <p class="muted">Selling price shows the item-master price (0.001 is a placeholder; real prices are keyed at the till and appear on invoice lines). Supplier is exported only as a numeric VendorId, with no supplier names.</p>
    }
    </kf-state>
  </div>`,
})
export class ProductsPage {
  private api = inject(Api); rs = inject(RangeService);
  money = money; int = int; dt = dt;
  q = ''; department = ''; category = ''; status = ''; stock = ''; sort = 'revenue'; dir = 'desc'; pageNo = 0;
  filters = signal<any>(null); page = signal<any>(null); loading = signal(true); error = signal<string | null>(null);
  constructor() {
    this.api.get('/products/filters').subscribe((f) => this.filters.set(f));
    effect(() => { this.rs.tick(); untracked(() => this.load()); });
  }
  apply() { this.pageNo = 0; this.load(); }
  goto(p: number) { this.pageNo = p; this.load(); }
  sortBy(c: string) { this.dir = this.sort === c && this.dir === 'desc' ? 'asc' : 'desc'; this.sort = c; this.apply(); }
  load() {
    this.loading.set(true);
    this.api.get('/products', { q: this.q, department: this.department, category: this.category, status: this.status, stock: this.stock, sort: this.sort, dir: this.dir, page: this.pageNo, size: 25 })
      .subscribe({ next: (p) => { this.page.set(p); this.loading.set(false); this.error.set(null); }, error: (e) => { this.error.set(errorText(e)); this.loading.set(false); } });
  }
}
