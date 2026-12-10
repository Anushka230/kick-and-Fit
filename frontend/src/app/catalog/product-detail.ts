import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { ApiError, GENDER_LABEL, HistoryRow, CatalogApi, money, Product, shortDate, STATUS_LABEL } from './catalog-api';

@Component({
  selector: 'cat-product-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head"><button class="btn sm ghost" (click)="back.emit()">← Back to catalogue</button></div>
    @if (warning()) { <div class="note warn" role="alert"><span>{{ warning() }}</span></div> }
    @if (error()) { <div class="error-box" role="alert"><span>{{ error() }}</span></div> }

    @if (p(); as p) {
      <div class="detail-head">
        <div>
          <h2>{{ p.name }} <span class="pill" [class.good]="p.status === 'active'" [class.info]="p.status === 'draft' || p.status === 'pending_review'" [class.warn]="p.status === 'archived'">{{ statusLabel[p.status] }}</span></h2>
          <p class="muted">{{ p.brandName ?? 'No brand' }} · {{ category() }}@if (p.productCode) { · Product ID {{ p.productCode }} }</p>
        </div>
        <span class="spacer"></span>
        @if (api.canWrite()) { <button class="btn" (click)="edit.emit({ id: p.id })">Manage variants</button><button class="btn accent" (click)="edit.emit({ id: p.id })">Edit product</button> }
      </div>

      <div class="detail-cols">
        <section class="card">
          @if (p.images.length) {
            <img class="hero" [src]="api.asset(p.images[sel()].url)" [alt]="p.images[sel()].alt ?? p.name" />
            @if (p.images.length > 1) { <div class="thumbs">@for (im of p.images; track im.id; let i = $index) {
              <button type="button" class="thumb" [class.active]="i === sel()" (click)="sel.set(i)"><img [src]="api.asset(im.url)" [alt]="'Image ' + (i + 1)" /></button> }</div> }
          } @else { <div class="hero none">No images</div> }
        </section>

        <section class="card">
          <h3>Details</h3>
          <dl>
            <dt>Selling price</dt><dd><b>{{ money(p.sellingPrice, p.currency) }}</b>@if (p.mrp !== null) { <span class="muted"> · MRP {{ money(p.mrp, p.currency) }}</span> }@if (p.discountPercent !== null) { <span class="muted"> · {{ p.discountPercent }}% off</span> }</dd>
            <dt>Purchase price</dt><dd>{{ money(p.purchasePrice, p.currency) }}</dd>
            <dt>Tax</dt><dd>{{ p.taxPercent === null ? '—' : p.taxPercent + '%' }}</dd>
            <dt>Type</dt><dd>{{ p.productType ?? '—' }}</dd>
            <dt>Gender</dt><dd>{{ p.gender ? genderLabel[p.gender] : '—' }}</dd>
            <dt>Manufacturer</dt><dd>{{ p.manufacturer ?? '—' }}</dd>
            <dt>Supplier</dt><dd>{{ p.supplierName ?? '—' }}</dd>
            <dt>Created</dt><dd>{{ date(p.createdAt) }}</dd>
            <dt>Last updated</dt><dd>{{ date(p.updatedAt) }}</dd>
          </dl>
          @if (attrEntries().length) { <h4>Attributes</h4><dl>@for (a of attrEntries(); track a[0]) { <dt>{{ a[0] }}</dt><dd>{{ a[1] }}</dd> }</dl> }
          @if (p.description) { <h4>Description</h4><p class="desc">{{ p.description }}</p> }
        </section>
      </div>

      <section class="card">
        <h3>Variants <span class="pill">{{ p.variants.length }}</span></h3>
        <div class="table-wrap"><table>
          <thead><tr><th>SKU</th><th>Barcode</th><th>Colour</th><th>Size</th><th>Material</th><th>Style</th><th class="num">Price</th><th>Status</th></tr></thead>
          <tbody>
            @for (v of p.variants; track v.id) {
              <tr><td><code>{{ v.sku }}</code></td><td>{{ v.barcode ?? '—' }}</td><td>{{ v.color ?? '—' }}</td><td>{{ v.size ?? '—' }}</td><td>{{ v.material ?? '—' }}</td><td>{{ v.style ?? '—' }}</td><td class="num">{{ v.price != null ? money(v.price, p.currency) : 'product price' }}</td><td>{{ v.status }}</td></tr>
            } @empty { <tr><td colspan="8" class="center muted pad">No variants yet.</td></tr> }
          </tbody>
        </table></div>
        <p class="muted">The catalogue holds product details only. Stock and sales come from the POS data and are not changed here.</p>
      </section>

      <section class="card">
        <h3>History</h3>
        <ul class="kf-list">
          @for (h of history(); track h.id) {
            <li><span class="grow"><b>{{ describe(h) }}</b> <span class="muted">{{ summary(h) }}</span></span><span class="muted">{{ h.userEmail ?? 'system' }} · {{ when(h.createdAt) }}</span></li>
          } @empty { <li class="muted">No history yet.</li> }
        </ul>
      </section>
    } @else if (!error()) { <p class="muted">Loading…</p> }
  `,
})
export class KfProductDetail implements OnInit {
  readonly api = inject(CatalogApi);
  readonly productId = input.required<string>();
  readonly warning = input<string>('');
  readonly back = output<void>();
  readonly edit = output<{ id: string }>();
  readonly money = money; readonly date = shortDate; readonly statusLabel = STATUS_LABEL; readonly genderLabel = GENDER_LABEL;
  readonly p = signal<Product | null>(null); readonly history = signal<HistoryRow[]>([]); readonly error = signal(''); readonly sel = signal(0);
  readonly category = computed(() => { const p = this.p(); return !p?.categoryName ? 'No category' : p.categoryParentName ? `${p.categoryParentName} › ${p.categoryName}` : p.categoryName; });
  readonly attrEntries = computed(() => Object.entries(this.p()?.attributes ?? {}));

  async ngOnInit(): Promise<void> {
    try {
      const [p, h] = await Promise.all([this.api.get<Product>(`/products/${this.productId()}`), this.api.get<HistoryRow[]>(`/products/${this.productId()}/history`)]);
      this.p.set(p); this.history.set(h);
    } catch (e) { this.error.set(e instanceof ApiError ? e.pretty : String(e)); }
  }
  when(iso: string): string { return new Date(iso).toLocaleString(); }
  describe(h: HistoryRow): string {
    const noun = h.entity === 'variant' ? 'Variant' : 'Product';
    return ({ create: `${noun} created`, update: `${noun} updated`, archive: 'Product archived', image_add: 'Image added', image_remove: 'Image removed',
      bulk_set_status: 'Status changed (bulk)', bulk_archive: 'Archived (bulk)', bulk_set_brand: 'Brand changed (bulk)', bulk_set_category: 'Category changed (bulk)' } as Record<string, string>)[h.action] ?? h.action;
  }
  summary(h: HistoryRow): string {
    const c = h.changes as Record<string, any>;
    if (h.action === 'update') return Object.entries(c).filter(([k]) => k !== 'productId').map(([k, v]) => (v && typeof v === 'object' && 'to' in v ? `${k}: ${v.from ?? '—'} → ${v.to ?? '—'}` : `${k}: ${v}`)).join(', ');
    if (c['sku']) return String(c['sku']);
    return c['status'] ? String(c['status']) : '';
  }
}
