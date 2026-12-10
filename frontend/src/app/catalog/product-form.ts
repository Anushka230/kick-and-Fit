import { ChangeDetectionStrategy, Component, computed, inject, input, OnDestroy, OnInit, output, signal } from '@angular/core';
import { ApiError, AttrMap, Brand, Category, Conflict, GENDER_LABEL, Gender, IMAGE_TYPES, CatalogApi, MAX_IMAGE_MB, num, Product, ProductStatus, STATUS_LABEL, Supplier, val, Variant } from './catalog-api';
import { BuiltVariant, KfVariantBuilder } from './variant-builder';

/** One editable variant row (strings, because they are bound to text inputs). `id` is set once the variant exists on the server. */
interface Row { id?: string; sku: string; barcode: string; size: string; color: string; material: string; style: string; dirty: boolean }
type RowKey = 'sku' | 'barcode' | 'size' | 'color' | 'material' | 'style';
interface Form {
  name: string; description: string; brandId: string; categoryId: string; taxPercent: string; supplierId: string; productType: string; gender: string;
  purchasePrice: string; sellingPrice: string; mrp: string; discountPercent: string; currency: string; productCode: string; manufacturer: string; status: ProductStatus;
}
type FormKey = keyof Form;
interface PendingImage { file: File; preview: string }

const blankForm = (): Form => ({ name: '', description: '', brandId: '', categoryId: '', taxPercent: '', supplierId: '', productType: '', gender: '', purchasePrice: '', sellingPrice: '',
  mrp: '', discountPercent: '', currency: 'INR', productCode: '', manufacturer: '', status: 'draft' });
const emptyRow = (): Row => ({ sku: '', barcode: '', size: '', color: '', material: '', style: '', dirty: false });
const rowOf = (v: Variant): Row => ({ id: v.id, sku: v.sku, barcode: v.barcode ?? '', size: v.size ?? '', color: v.color ?? '', material: v.material ?? '', style: v.style ?? '', dirty: false });
const orNull = (s: string) => (s.trim() === '' ? null : s.trim());
const str = (n: number | null | undefined) => (n == null ? '' : String(n));
const initials = (s: string) => s.split(/\s+/).filter(Boolean).map(w => w[0]).join('').toUpperCase();

