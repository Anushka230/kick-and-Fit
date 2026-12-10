import { ChangeDetectionStrategy, Component, inject, OnInit, output, signal, viewChild } from '@angular/core';
import { Badge, Confirm, Drawer, Toast } from '../ui/kit';
import { Col, DataTable, TableQuery } from '../ui/table';
import { ApiError, Brand, Category, CatalogApi, money, Product, ProductListItem, ProductPage, ProductStatus, shortDate, STATUS_LABEL, val } from './catalog-api';

/** Catalogue list: the shared table in server mode, plus catalogue-specific filters and bulk actions. */
@Component({
  selector: 'cat-product-list', standalone: true, imports: [DataTable, Drawer, Badge], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head"><h1>Product catalogue</h1><p>Every product with its variants. Search by name, SKU, barcode or Product ID.</p></div>
    <kf-table #t [columns]="cols" [rows]="page().items" [total]="page().total" [loading]="loading()" [error]="error()" rowKey="id" [clickable]="true"
      [selectable]="true" [bulkActions]="bulk" searchPlaceholder="Search name, SKU, barcode…" defaultSort="updated" defaultDir="desc" exportName="catalogue.csv" [serverExport]="true"
      emptyText="No products found." (query)="onQuery($event)" (rowClick)="quick($event.id)" (bulk)="onBulk($event)" (exportAll)="exportCsv()">
      <ng-container filters>
        <select class="field" [value]="brandId()" (change)="brandId.set(v($event)); t.go(0)" aria-label="Brand filter"><option value="">All brands</option>@for (b of brands(); track b.id) { <option [value]="b.id">{{ b.name }}</option> }</select>
        <select class="field" [value]="categoryId()" (change)="categoryId.set(v($event)); t.go(0)" aria-label="Category filter"><option value="">All categories</option>@for (c of categories(); track c.id) { <option [value]="c.id">{{ c.parentId ? '↳ ' : '' }}{{ c.name }}</option> }</select>
        <select class="field" [value]="status()" (change)="status.set(v($event)); t.go(0)" aria-label="Status filter"><option value="">Any status</option>@for (s of statuses; track s) { <option [value]="s">{{ label[s] }}</option> }</select>
      </ng-container>
      <ng-container actions>
        @if (t.selected().size) {
          <select class="field" #br aria-label="Set brand for selected" (change)="setField('set_brand', { brandId: br.value === '__none' ? null : br.value }, br)"><option value="">Set brand…</option><option value="__none">(no brand)</option>@for (b of brands(); track b.id) { <option [value]="b.id">{{ b.name }}</option> }</select>
          <select class="field" #ct aria-label="Set category for selected" (change)="setField('set_category', { categoryId: ct.value === '__none' ? null : ct.value }, ct)"><option value="">Set category…</option><option value="__none">(no category)</option>@for (c of categories(); track c.id) { <option [value]="c.id">{{ c.parentId ? '↳ ' : '' }}{{ c.name }}</option> }</select>
        }
        <button class="btn accent" (click)="edit.emit('new')">+ Add product</button>
      </ng-container>
    </kf-table>
    <kf-drawer [open]="!!peek() || peeking()" [title]="peek()?.name ?? 'Product'" (closed)="peek.set(null); peeking.set(false)">
      @if (peeking() && !peek()) { <div class="skeleton-block"><div class="sk"></div><div class="sk"></div></div> }
      @if (peek(); as p) {
        <p><kf-badge [tone]="p.status === 'active' ? 'good' : p.status === 'archived' ? 'warn' : 'info'">{{ label[p.status] }}</kf-badge>
          {{ p.brandName ?? 'No brand' }} · {{ p.categoryName ?? 'No category' }}</p>
        @if (p.images.length) { <div class="tile-grid">@for (im of p.images; track im.id) { <div class="tile"><img [src]="api.asset(im.url)" [alt]="im.alt ?? p.name"></div> }</div> }
        <dl class="kv"><dt>Product ID</dt><dd>{{ p.productCode ?? '#' + p.id }}</dd><dt>Selling price</dt><dd>{{ money(p.sellingPrice, p.currency) }}{{ p.mrp !== null ? ' (MRP ' + money(p.mrp, p.currency) + ')' : '' }}</dd>
          <dt>Cost price</dt><dd>{{ money(p.purchasePrice, p.currency) }}</dd><dt>Gender</dt><dd>{{ p.gender ?? '—' }}</dd><dt>Updated</dt><dd>{{ shortDate(p.updatedAt) }}</dd></dl>
        @if (p.description) { <p>{{ p.description }}</p> }
        <h2>Variants ({{ p.variants.length }})</h2>
        <div class="table-wrap"><table><thead><tr><th>SKU</th><th>Colour</th><th>Size</th><th>Barcode</th><th class="num">Price</th></tr></thead>
          <tbody>@for (v of p.variants; track v.id) { <tr><td><code>{{ v.sku }}</code></td><td>{{ v.color ?? '—' }}</td><td>{{ v.size ?? '—' }}</td><td>{{ v.barcode ?? '—' }}</td><td class="num">{{ v.price !== null ? money(v.price, p.currency) : 'product price' }}</td></tr>
            } @empty { <tr><td colspan="5" class="muted">No variants yet.</td></tr> }</tbody></table></div>
        <div class="actions"><button class="btn accent" (click)="edit.emit(p.id)">Edit</button><button class="btn ghost" (click)="view.emit(p.id)">Full details and history</button></div>
      }
    </kf-drawer>`,
})
export class KfProducts implements OnInit {
  readonly api = inject(CatalogApi); private confirm = inject(Confirm); private toast = inject(Toast);
  readonly edit = output<string>(); readonly view = output<string>();
  readonly v = val; readonly label = STATUS_LABEL; table = viewChild(DataTable);
  readonly statuses: ProductStatus[] = ['active', 'draft', 'pending_review', 'archived'];
  readonly bulk = [{ id: 'status:active', label: 'Set Active' }, { id: 'status:pending_review', label: 'Set Pending review' }, { id: 'status:draft', label: 'Set Draft' }, { id: 'archive', label: 'Archive', danger: true }];
  page = signal<ProductPage>({ total: 0, limit: 25, offset: 0, items: [] });
  brands = signal<Brand[]>([]); categories = signal<Category[]>([]);
  brandId = signal(''); categoryId = signal(''); status = signal('');
  loading = signal(false); error = signal('');
  peek = signal<Product | null>(null); peeking = signal(false); readonly money = money; readonly shortDate = shortDate;
  private tq: TableQuery | null = null; private seq = 0;

  readonly cols: Col<ProductListItem>[] = [
    { key: 'img', label: 'Image', sort: false, img: (p) => (p.imageUrl ? this.api.asset(p.imageUrl) : null) },
    { key: 'name', label: 'Product', sort: 'name', strong: true }, { key: 'id', label: 'Product ID', sort: false, text: (p) => p.productCode || '#' + p.id },
    { key: 'sku', label: 'SKU', sort: false, text: (p) => (p.firstSku ? p.firstSku + (p.variantCount > 1 ? ` +${p.variantCount - 1}` : '') : '—') },
    { key: 'brand', label: 'Brand', sort: false, text: (p) => p.brandName ?? '—' }, { key: 'category', label: 'Category', sort: false, text: (p) => p.categoryName ?? '—' },
    { key: 'variants', label: 'Variants', num: true, sort: false, text: (p) => String(p.variantCount) },
    { key: 'price', label: 'Price', num: true, sort: 'price', text: (p) => money(p.sellingPrice, p.currency) },
    { key: 'status', label: 'Status', sort: false, badge: (p) => ({ text: STATUS_LABEL[p.status], tone: p.status === 'active' ? 'good' : p.status === 'archived' ? 'warn' : 'info' }) },
    { key: 'updated', label: 'Last updated', sort: 'updated', text: (p) => shortDate(p.updatedAt) },
  ];

  async quick(id: string): Promise<void> {
    this.peek.set(null); this.peeking.set(true);
    try { this.peek.set(await this.api.get<Product>('/products/' + id)); }
    catch (e) { this.peeking.set(false); this.toast.err(e instanceof ApiError ? e.pretty : String(e)); }
  }
  ngOnInit(): void {
    void this.api.get<Brand[]>('/brands').then((b) => this.brands.set(b)).catch(() => undefined);
    void this.api.get<Category[]>('/categories').then((c) => this.categories.set(c)).catch(() => undefined);
  }
  private serverSort(q: TableQuery): string {
    const asc = q.dir === 'asc';
    if (q.sort === 'price') return asc ? 'price_asc' : 'price_desc';
    if (q.sort === 'updated') return asc ? 'updated_asc' : 'updated';
    return asc ? 'name' : 'name_desc';
  }
  private filters(): Record<string, string | undefined> {
    return { search: this.tq?.q || undefined, brandId: this.brandId() || undefined, categoryId: this.categoryId() || undefined, status: this.status() || undefined };
  }
  onQuery(q: TableQuery): void { this.tq = q; void this.load(); }
  private async load(): Promise<void> {
    if (!this.tq) return;
    const mine = ++this.seq; this.loading.set(true);
    try {
      const r = await this.api.get<ProductPage>('/products', { ...this.filters(), sort: this.serverSort(this.tq), limit: this.tq.size, offset: this.tq.page * this.tq.size });
      if (mine === this.seq) { this.page.set(r); this.error.set(''); }
    } catch (e) { if (mine === this.seq) this.error.set(e instanceof ApiError ? e.pretty : String(e)); }
    finally { if (mine === this.seq) this.loading.set(false); }
  }

  async onBulk(e: { action: string; rows: ProductListItem[] }): Promise<void> {
    const ids = e.rows.map((r) => r.id); const n = ids.length;
    if (e.action === 'archive') {
      if (!(await this.confirm.ask({ title: `Archive ${n} product${n === 1 ? '' : 's'}?`, message: 'Archived products are hidden from selling lists but nothing is deleted. You can set them back to Draft later.', confirmLabel: 'Archive', danger: true }))) return;
      return this.run({ ids, action: 'archive' });
    }
    const status = e.action.split(':')[1];
    if (status === 'active' && !(await this.confirm.ask({ title: `Make ${n} product${n === 1 ? '' : 's'} active?`, message: 'Only complete products can be activated (category, price above 0, an active variant). Incomplete ones are refused and none are changed.', confirmLabel: 'Make active' }))) return;
    return this.run({ ids, action: 'set_status', status });
  }
  setField(action: string, extra: Record<string, unknown>, sel: HTMLSelectElement): void {
    const ids = this.table()?.selectedRows().map((r: ProductListItem) => r.id) ?? []; if (!sel.value || !ids.length) return;
    sel.value = ''; void this.run({ ids, action, ...extra });
  }
  private async run(body: Record<string, unknown>): Promise<void> {
    this.error.set('');
    try {
      const r = await this.api.post<{ updated: number }>('/products/bulk', body);
      this.toast.ok(`${r.updated} product${r.updated === 1 ? '' : 's'} updated.`); this.table()?.clearSelection(); await this.load();
    } catch (e) { const m = e instanceof ApiError ? e.pretty : String(e); this.toast.err(m); }
  }
  async exportCsv(): Promise<void> {
    try { await this.api.downloadCatalogue(this.filters()); } catch (e) { this.toast.err(e instanceof ApiError ? e.pretty : String(e)); }
  }
}
