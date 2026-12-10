import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Toast } from '../ui/kit';
import { ApiError, Brand, CatalogApi, Category, Conflict, GENDER_LABEL, Gender, IMAGE_TYPES, MAX_IMAGE_MB, Product, Suggestion, num, val } from './catalog-api';

interface Img { file: File; url: string }
interface VRow { color: string; size: string; sku: string; barcode: string; price: string }
interface Draft {
  uid: number; images: Img[]; ai: 'idle' | 'reading' | 'done' | 'error'; aiError: string; sug: Suggestion | null; aiUsed: boolean; reviewed: boolean;
  name: string; description: string; brandId: string; categoryId: string; gender: string; material: string; style: string; productCode: string;
  colors: string; sizes: string; variants: VRow[]; selling: string; mrp: string; cost: string;
  saved: { id: string; status: string } | null; saving: boolean; conflicts: Conflict[];
}
const STEPS = ['Photos', 'Identify', 'Variants', 'Details', 'Preview', 'Save'];
const MAX_IMAGES = 8;

/**
 * Catalog Mode: add several products quickly. Photos -> AI suggestions (optional, never trusted) -> variant matrix ->
 * details and prices (typed by the owner) -> preview -> save as Draft or Pending review. Activation happens later in the catalogue
 * and the server refuses to activate an incomplete product.
 */