@Component({
  selector: 'cat-product-form',
  imports: [KfVariantBuilder],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head">
      <button class="btn sm ghost" (click)="cancel.emit()">← Back</button>
      <h1>{{ isNew() ? 'Add product' : 'Edit ' + (product()?.name ?? 'product') }}</h1>
      @if (isNew()) {
        <ol class="stepper" aria-label="Steps">
          @for (s of steps; track s.n) { <li [class.active]="step() === s.n" [class.done]="step() > s.n"><span>{{ s.n }}</span> {{ s.label }}</li> }
        </ol>
      }
    </div>
    @if (error()) { <div class="error-box" role="alert"><span>{{ error() }}</span><button class="link" (click)="error.set('')">Dismiss</button></div> }
    @if (notice()) { <div class="note" role="status"><span>{{ notice() }}</span><button class="link" (click)="notice.set('')">Dismiss</button></div> }

    @if (!isNew() || step() === 1) {
      <fieldset class="card" [disabled]="!api.canWrite()">
        <h3>Basic information</h3>
        <div class="form-grid">
          <label class="fld wide">Product name *<input [value]="f().name" (input)="set('name', v($event))" maxlength="200" placeholder="e.g. Nike Air Max" /></label>
          <label class="fld">Brand
            <select [value]="f().brandId" (change)="set('brandId', v($event))"><option value="">— none —</option>@for (b of brands(); track b.id) { <option [value]="b.id" [selected]="b.id === f().brandId">{{ b.name }}</option> }</select></label>
          <label class="fld">Category / subcategory
            <select [value]="f().categoryId" (change)="set('categoryId', v($event))"><option value="">— none —</option>@for (c of categoryOptions(); track c.id) { <option [value]="c.id" [selected]="c.id === f().categoryId">{{ c.label }}</option> }</select></label>
          <label class="fld">Product type<input [value]="f().productType" (input)="set('productType', v($event))" maxlength="200" list="kf-types" placeholder="e.g. Sneakers" />
            <datalist id="kf-types"><option value="Sneakers"></option><option value="Sandals"></option><option value="Formal shoes"></option><option value="Boots"></option><option value="T-shirt"></option><option value="Jeans"></option></datalist></label>
          <label class="fld">Gender
            <select [value]="f().gender" (change)="set('gender', v($event))"><option value="">Not applicable</option>@for (g of genders; track g) { <option [value]="g" [selected]="g === f().gender">{{ genderLabel[g] }}</option> }</select></label>
          <label class="fld wide">Description<textarea rows="3" maxlength="5000" [value]="f().description" (input)="set('description', v($event))"></textarea></label>
        </div>

        <h3>Images</h3>
        <div class="thumbs">
          @for (im of existingImages(); track im.id) {
            <figure class="thumb"><img [src]="api.asset(im.url)" [alt]="im.alt ?? f().name" />
              @if (api.canWrite()) { <button type="button" class="x" (click)="removeImage(im.id)" aria-label="Remove image">✕</button> }</figure>
          }
          @for (p of pending(); track p.preview; let i = $index) {
            <figure class="thumb new"><img [src]="p.preview" [alt]="p.file.name" /><figcaption>to upload</figcaption>
              <button type="button" class="x" (click)="dropPending(i)" aria-label="Remove image">✕</button></figure>
          }
          @if (api.canWrite()) {
            <label class="thumb add" tabindex="0">+ Add images<input type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif" (change)="pick($event)" /></label>
          }
        </div>
        <p class="muted">JPEG, PNG, WebP or GIF, up to {{ maxMb }} MB each. The first image is the main one.</p>

        <h3>Pricing</h3>
        <div class="form-grid">
          <label class="fld">Currency<input [value]="f().currency" (input)="set('currency', v($event).toUpperCase())" maxlength="3" placeholder="INR" /></label>
          <label class="fld">Purchase price<input type="number" min="0" step="0.01" [value]="f().purchasePrice" (input)="set('purchasePrice', v($event))" /></label>
          <label class="fld">MRP<input type="number" min="0" step="0.01" [value]="f().mrp" (input)="set('mrp', v($event))" /></label>
          <label class="fld">Discount %<input type="number" min="0" max="100" step="0.01" [value]="f().discountPercent" (input)="set('discountPercent', v($event))" /></label>
          <label class="fld">Selling price *<input type="number" min="0" step="0.01" [value]="f().sellingPrice" (input)="set('sellingPrice', v($event))" /></label>
          <label class="fld">Tax %<input type="number" min="0" max="100" step="0.01" [value]="f().taxPercent" (input)="set('taxPercent', v($event))" /></label>
        </div>

        <h3>Identification</h3>
        <div class="form-grid">
          <label class="fld">Product ID<input [value]="f().productCode" (input)="set('productCode', v($event))" maxlength="200" placeholder="Your own code (optional)" /></label>
          <label class="fld">Manufacturer<input [value]="f().manufacturer" (input)="set('manufacturer', v($event))" maxlength="200" /></label>
          <label class="fld">Supplier
            <select [value]="f().supplierId" (change)="set('supplierId', v($event))"><option value="">— none —</option>@for (s of suppliers(); track s.id) { <option [value]="s.id" [selected]="s.id === f().supplierId">{{ s.name }}</option> }</select></label>
          @if (!isNew()) {
            <label class="fld">Status
              <select [value]="f().status" (change)="set('status', v($event))">@for (s of statuses; track s) { <option [value]="s" [selected]="s === f().status">{{ statusLabel[s] }}</option> }</select></label>
          }
        </div>

        <h3>Attributes <span class="muted">(optional)</span></h3>
        <p class="muted">Anything else that describes the product, such as upper material, sole, closure, fit, fabric or pattern.</p>
        @for (a of attrs(); track $index; let i = $index) {
          <div class="inline">
            <input class="narrow-lg" list="kf-attr-names" placeholder="Name" [value]="a.key" (input)="setAttr(i, 'key', v($event))" aria-label="Attribute name" />
            <input placeholder="Value" [value]="a.value" (input)="setAttr(i, 'value', v($event))" aria-label="Attribute value" />
            <button type="button" class="btn sm" (click)="removeAttr(i)" aria-label="Remove attribute">✕</button>
          </div>
        }
        <datalist id="kf-attr-names"><option value="Upper material"></option><option value="Sole material"></option><option value="Closure"></option><option value="Style"></option><option value="Fit"></option><option value="Fabric"></option><option value="Pattern"></option><option value="Season"></option></datalist>
        @if (api.canWrite()) { <button type="button" class="btn sm" (click)="addAttr()">+ Add attribute</button> }
        @if (!isNew() && api.canWrite()) {
          <div class="actions"><button class="btn accent" [disabled]="saving()" (click)="saveProduct()">{{ saving() ? 'Saving…' : 'Save details' }}</button></div>
        }
      </fieldset>
    }

    @if (!isNew() || step() === 2) {
      <section class="card">
        <h3>Variants <span class="pill">{{ rows().length }}</span></h3>
        <p class="muted">Each variant has its own unique SKU (letter case is ignored). Creating a variant does <b>not</b> create stock or a sale: the catalogue only describes products.</p>
        @if (api.canWrite()) {
          <details class="adv" [open]="isNew()"><summary>Choose sizes and colours</summary>
            <cat-variant-builder [existing]="rows()" [defaultPrefix]="prefix()" (add)="onBuilt($event)" />
          </details>
        }
        <div class="table-wrap">
          <table class="variants">
            <thead><tr><th>SKU *</th><th>Barcode</th><th>Colour</th><th>Size</th><th>Material</th><th>Style</th><th></th></tr></thead>
            <tbody>
              @for (r of rows(); track $index; let i = $index) {
                <tr [class.changed]="r.dirty">
                  <td><input class="cell" [value]="r.sku" (input)="edit(i, 'sku', v($event))" [disabled]="!api.canWrite()" aria-label="SKU" /></td>
                  <td><input class="cell" [value]="r.barcode" (input)="edit(i, 'barcode', v($event))" [disabled]="!api.canWrite()" aria-label="Barcode" /></td>
                  <td><input class="cell" [value]="r.color" (input)="edit(i, 'color', v($event))" [disabled]="!api.canWrite()" aria-label="Colour" /></td>
                  <td><input class="cell narrow" [value]="r.size" (input)="edit(i, 'size', v($event))" [disabled]="!api.canWrite()" aria-label="Size" /></td>
                  <td><input class="cell" [value]="r.material" (input)="edit(i, 'material', v($event))" [disabled]="!api.canWrite()" aria-label="Material" /></td>
                  <td><input class="cell" [value]="r.style" (input)="edit(i, 'style', v($event))" [disabled]="!api.canWrite()" aria-label="Style" /></td>
                  <td class="nowrap">
                    @if (api.canWrite()) {
                      @if (r.id) { <button class="btn sm primary" [disabled]="!r.dirty || saving()" (click)="saveRow(i)">Save</button> }
                      @else if (!isNew()) { <button class="btn sm primary" [disabled]="saving()" (click)="addRow(i)">Add</button> }
                      @if (!r.id) { <button class="btn sm" (click)="removeRow(i)" aria-label="Remove row">✕</button> }
                    }
                  </td>
                </tr>
              } @empty { <tr><td colspan="7" class="center muted pad">No variants yet.</td></tr> }
            </tbody>
          </table>
        </div>
        @if (api.canWrite()) { <div class="actions"><button class="btn" (click)="newRow()">+ Add variant row</button></div> }
      </section>
    }

    @if (isNew() && step() === 3) {
      <section class="card">
        <h3>Review</h3>
        <div class="review">
          <div class="thumbs">@for (p of pending(); track p.preview) { <figure class="thumb"><img [src]="p.preview" [alt]="p.file.name" /></figure> } @empty { <span class="muted">No images</span> }</div>
          <dl>
            <dt>Name</dt><dd><b>{{ f().name }}</b></dd>
            <dt>Brand</dt><dd>{{ brandName() || '—' }}</dd>
            <dt>Category</dt><dd>{{ categoryLabel() || '—' }}</dd>
            <dt>Type / gender</dt><dd>{{ f().productType || '—' }} / {{ f().gender ? genderLabel[asGender(f().gender)] : '—' }}</dd>
            <dt>Prices</dt><dd>Selling {{ f().currency }} {{ f().sellingPrice }}@if (f().mrp) { · MRP {{ f().mrp }} }@if (f().purchasePrice) { · Cost {{ f().purchasePrice }} }</dd>
            <dt>Product ID</dt><dd>{{ f().productCode || '—' }}</dd>
            <dt>Variants</dt><dd>{{ rows().length }} (no stock is created)</dd>
          </dl>
        </div>
        @if (checking()) { <p class="muted">Checking SKUs and barcodes against your catalogue…</p> }
        @if (conflicts().length) {
          <div class="error-box" role="alert"><div><b>These already exist in your catalogue, so this product can't be saved yet:</b>
            <ul>@for (c of conflicts(); track c.kind + c.value) { <li>{{ c.kind === 'sku' ? 'SKU' : 'Barcode' }} <code>{{ c.value }}</code> is used by “{{ c.productName }}”</li> }</ul>
            Go back to Variants and change them, or add the variant to the existing product instead.</div></div>
        } @else if (!checking() && checked()) { <div class="note">No duplicate SKUs or barcodes found.</div> }
        <label class="fld narrow-lg">Save as
          <select [value]="f().status" (change)="set('status', v($event))">
            <option value="draft" [selected]="f().status === 'draft'">Draft (not visible for sale)</option>
            <option value="pending_review" [selected]="f().status === 'pending_review'">Pending review</option>
            <option value="active" [selected]="f().status === 'active'">Active</option></select></label>
      </section>
    }

    @if (api.canWrite()) {
      <div class="actions sticky">
        @if (isNew()) {
          @if (step() > 1) { <button class="btn" (click)="back()">← Back</button> }
          @if (step() < 3) { <button class="btn accent" (click)="next()">Next →</button> }
          @else { <button class="btn accent" [disabled]="saving() || checking() || conflicts().length > 0" (click)="create()">{{ saving() ? 'Saving…' : 'Create product' }}</button> }
          <button class="btn" (click)="cancel.emit()">Cancel</button>
        } @else {
          @if (f().status !== 'archived') { <button class="btn" [class.danger]="confirmArchive()" (click)="archive()">{{ confirmArchive() ? 'Click again to archive' : 'Archive product' }}</button> }
          <button class="btn" (click)="saved.emit({ id: productId() })">Done</button>
        }
      </div>
    }
  `,
})
export class KfProductEditor implements OnInit, OnDestroy {
  readonly api = inject(CatalogApi);
  /** 'new' to create, otherwise the id of the product to edit */
  readonly productId = input.required<string>();
  readonly saved = output<{ id: string; warning?: string }>();
  readonly cancel = output<void>();
  readonly v = val; readonly num = num; readonly maxMb = MAX_IMAGE_MB;
  readonly steps = [{ n: 1, label: 'Details' }, { n: 2, label: 'Variants' }, { n: 3, label: 'Review' }];
  readonly genders: Gender[] = ['men', 'women', 'unisex', 'kids']; readonly genderLabel = GENDER_LABEL;
  readonly statuses: ProductStatus[] = ['draft', 'pending_review', 'active', 'archived']; readonly statusLabel = STATUS_LABEL;

  readonly isNew = computed(() => this.productId() === 'new');
  readonly step = signal(1);
  readonly product = signal<Product | null>(null);
  readonly brands = signal<Brand[]>([]); readonly categories = signal<Category[]>([]); readonly suppliers = signal<Supplier[]>([]);
  readonly f = signal<Form>(blankForm());
  readonly attrs = signal<{ key: string; value: string }[]>([]);
  readonly rows = signal<Row[]>([]);
  readonly existingImages = signal<Product['images']>([]); readonly pending = signal<PendingImage[]>([]);
  readonly saving = signal(false); readonly error = signal(''); readonly notice = signal(''); readonly confirmArchive = signal(false);
  readonly conflicts = signal<Conflict[]>([]); readonly checking = signal(false); readonly checked = signal(false);

  /** parents first, each followed by its subcategories as "Parent › Child" */
  readonly categoryOptions = computed(() => {
    const all = this.categories(); const parents = all.filter(c => !c.parentId);
    return parents.flatMap(p => [{ id: p.id, label: p.name }, ...all.filter(c => c.parentId === p.id).map(c => ({ id: c.id, label: `${p.name} › ${c.name}` }))]);
  });
  readonly brandName = computed(() => this.brands().find(b => b.id === this.f().brandId)?.name ?? '');
  readonly categoryLabel = computed(() => this.categoryOptions().find(c => c.id === this.f().categoryId)?.label ?? '');
  /** suggestion for the SKU prefix, e.g. "Nike Air Max" -> "NAM" */
  readonly prefix = computed(() => initials(this.f().name).slice(0, 6));

  async ngOnInit(): Promise<void> {
    try {
      const [b, c, s] = await Promise.all([this.api.get<Brand[]>('/brands'), this.api.get<Category[]>('/categories'), this.api.get<Supplier[]>('/suppliers')]);
      this.brands.set(b); this.categories.set(c); this.suppliers.set(s);
      if (!this.isNew()) await this.loadProduct();
    } catch (e) { this.fail(e); }
  }
  ngOnDestroy(): void { for (const p of this.pending()) URL.revokeObjectURL(p.preview); }

  private async loadProduct(): Promise<void> {
    const p = await this.api.get<Product>(`/products/${this.productId()}`);
    this.product.set(p);
    this.f.set({ name: p.name, description: p.description ?? '', brandId: p.brandId ?? '', categoryId: p.categoryId ?? '', taxPercent: str(p.taxPercent), supplierId: p.supplierId ?? '',
      productType: p.productType ?? '', gender: p.gender ?? '', purchasePrice: str(p.purchasePrice), sellingPrice: str(p.sellingPrice), mrp: str(p.mrp), discountPercent: str(p.discountPercent),
      currency: p.currency, productCode: p.productCode ?? '', manufacturer: p.manufacturer ?? '', status: p.status });
    this.attrs.set(Object.entries(p.attributes ?? {}).map(([key, value]) => ({ key, value: String(value) })));
    this.existingImages.set(p.images);
    // keep any rows the user added but has not saved yet
    this.rows.set([...p.variants.map(rowOf), ...this.rows().filter(r => !r.id)]);
  }

  asGender(g: string): Gender { return g as Gender; }
  private fail(e: unknown): void { this.notice.set(''); this.error.set(e instanceof ApiError ? e.pretty : String(e)); }

  set(key: FormKey, value: string): void {
    this.f.update(f => {
      const n = { ...f, [key]: value } as Form;
      // convenience: with MRP and a discount but no selling price yet, work the selling price out
      const mrp = num(n.mrp); const d = num(n.discountPercent);
      if ((key === 'mrp' || key === 'discountPercent') && mrp !== null && d !== null && f.sellingPrice.trim() === '') n.sellingPrice = (Math.round(mrp * (1 - d / 100) * 100) / 100).toString();
      return n;
    });
  }
  addAttr(): void { this.attrs.update(a => [...a, { key: '', value: '' }]); }
  removeAttr(i: number): void { this.attrs.update(a => a.filter((_, k) => k !== i)); }
  setAttr(i: number, k: 'key' | 'value', value: string): void { this.attrs.update(a => a.map((x, j) => (j === i ? { ...x, [k]: value } : x))); }

  // ---- images
  async pick(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement; const files = [...(input.files ?? [])]; input.value = '';
    const bad: string[] = []; const ok: File[] = [];
    for (const f of files) {
      if (!IMAGE_TYPES.includes(f.type)) bad.push(`${f.name} is not a JPEG, PNG, WebP or GIF image`);
      else if (f.size > MAX_IMAGE_MB * 1024 * 1024) bad.push(`${f.name} is larger than ${MAX_IMAGE_MB} MB`);
      else ok.push(f);
    }
    if (bad.length) this.error.set(bad.join('. ') + '.');
    if (this.isNew()) { this.pending.update(p => [...p, ...ok.map(file => ({ file, preview: URL.createObjectURL(file) }))]); return; }
    await this.run(async () => { for (const f of ok) await this.api.uploadImage(this.productId(), f); await this.loadProduct(); if (ok.length) this.notice.set(`${ok.length} image${ok.length > 1 ? 's' : ''} added.`); });
  }
  dropPending(i: number): void { const p = this.pending()[i]; URL.revokeObjectURL(p.preview); this.pending.update(a => a.filter((_, k) => k !== i)); }
  removeImage(id: string): Promise<void> { return this.run(async () => { await this.api.del(`/products/${this.productId()}/images/${id}`); await this.loadProduct(); }); }

  // ---- variant rows
  newRow(): void { this.rows.update(r => [...r, emptyRow()]); }
  removeRow(i: number): void { this.rows.update(r => r.filter((_, k) => k !== i)); }
  edit(i: number, key: RowKey, value: string): void { this.rows.update(rs => rs.map((r, k) => (k === i ? { ...r, [key]: value, dirty: true } : r))); }

  /** combinations ticked in the builder: new product -> add rows; existing product -> create them on the server */
  onBuilt(built: BuiltVariant[]): void {
    if (!built.length) return;
    if (this.isNew()) {
      this.rows.update(r => [...r, ...built.map(b => ({ ...emptyRow(), sku: b.sku, color: b.color, size: b.size }))]);
      this.notice.set(`${built.length} variant${built.length > 1 ? 's' : ''} added. Check the SKUs and add barcodes if you have them.`);
      return;
    }
    void this.run(async () => {
      await this.api.post(`/products/${this.productId()}/variants/bulk`, { variants: built.map(b => ({ sku: b.sku, color: b.color, size: b.size })) });
      await this.loadProduct(); this.notice.set(`${built.length} variant${built.length > 1 ? 's' : ''} added.`);
    });
  }

  // ---- validation + payloads
  private detailsError(): string | null {
    const f = this.f();
    if (!f.name.trim()) return 'Product name is required.';
    const selling = num(f.sellingPrice);
    if (selling === null || selling < 0) return 'Selling price must be a number, 0 or more.';
    if (f.purchasePrice.trim() !== '' && (num(f.purchasePrice) === null || num(f.purchasePrice)! < 0)) return 'Purchase price must be a number, 0 or more.';
    const mrp = f.mrp.trim() === '' ? null : num(f.mrp);
    if (f.mrp.trim() !== '' && (mrp === null || mrp < 0)) return 'MRP must be a number, 0 or more.';
    if (mrp !== null && selling > mrp) return 'Selling price cannot be higher than the MRP.';
    const d = f.discountPercent.trim() === '' ? null : num(f.discountPercent);
    if (f.discountPercent.trim() !== '' && (d === null || d < 0 || d > 100)) return 'Discount must be between 0 and 100.';
    if (!/^[A-Z]{3}$/.test(f.currency)) return 'Currency must be a 3-letter code such as INR.';
    return null;
  }
  private variantsError(): string | null {
    const rows = this.rows();
    if (rows.some(r => !r.sku.trim())) return 'Every variant needs a SKU.';
    const skus = rows.map(r => r.sku.trim().toLowerCase());
    if (new Set(skus).size !== skus.length) return 'Two variants have the same SKU.';
    const bars = rows.map(r => r.barcode.trim()).filter(Boolean);
    if (new Set(bars).size !== bars.length) return 'Two variants have the same barcode.';
    const combos = rows.filter(r => r.color.trim() || r.size.trim()).map(r => `${r.color.trim().toLowerCase()}|${r.size.trim().toLowerCase()}`);
    if (new Set(combos).size !== combos.length) return 'Two variants have the same colour and size.';
    return null;
  }
  private productBody() {
    const e = this.detailsError(); if (e) throw new ApiError(0, e);
    const f = this.f(); const attributes: AttrMap = {};
    for (const a of this.attrs()) if (a.key.trim() && a.value.trim()) attributes[a.key.trim()] = a.value.trim();
    return { name: f.name.trim(), description: f.description.trim() || null, brandId: f.brandId || null, categoryId: f.categoryId || null, taxPercent: f.taxPercent.trim() ? num(f.taxPercent) : null,
      supplierId: f.supplierId || null, productType: orNull(f.productType), gender: f.gender || null, purchasePrice: f.purchasePrice.trim() ? num(f.purchasePrice) : null,
      sellingPrice: num(f.sellingPrice), mrp: f.mrp.trim() ? num(f.mrp) : null, discountPercent: f.discountPercent.trim() ? num(f.discountPercent) : null,
      currency: f.currency, productCode: orNull(f.productCode), manufacturer: orNull(f.manufacturer), attributes, status: f.status };
  }
  private variantBody(r: Row) {
    return { sku: r.sku.trim(), barcode: orNull(r.barcode), size: orNull(r.size), color: orNull(r.color), material: orNull(r.material), style: orNull(r.style) };
  }
  private async run(fn: () => Promise<void>): Promise<void> {
    this.saving.set(true); this.error.set('');
    try { await fn(); } catch (e) { this.fail(e); } finally { this.saving.set(false); }
  }

  // ---- wizard
  next(): void {
    this.error.set(''); this.notice.set('');
    if (this.step() === 1) { const e = this.detailsError(); if (e) { this.error.set(e); return; } this.step.set(2); return; }
    if (this.step() === 2) {
      const e = this.variantsError(); if (e) { this.error.set(e); return; }
      this.step.set(3); void this.checkDuplicates();
    }
  }
  back(): void { this.error.set(''); this.step.update(s => Math.max(1, s - 1)); }

  private async checkDuplicates(): Promise<void> {
    this.checking.set(true); this.checked.set(false); this.conflicts.set([]);
    try {
      const rows = this.rows();
      const r = await this.api.post<{ conflicts: Conflict[] }>('/variants/check', { skus: rows.map(x => x.sku.trim()), barcodes: rows.map(x => x.barcode.trim()).filter(Boolean) });
      this.conflicts.set(r.conflicts); this.checked.set(true);
    } catch (e) { this.fail(e); } finally { this.checking.set(false); }
  }

  create(): Promise<void> {
    return this.run(async () => {
      const body = this.productBody();
      if (body.status === 'active' && this.rows().length === 0) throw new ApiError(0, 'An active product needs at least one variant. Save it as Draft, or add a variant.');
      const vErr = this.variantsError(); if (vErr) throw new ApiError(0, vErr);
      const variants = this.rows().filter(r => r.sku.trim()).map(r => this.variantBody(r));
      const p = await this.api.post<Product>('/products', { ...body, variants });
      // images go up after the product exists; a failed upload must not lose the product
      const failed: string[] = [];
      for (const im of this.pending()) { try { await this.api.uploadImage(p.id, im.file); } catch { failed.push(im.file.name); } }
      this.saved.emit({ id: p.id, warning: failed.length ? `The product was created, but these images could not be uploaded: ${failed.join(', ')}. Open Edit to add them again.` : undefined });
    });
  }

  // ---- editing an existing product
  saveProduct(): Promise<void> { return this.run(async () => { await this.api.put(`/products/${this.productId()}`, this.productBody()); await this.loadProduct(); this.notice.set('Details saved.'); }); }
  saveRow(i: number): Promise<void> {
    return this.run(async () => {
      const r = this.rows()[i]; if (!r.sku.trim()) throw new ApiError(0, 'A variant needs a SKU.');
      await this.api.put(`/variants/${r.id}`, this.variantBody(r)); await this.loadProduct(); this.notice.set(`Variant ${r.sku} saved.`);
    });
  }
  addRow(i: number): Promise<void> {
    return this.run(async () => {
      const r = this.rows()[i]; if (!r.sku.trim()) throw new ApiError(0, 'A variant needs a SKU.');
      await this.api.post(`/products/${this.productId()}/variants`, this.variantBody(r));
      this.rows.update(rs => rs.filter((_, k) => k !== i)); // the saved copy comes back from the server
      await this.loadProduct(); this.notice.set(`Variant ${r.sku} added.`);
    });
  }
  archive(): Promise<void> | void {
    if (!this.confirmArchive()) { this.confirmArchive.set(true); return; }
    return this.run(async () => { await this.api.del(`/products/${this.productId()}`); this.saved.emit({ id: this.productId() }); });
  }
}
