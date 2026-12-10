import { ChangeDetectionStrategy, Component, computed, inject, OnInit, output, signal } from '@angular/core';
import { ApiError, Brand, Category, CatalogApi, money, ProductPage, ProductStatus, shortDate, STATUS_LABEL, val } from './catalog-api';

const PAGE = 25;

@Component({
  selector: 'cat-product-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head"><h1>Product catalogue</h1><p>Every product with its variants. Search by name, SKU, barcode or Product ID.</p></div>
    @if (error()) { <div class="error-box" role="alert"><span>{{ error() }}</span><button class="link" (click)="error.set('')">Dismiss</button></div> }
    @if (notice()) { <div class="note" role="status"><span>{{ notice() }}</span><button class="link" (click)="notice.set('')">Dismiss</button></div> }
    <div class="toolbar">
      <input class="field search" type="search" placeholder="Search name, SKU, barcode…" [value]="search()" (input)="onSearch($event)" aria-label="Search products" />
      <select class="field" [value]="brandId()" (change)="brandId.set(v($event)); reload()" aria-label="Brand filter">
        <option value="">All brands</option>@for (b of brands(); track b.id) { <option [value]="b.id">{{ b.name }}</option> }
      </select>
      <select class="field" [value]="categoryId()" (change)="categoryId.set(v($event)); reload()" aria-label="Category filter">
        <option value="">All categories</option>@for (c of categories(); track c.id) { <option [value]="c.id">{{ c.parentId ? '↳ ' : '' }}{{ c.name }}</option> }
      </select>
      <select class="field" [value]="status()" (change)="status.set(v($event)); reload()" aria-label="Status filter">
        <option value="">Any status</option>@for (s of statuses; track s) { <option [value]="s">{{ label[s] }}</option> }
      </select>
      <select class="field" [value]="sort()" (change)="sort.set(v($event)); reload()" aria-label="Sort">
        <option value="name">Sort: name</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="updated">Recently updated</option>
        <option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option>
      </select>
      <span class="spacer"></span>
      <button class="btn" [disabled]="exporting()" (click)="exportCsv()">{{ exporting() ? 'Exporting…' : 'Export CSV' }}</button>
      @if (api.canWrite()) { <button class="btn accent" (click)="edit.emit('new')">+ Add product</button> }
    </div>

    @if (selected().size && api.canWrite()) {
      <div class="bulkbar" role="region" aria-label="Bulk actions">
        <b>{{ selected().size }} selected</b>
        <select class="field" #st aria-label="New status"><option value="">Set status…</option>@for (s of statuses; track s) { <option [value]="s">{{ label[s] }}</option> }</select>
        <button class="btn sm" [disabled]="!st.value || busy()" (click)="bulk('set_status', { status: st.value })">Apply</button>
        <select class="field" #br aria-label="New brand"><option value="">Set brand…</option><option value="__none">(no brand)</option>@for (b of brands(); track b.id) { <option [value]="b.id">{{ b.name }}</option> }</select>
        <button class="btn sm" [disabled]="!br.value || busy()" (click)="bulk('set_brand', { brandId: br.value === '__none' ? null : br.value })">Apply</button>
        <select class="field" #ct aria-label="New category"><option value="">Set category…</option><option value="__none">(no category)</option>@for (c of categories(); track c.id) { <option [value]="c.id">{{ c.parentId ? '↳ ' : '' }}{{ c.name }}</option> }</select>
        <button class="btn sm" [disabled]="!ct.value || busy()" (click)="bulk('set_category', { categoryId: ct.value === '__none' ? null : ct.value })">Apply</button>
        <button class="btn sm" [class.danger]="confirmArchive()" [disabled]="busy()" (click)="archiveSelected()">{{ confirmArchive() ? 'Click again to archive ' + selected().size : 'Archive' }}</button>
        <span class="spacer"></span><button class="link" (click)="selected.set(none)">Clear selection</button>
      </div>
    }

    <div class="table-wrap" [class.loading]="loading()">
      <table class="catalogue">
        <thead><tr>
          <th class="chk">@if (api.canWrite()) { <input type="checkbox" [checked]="allOnPage()" (change)="togglePage($event)" aria-label="Select all on this page" /> }</th>
          <th></th><th>Product</th><th>Brand</th><th>Category</th><th class="num">Variants</th><th>SKU</th><th class="num">Price</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>
          @for (p of page().items; track p.id) {
            <tr>
              <td class="chk">@if (api.canWrite()) { <input type="checkbox" [checked]="selected().has(p.id)" (change)="toggle(p.id)" [attr.aria-label]="'Select ' + p.name" /> }</td>
              <td class="imgcell">@if (p.imageUrl) { <img class="mini" [src]="api.asset(p.imageUrl)" [alt]="p.name" /> } @else { <span class="mini ph" aria-hidden="true">▣</span> }</td>
              <td><button class="link plain" (click)="view.emit(p.id)"><b>{{ p.name }}</b></button></td>
              <td>{{ p.brandName ?? '—' }}</td><td>{{ p.categoryName ?? '—' }}</td>
              <td class="num">{{ p.variantCount }}</td>
              <td>@if (p.firstSku) { <code>{{ p.firstSku }}</code>@if (p.variantCount > 1) { <span class="muted"> +{{ p.variantCount - 1 }}</span> } } @else { — }</td>
              <td class="num">{{ money(p.sellingPrice, p.currency) }}</td>
              <td><span class="pill" [class.good]="p.status === 'active'" [class.info]="p.status === 'draft' || p.status === 'pending_review'" [class.warn]="p.status === 'archived'">{{ label[p.status] }}</span></td>
              <td class="nowrap"><button class="btn sm" (click)="view.emit(p.id)">View</button>
                @if (api.canWrite()) { <button class="btn sm" (click)="edit.emit(p.id)">Edit</button> }</td>
            </tr>
          } @empty {
            <tr><td colspan="10" class="center muted pad">{{ loading() ? 'Loading…' : 'No products found.' }}</td></tr>
          }
        </tbody>
      </table>
    </div>
    <div class="pager">
      <button class="btn sm" [disabled]="offset() === 0" (click)="go(-1)">← Previous</button>
      <span class="muted">{{ from() }}–{{ to() }} of {{ page().total }}</span>
      <button class="btn sm" [disabled]="to() >= page().total" (click)="go(1)">Next →</button>
    </div>
  `,
})
export class KfProducts implements OnInit {
  readonly api = inject(CatalogApi);
  readonly edit = output<string>(); readonly view = output<string>();
  readonly v = val; readonly money = money; readonly label = STATUS_LABEL; readonly none = new Set<string>();
  readonly statuses: ProductStatus[] = ['active', 'draft', 'pending_review', 'archived'];
  readonly page = signal<ProductPage>({ total: 0, limit: PAGE, offset: 0, items: [] });
  readonly brands = signal<Brand[]>([]); readonly categories = signal<Category[]>([]);
  readonly search = signal(''); readonly brandId = signal(''); readonly categoryId = signal(''); readonly status = signal(''); readonly sort = signal('name');
  readonly offset = signal(0); readonly loading = signal(false); readonly error = signal(''); readonly notice = signal('');
  readonly selected = signal<Set<string>>(new Set()); readonly busy = signal(false); readonly exporting = signal(false); readonly confirmArchive = signal(false);
  readonly from = computed(() => (this.page().total === 0 ? 0 : this.offset() + 1));
  readonly to = computed(() => Math.min(this.offset() + PAGE, this.page().total));
  readonly allOnPage = computed(() => this.page().items.length > 0 && this.page().items.every(p => this.selected().has(p.id)));
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0; // ignore responses from out-of-date requests

  ngOnInit(): void {
    void this.api.get<Brand[]>('/brands').then(b => this.brands.set(b)).catch(() => undefined);
    void this.api.get<Category[]>('/categories').then(c => this.categories.set(c)).catch(() => undefined);
    void this.load();
  }
  onSearch(e: Event): void { this.search.set(val(e)); clearTimeout(this.timer); this.timer = setTimeout(() => this.reload(), 300); } // debounce typing
  reload(): void { this.offset.set(0); this.selected.set(new Set()); void this.load(); }
  go(dir: 1 | -1): void { this.offset.update(o => Math.max(0, o + dir * PAGE)); void this.load(); }

  toggle(id: string): void { this.confirmArchive.set(false); this.selected.update(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); }
  togglePage(e: Event): void {
    const on = (e.target as HTMLInputElement).checked; this.confirmArchive.set(false);
    this.selected.update(s => { const n = new Set(s); for (const p of this.page().items) { if (on) n.add(p.id); else n.delete(p.id); } return n; });
  }

  private filters() { return { search: this.search().trim() || undefined, brandId: this.brandId() || undefined, categoryId: this.categoryId() || undefined, status: this.status() || undefined }; }
  private async load(): Promise<void> {
    const mine = ++this.seq; this.loading.set(true);
    try {
      const r = await this.api.get<ProductPage>('/products', { ...this.filters(), sort: this.sort(), limit: PAGE, offset: this.offset() });
      if (mine === this.seq) this.page.set(r);
    } catch (e) { if (mine === this.seq) this.error.set(e instanceof ApiError ? e.pretty : String(e)); }
    finally { if (mine === this.seq) this.loading.set(false); }
  }

  async bulk(action: string, extra: Record<string, unknown>): Promise<void> {
    this.busy.set(true); this.error.set(''); this.confirmArchive.set(false);
    try {
      const r = await this.api.post<{ updated: number }>('/products/bulk', { ids: [...this.selected()], action, ...extra });
      this.notice.set(`${r.updated} product${r.updated === 1 ? '' : 's'} updated.`); this.selected.set(new Set()); await this.load();
    } catch (e) { this.error.set(e instanceof ApiError ? e.pretty : String(e)); } finally { this.busy.set(false); }
  }
  archiveSelected(): Promise<void> | void { if (!this.confirmArchive()) { this.confirmArchive.set(true); return; } return this.bulk('archive', {}); }

  async exportCsv(): Promise<void> {
    this.exporting.set(true); this.error.set('');
    try { await this.api.downloadCatalogue(this.filters()); } catch (e) { this.error.set(e instanceof ApiError ? e.pretty : String(e)); } finally { this.exporting.set(false); }
  }
}