@Component({
  standalone: true, imports: [RouterLink], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="page-head"><div><h1>Catalog Mode</h1><p>Add products from photos. AI only suggests; you confirm every detail and enter every price.</p></div>
    <a class="btn ghost" routerLink="/catalogue">← Catalogue</a></div>
  @if (error()) { <div class="error-box" role="alert">{{ error() }}</div> }

  <div class="actions">
    @for (d of drafts(); track d.uid; let i = $index) {
      <button class="btn sm" [class.ghost]="i !== cur()" (click)="cur.set(i)">{{ d.name || 'Product ' + (i + 1) }} @if (d.saved) { ✓ }</button>
    }
    <button class="btn sm ghost" (click)="addDraft()">+ New product</button>
  </div>
  <div class="steps" role="tablist">
    @for (s of steps; track s; let i = $index) { <button role="tab" [class.on]="i === step()" [class.done]="i < step()" (click)="step.set(i)">{{ i + 1 }}. {{ s }}</button> }
  </div>

  @if (d(); as d) {
  @if (d.saved) {
    <div class="card"><h2>Saved as {{ label(d.saved.status) }}</h2><p>Open the product to review it. To make it active it needs a category, a price above 0 and an active variant; the server checks this.</p>
      <div class="actions"><a class="btn accent" [routerLink]="['/catalogue', d.saved.id]">Open product</a><button class="btn ghost" (click)="addDraft()">Add another product</button></div></div>
  } @else {
  @switch (step()) {
    @case (0) {
      <div class="card"><h2>1. Upload product photos</h2>
        <div class="actions"><label class="btn accent">Choose photos<input type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif" (change)="addImages($event, false)"></label>
        <label class="btn ghost">One product per photo<input type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif" (change)="addImages($event, true)"></label>
        </div>
        <p class="muted small">JPEG, PNG, WebP or GIF, up to {{ maxMb }} MB each, up to {{ maxImages }} photos per product. The first photo is the main image.</p>
        <div class="tile-grid">
          @for (im of d.images; track im.url; let i = $index) {
            <div class="tile"><img [src]="im.url" [alt]="im.file.name">
              <div class="bar"><span>{{ i === 0 ? 'Main' : '#' + (i + 1) }}</span><span>
                @if (i > 0) { <button class="btn sm ghost" (click)="makeMain(i)">Make main</button> }
                <label class="btn sm ghost">Replace<input type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif" (change)="replaceImage($event, i)"></label>
                <button class="btn sm ghost" (click)="removeImage(i)" aria-label="Remove photo">✕</button></span></div></div>
          } @empty { <p class="muted">No photos yet. You can also skip photos and continue; add them later.</p> }
        </div></div>
    }
    @case (1) {
      <div class="card"><h2>2. Identify the product <small>optional AI suggestions from the main photo</small></h2>
        @if (aiConfigured() === false) { <div class="note warn">AI is not configured on the server (set GEMINI_API_KEY or ANTHROPIC_API_KEY). Continue and enter the details yourself.</div> }
        @if (!d.images.length) { <p class="muted">Add a photo in step 1 to use AI, or continue manually.</p> }
        @else {
          <div class="actions"><button class="btn accent" [disabled]="aiConfigured() !== true || d.ai === 'reading'" (click)="identify()">{{ d.ai === 'reading' ? 'Looking at the photo…' : d.sug ? 'Identify again' : 'Identify from photo' }}</button></div>
        }
        @if (d.ai === 'error') { <div class="error-box">{{ d.aiError }}</div> }
        @if (d.sug; as s) {
          <div class="sugg"><b>AI suggestion — not confirmed.</b> Use what is right, change the rest. Sizes are only suggested when printed on the product.</div>
          <dl class="kv"><dt>Name</dt><dd>{{ s.name || '—' }}</dd><dt>Category</dt><dd>{{ s.category.text || '—' }}{{ s.category.matchedId ? '' : (s.category.text ? ' (not in your categories)' : '') }}</dd>
            <dt>Brand</dt><dd>{{ s.brand.text || 'not identifiable' }}{{ s.brand.text && !s.brand.matchedId ? ' (not in your brands)' : '' }}</dd><dt>Colour</dt><dd>{{ s.color || '—' }}</dd>
            <dt>Material</dt><dd>{{ s.material || '—' }}</dd><dt>Style</dt><dd>{{ s.style || '—' }}</dd><dt>Sizes seen</dt><dd>{{ s.sizesVisible.length ? s.sizesVisible.join(', ') : 'none visible' }}</dd></dl>
          @if (s.review.length) { <div class="note warn">The AI was unsure about: <b>{{ s.review.join(', ') }}</b>.</div> }
          <div class="actions"><button class="btn" (click)="applySuggestion()">Fill empty fields with these suggestions</button></div>
        }</div>
    }
    @case (2) {
      <div class="card"><h2>3. Variants <small>size × colour</small></h2>
        <div class="form-grid">
          <label class="fld">Colours <span class="hint">comma separated</span><input class="field" [value]="d.colors" (input)="patch({ colors: v($event) })" placeholder="Black, White"></label>
          <label class="fld">Sizes <span class="hint">comma separated</span><input class="field" [value]="d.sizes" (input)="patch({ sizes: v($event) })" placeholder="6, 7, 8, 9"></label>
        </div>
        <div class="actions"><button class="btn accent" (click)="generate()">Generate variant matrix</button>
          <span class="muted small">Existing rows keep their SKU, barcode and price. Missing combinations are added.</span></div>
        @if (d.variants.length) {
          <div class="actions"><label class="fld" style="grid-auto-flow:column;align-items:center;gap:8px">Set price on all rows<input class="field" type="number" min="0" step="0.01" #bp placeholder="leave empty = product price"></label>
            <button class="btn sm ghost" (click)="bulkPrice(bp.value)">Apply</button><button class="btn sm ghost" (click)="regenSkus()">Regenerate SKUs</button></div>
          <div class="table-wrap"><table class="matrix"><thead><tr><th>Colour</th><th>Size</th><th>SKU *</th><th>Barcode</th><th>Price <span class="muted small">(optional)</span></th><th></th></tr></thead>
            <tbody>@for (r of d.variants; track $index; let i = $index) {
              <tr [class.miss]="!r.sku.trim()"><td><input class="field" [value]="r.color" (change)="setV(i, 'color', v($event))"></td><td><input class="field" [value]="r.size" (change)="setV(i, 'size', v($event))"></td>
                <td><input class="field" [value]="r.sku" (change)="setV(i, 'sku', v($event))" aria-label="SKU"></td><td><input class="field" [value]="r.barcode" (change)="setV(i, 'barcode', v($event))" aria-label="Barcode"></td>
                <td><input class="field" type="number" min="0" step="0.01" [value]="r.price" (change)="setV(i, 'price', v($event))" aria-label="Variant price"></td>
                <td><button class="btn sm ghost" (click)="removeV(i)" aria-label="Remove variant">✕</button></td></tr> }</tbody></table></div>
        }</div>
    }
    @case (3) {
      <div class="card"><h2>4. Product information</h2>
        <div class="form-grid">
          <label class="fld wide" [class.miss]="!d.name.trim()">Name *<input class="field" [value]="d.name" (input)="patch({ name: v($event) })"></label>
          <label class="fld">Brand<select class="field" (change)="patch({ brandId: v($event) })"><option value="">— none —</option>@for (b of brands(); track b.id) { <option [value]="b.id" [selected]="b.id === d.brandId">{{ b.name }}</option> }</select></label>
          <label class="fld" [class.miss]="!d.categoryId">Category <span class="hint">needed for review</span><select class="field" (change)="patch({ categoryId: v($event) })"><option value="">— choose —</option>@for (k of categories(); track k.id) { <option [value]="k.id" [selected]="k.id === d.categoryId">{{ k.name }}</option> }</select></label>
          <label class="fld">Gender<select class="field" (change)="patch({ gender: v($event) })"><option value="">Not applicable</option>@for (g of genders; track g) { <option [value]="g" [selected]="g === d.gender">{{ genderLabel[g] }}</option> }</select></label>
          <label class="fld">Material<input class="field" [value]="d.material" (input)="patch({ material: v($event) })"></label>
          <label class="fld">Style<input class="field" [value]="d.style" (input)="patch({ style: v($event) })"></label>
          <label class="fld">Product ID<input class="field" [value]="d.productCode" (input)="patch({ productCode: v($event) })"></label>
          <label class="fld" [class.miss]="!(num(d.selling) !== null && num(d.selling)! > 0)">Selling price * <span class="hint">you enter this</span><input class="field" type="number" min="0" step="0.01" [value]="d.selling" (input)="patch({ selling: v($event) })"></label>
          <label class="fld">MRP<input class="field" type="number" min="0" step="0.01" [value]="d.mrp" (input)="patch({ mrp: v($event) })"></label>
          <label class="fld">Cost price<input class="field" type="number" min="0" step="0.01" [value]="d.cost" (input)="patch({ cost: v($event) })"></label>
          <label class="fld wide">Description<textarea class="field" rows="3" [value]="d.description" (input)="patch({ description: v($event) })"></textarea></label>
        </div></div>
    }
    @case (4) {
      <div class="card"><h2>5. Preview</h2>
        <div class="pcard">
          <div>@if (d.images[0]; as m) { <img class="ai-img" [src]="m.url" alt="Main photo"> } @else { <div class="empty-box">No photo</div> }
            <div class="tile-grid" style="grid-template-columns:repeat(4,1fr)">@for (im of d.images.slice(1); track im.url) { <img [src]="im.url" alt="" style="width:100%;height:46px;object-fit:cover;border-radius:6px"> }</div></div>
          <div><h3>{{ d.name || 'Unnamed product' }}</h3>
            <p class="muted">{{ brandName() || 'No brand' }} · {{ categoryName() || 'No category' }}{{ d.gender ? ' · ' + gl(d.gender) : '' }}</p>
            <p><b>{{ d.selling ? d.selling : '—' }}</b>{{ d.mrp ? ' · MRP ' + d.mrp : '' }}</p>
            <p class="small">{{ attrs(d) }}</p><p>{{ d.description }}</p>
            <h4>{{ d.variants.length }} variant(s)</h4>
            <div class="table-wrap"><table><thead><tr><th>Colour</th><th>Size</th><th>SKU</th><th>Barcode</th><th class="num">Price</th></tr></thead>
              <tbody>@for (r of d.variants; track $index) { <tr><td>{{ r.color || '—' }}</td><td>{{ r.size || '—' }}</td><td>{{ r.sku }}</td><td>{{ r.barcode || '—' }}</td><td class="num">{{ r.price || 'product price' }}</td></tr> }</tbody></table></div></div></div>
        @if (problemsDraft().length) { <div class="note warn"><b>Needed before Pending review:</b><ul>@for (p of problemsDraft(); track p) { <li>{{ p }}</li> }</ul></div> }
        @if (d.conflicts.length) { <div class="error-box"><b>Already in your catalogue:</b><ul>@for (c of d.conflicts; track c.value) { <li>{{ c.kind }} {{ c.value }} belongs to “{{ c.productName }}”</li> }</ul></div> }
        @if (d.aiUsed) { <label class="sugg" style="display:block"><input type="checkbox" [checked]="d.reviewed" (change)="patch({ reviewed: $any($event.target).checked })"> I have checked every AI-suggested detail against the real product.</label> }
      </div>
    }
    @case (5) {
      <div class="card"><h2>6. Save</h2>
        <p>Saving does not create stock or sales. Active products are chosen later, from the catalogue.</p>
        <div class="actions">
          <button class="btn ghost" [disabled]="d.saving || !canDraft()" (click)="save('draft')">{{ d.saving ? 'Saving…' : 'Save as Draft' }}</button>
          <button class="btn accent" [disabled]="d.saving || problemsDraft().length > 0 || (d.aiUsed && !d.reviewed)" (click)="save('pending_review')">{{ d.saving ? 'Saving…' : 'Save as Pending review' }}</button></div>
        @if (!canDraft()) { <p class="muted">Draft needs a name and a selling price. Go back to step 4.</p> }
        @else if (problemsDraft().length) { <p class="muted">Pending review needs: {{ problemsDraft().join('; ') }}.</p> }
        @else if (d.aiUsed && !d.reviewed) { <p class="muted">Confirm in step 5 that you checked the AI-suggested details.</p> }
      </div>
    }
  }
  <div class="actions"><button class="btn ghost" [disabled]="step() === 0" (click)="go(-1)">Back</button><button class="btn" [disabled]="step() === steps.length - 1" (click)="go(1)">Next</button></div>
  }
  }`,
})
export class CatalogModePage implements OnInit, OnDestroy {
  private api = inject(CatalogApi); private toast = inject(Toast);
  readonly steps = STEPS; readonly v = val; readonly num = num; readonly maxMb = MAX_IMAGE_MB; readonly maxImages = MAX_IMAGES;
  readonly genders: Gender[] = ['men', 'women', 'unisex', 'kids']; readonly genderLabel = GENDER_LABEL;
  step = signal(0); cur = signal(0); error = signal('');
  drafts = signal<Draft[]>([]); brands = signal<Brand[]>([]); categories = signal<Category[]>([]); aiConfigured = signal<boolean | null>(null);
  d = computed(() => this.drafts()[this.cur()] ?? null);
  brandName = computed(() => this.brands().find((b) => b.id === this.d()?.brandId)?.name);
  categoryName = computed(() => this.categories().find((c) => c.id === this.d()?.categoryId)?.name);
  private uid = 0;

  async ngOnInit() {
    this.addDraft();
    try {
      const [b, c] = await Promise.all([this.api.get<Brand[]>('/brands'), this.api.get<Category[]>('/categories')]);
      this.brands.set(b); this.categories.set(c);
      this.aiConfigured.set((await this.api.get<{ configured: boolean }>('/ai/status')).configured);
    } catch (e) { this.aiConfigured.set(false); this.error.set(e instanceof ApiError ? e.pretty : String(e)); }
  }
  ngOnDestroy() { for (const d of this.drafts()) for (const i of d.images) URL.revokeObjectURL(i.url); }

  private blank(): Draft {
    return { uid: ++this.uid, images: [], ai: 'idle', aiError: '', sug: null, aiUsed: false, reviewed: false, name: '', description: '', brandId: '', categoryId: '', gender: '', material: '', style: '', productCode: '',
      colors: '', sizes: '', variants: [], selling: '', mrp: '', cost: '', saved: null, saving: false, conflicts: [] };
  }
  addDraft() { this.drafts.update((a) => [...a, this.blank()]); this.cur.set(this.drafts().length - 1); this.step.set(0); }
  patch(p: Partial<Draft>) { const i = this.cur(); this.drafts.update((a) => a.map((x, j) => (j === i ? { ...x, ...p } : x))); }
  attrs(d: Draft) { return [d.material, d.style].filter((x) => x).join(' · '); }
  gl(g: string) { return GENDER_LABEL[g as Gender] ?? g; }
  label(s: string) { return s === 'pending_review' ? 'Pending review' : 'Draft'; }
  go(n: number) { this.step.update((s) => Math.max(0, Math.min(STEPS.length - 1, s + n))); if (this.step() === 4) void this.checkConflicts(); }

  // ---- step 1
  private accept(f: File): string | null {
    if (!IMAGE_TYPES.includes(f.type)) return `${f.name}: use a JPEG, PNG, WebP or GIF image.`;
    if (f.size > MAX_IMAGE_MB * 1024 * 1024) return `${f.name} is larger than ${MAX_IMAGE_MB} MB.`;
    return null;
  }
  addImages(e: Event, split: boolean) {
    const input = e.target as HTMLInputElement; const files = [...(input.files ?? [])]; input.value = ''; this.error.set('');
    const ok: Img[] = [];
    for (const f of files) { const m = this.accept(f); if (m) this.error.set(m); else ok.push({ file: f, url: URL.createObjectURL(f) }); }
    if (!ok.length) return;
    if (split) {
      for (const im of ok) {
        const cur = this.d();
        if (cur && !cur.images.length && !cur.name && !cur.saved) this.patch({ images: [im] });
        else { this.drafts.update((a) => [...a, { ...this.blank(), images: [im] }]); this.cur.set(this.drafts().length - 1); }
      }
    } else {
      const room = MAX_IMAGES - (this.d()?.images.length ?? 0);
      if (ok.length > room) { this.error.set(`At most ${MAX_IMAGES} photos per product.`); ok.slice(room).forEach((i) => URL.revokeObjectURL(i.url)); }
      this.patch({ images: [...(this.d()?.images ?? []), ...ok.slice(0, room)], sug: null, ai: 'idle' });
    }
  }
  replaceImage(e: Event, i: number) {
    const input = e.target as HTMLInputElement; const f = input.files?.[0]; input.value = ''; if (!f) return;
    const m = this.accept(f); if (m) { this.error.set(m); return; }
    const cur = this.d()!; URL.revokeObjectURL(cur.images[i].url);
    this.patch({ images: cur.images.map((x, j) => (j === i ? { file: f, url: URL.createObjectURL(f) } : x)), ...(i === 0 ? { sug: null, ai: 'idle' as const } : {}) });
  }
  removeImage(i: number) { const cur = this.d()!; URL.revokeObjectURL(cur.images[i].url); this.patch({ images: cur.images.filter((_, j) => j !== i), ...(i === 0 ? { sug: null, ai: 'idle' as const } : {}) }); }
  makeMain(i: number) { const im = [...this.d()!.images]; const [m] = im.splice(i, 1); this.patch({ images: [m, ...im], sug: null, ai: 'idle' }); }

  // ---- step 2
  async identify() {
    const cur = this.d()!; if (!cur.images[0]) return;
    this.patch({ ai: 'reading', aiError: '' });
    try { const s = await this.api.suggest(cur.images[0].file); this.patch({ ai: 'done', sug: s }); }
    catch (e) { this.patch({ ai: 'error', aiError: e instanceof ApiError ? e.pretty : String(e) }); }
  }
  applySuggestion() {
    const cur = this.d()!, s = cur.sug!; const p: Partial<Draft> = { aiUsed: true, reviewed: false };
    if (!cur.name && s.name) p.name = s.name;
    if (!cur.description && s.description) p.description = s.description;
    if (!cur.brandId && s.brand.matchedId) p.brandId = s.brand.matchedId;
    if (!cur.categoryId && s.category.matchedId) p.categoryId = s.category.matchedId;
    if (!cur.gender && s.gender) p.gender = s.gender;
    if (!cur.material && s.material) p.material = s.material;
    if (!cur.style && s.style) p.style = s.style;
    if (!cur.colors && s.color) p.colors = s.color;
    if (!cur.sizes && s.sizesVisible.length) p.sizes = s.sizesVisible.join(', ');
    this.patch(p); this.toast.ok('Empty fields filled. Check each one in the next steps.');
  }

  // ---- step 3
  private list(s: string) { return [...new Set(s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))]; }
  private sku(cur: Draft, color: string, size: string, taken: Set<string>): string {
    const base = (cur.productCode || (this.brandName() ?? '').slice(0, 3) + cur.name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'P';
    let s = [base, color.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3), size.toUpperCase().replace(/[^A-Z0-9.]/g, '')].filter(Boolean).join('-'), n = 2; const root = s;
    while (taken.has(s.toLowerCase())) s = `${root}-${n++}`;
    return s;
  }
  generate() {
    const cur = this.d()!; const colors = this.list(cur.colors), sizes = this.list(cur.sizes);
    if (!colors.length && !sizes.length) { this.error.set('Enter at least one colour or size.'); return; }
    this.error.set('');
    const rows = [...cur.variants]; const key = (c: string, s: string) => (c + '|' + s).toLowerCase(); const have = new Set(rows.map((r) => key(r.color, r.size)));
    const taken = new Set(rows.map((r) => r.sku.toLowerCase()));
    for (const c of colors.length ? colors : ['']) for (const s of sizes.length ? sizes : ['']) {
      if (have.has(key(c, s))) continue;
      const sku = this.sku(cur, c, s, taken); taken.add(sku.toLowerCase()); rows.push({ color: c, size: s, sku, barcode: '', price: '' });
    }
    this.patch({ variants: rows });
  }
  regenSkus() { const cur = this.d()!; const taken = new Set<string>(); this.patch({ variants: cur.variants.map((r) => { const sku = this.sku(cur, r.color, r.size, taken); taken.add(sku.toLowerCase()); return { ...r, sku }; }) }); }
  setV(i: number, k: keyof VRow, value: string) { this.patch({ variants: this.d()!.variants.map((r, j) => (j === i ? { ...r, [k]: value.trim() } : r)) }); }
  removeV(i: number) { this.patch({ variants: this.d()!.variants.filter((_, j) => j !== i) }); }
  bulkPrice(p: string) { this.patch({ variants: this.d()!.variants.map((r) => ({ ...r, price: p.trim() })) }); }

  // ---- steps 5-6
  problemsDraft = computed(() => {
    const cur = this.d(); if (!cur) return [] as string[];
    const out: string[] = []; const sp = num(cur.selling), mrp = num(cur.mrp);
    if (!cur.name.trim()) out.push('product name');
    if (sp === null || sp <= 0) out.push('selling price above 0');
    if (sp !== null && mrp !== null && sp > mrp) out.push('selling price is above MRP');
    if (!cur.categoryId) out.push('category');
    if (!cur.images.length) out.push('at least one photo');
    if (!cur.variants.length) out.push('at least one variant');
    const skus = cur.variants.map((r) => r.sku.toLowerCase()); const bcs = cur.variants.map((r) => r.barcode).filter(Boolean);
    if (cur.variants.some((r) => !r.sku)) out.push('a SKU on every variant');
    if (new Set(skus).size !== skus.length) out.push('unique SKUs');
    if (new Set(bcs).size !== bcs.length) out.push('unique barcodes');
    for (const r of cur.variants) { const vp = num(r.price); if (r.price && (vp === null || vp < 0 || (mrp !== null && vp > mrp))) { out.push(`valid price on ${r.sku || 'a variant'}`); break; } }
    if (cur.conflicts.length) out.push('SKUs/barcodes that are not already used');
    return out;
  });
  canDraft = computed(() => { const c = this.d(); const sp = c ? num(c.selling) : null; return !!c && !!c.name.trim() && sp !== null && sp >= 0 && !(num(c.mrp) !== null && sp > num(c.mrp)!); });

  async checkConflicts() {
    const cur = this.d(); if (!cur || !cur.variants.length) return;
    try {
      const r = await this.api.post<{ conflicts: Conflict[] }>('/variants/check', { skus: cur.variants.map((v) => v.sku).filter(Boolean), barcodes: cur.variants.map((v) => v.barcode).filter(Boolean) });
      this.patch({ conflicts: r.conflicts });
    } catch { /* the server re-checks on save */ }
  }

  async save(status: 'draft' | 'pending_review') {
    const cur = this.d()!; if (cur.saving) return;
    this.patch({ saving: true }); this.error.set('');
    try {
      const p = await this.api.post<Product>('/products', {
        name: cur.name.trim(), description: cur.description.trim() || null, brandId: cur.brandId || null, categoryId: cur.categoryId || null, gender: cur.gender || null,
        productCode: cur.productCode.trim() || null, sellingPrice: num(cur.selling), mrp: num(cur.mrp), purchasePrice: num(cur.cost), status,
        attributes: { ...(cur.material ? { material: cur.material } : {}), ...(cur.style ? { style: cur.style } : {}) },
        variants: cur.variants.map((r) => ({ sku: r.sku, barcode: r.barcode || null, color: r.color || null, size: r.size || null, material: cur.material || null, style: cur.style || null, price: num(r.price) })),
      });
      let failed = 0;
      for (const im of cur.images) { try { await this.api.uploadImage(p.id, im.file); } catch { failed++; } }
      this.patch({ saving: false, saved: { id: p.id, status } });
      failed ? this.toast.err(`Saved, but ${failed} photo(s) could not be uploaded. Add them from the product page.`) : this.toast.ok(`Saved “${cur.name}” as ${this.label(status)}.`);
    } catch (e) { this.patch({ saving: false }); const m = e instanceof ApiError ? e.pretty : String(e); this.error.set(m); this.toast.err(m); }
  }
}
