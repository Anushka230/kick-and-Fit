import { ChangeDetectionStrategy, Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError, Brand, CatalogApi, Category, GENDER_LABEL, Gender, IMAGE_TYPES, MAX_IMAGE_MB, num, Product, val } from './catalog-api';

interface Card {
  file: File; preview: string; state: 'reading' | 'ready' | 'error' | 'saved' | 'saving'; error: string; savedId?: string;
  name: string; brandId: string; brandSeen: string; categoryId: string; categorySeen: string; productType: string; gender: string; color: string; description: string;
  sizes: string; price: string; review: string[];
}
type Key = 'name' | 'brandId' | 'categoryId' | 'productType' | 'gender' | 'color' | 'description' | 'sizes' | 'price';

/**
 * AI product creation. The AI only suggests; every field is editable and nothing is saved until the owner presses
 * "Save for review". Sizes are used only when they were printed in the photo, otherwise the owner types them.
 */
@Component({
  standalone: true, imports: [RouterLink], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="page-head"><div><h1>AI product creation</h1><p>Upload product photos. The AI suggests the details; you review and edit them before anything is saved.</p></div>
    <a class="btn ghost" routerLink="/catalogue">← Catalogue</a></div>
  @if (configured() === false) {
    <div class="note warn">AI is not configured on the server. Set <b>GEMINI_API_KEY</b> (free) or <b>ANTHROPIC_API_KEY</b> on the backend service and redeploy to use this page.</div>
  }
  @if (error()) { <div class="error-box" role="alert">{{ error() }}</div> }
  <div class="card">
    <label class="btn accent" [class.disabled]="configured() !== true">Choose photos
      <input type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif" [disabled]="configured() !== true" (change)="pick($event)" /></label>
    <span class="muted"> JPEG, PNG, WebP or GIF, up to {{ maxMb }} MB each, up to 10 at a time. Saved products start as <b>Pending review</b>.</span>
  </div>

  @for (c of cards(); track c.preview; let i = $index) {
    <div class="card ai-card">
      <img class="ai-img" [src]="c.preview" [alt]="c.file.name" />
      <div class="ai-body">
        @switch (c.state) {
          @case ('reading') { <p class="muted">Reading {{ c.file.name }}…</p> }
          @case ('error') { <div class="error-box">{{ c.error }}</div><button class="btn sm" (click)="drop(i)">Remove</button> }
          @case ('saved') { <div class="note">Saved as Pending review. <a [routerLink]="['/catalogue', c.savedId]">Open product</a></div> }
          @default {
            @if (c.review.length) { <div class="note warn">Please check: <b>{{ c.review.join(', ') }}</b>. The AI was unsure or found nothing for these.</div> }
            <div class="form-grid">
              <label class="fld wide">Name *<input class="field" [value]="c.name" (input)="set(i, 'name', v($event))" /></label>
              <label class="fld">Brand<select class="field" [value]="c.brandId" (change)="set(i, 'brandId', v($event))"><option value="">— none —</option>
                @for (b of brands(); track b.id) { <option [value]="b.id" [selected]="b.id === c.brandId">{{ b.name }}</option> }</select>
                @if (c.brandSeen && !c.brandId) { <span class="hint">AI saw “{{ c.brandSeen }}”, which is not in your brands. Add it under Brands first, or leave empty.</span> }</label>
              <label class="fld">Category<select class="field" [value]="c.categoryId" (change)="set(i, 'categoryId', v($event))"><option value="">— none —</option>
                @for (k of categories(); track k.id) { <option [value]="k.id" [selected]="k.id === c.categoryId">{{ k.name }}</option> }</select>
                @if (c.categorySeen && !c.categoryId) { <span class="hint">AI saw “{{ c.categorySeen }}”, which is not in your categories.</span> }</label>
              <label class="fld">Product type<input class="field" [value]="c.productType" (input)="set(i, 'productType', v($event))" /></label>
              <label class="fld">Gender<select class="field" [value]="c.gender" (change)="set(i, 'gender', v($event))"><option value="">Not applicable</option>
                @for (g of genders; track g) { <option [value]="g" [selected]="g === c.gender">{{ genderLabel[g] }}</option> }</select></label>
              <label class="fld">Colour<input class="field" [value]="c.color" (input)="set(i, 'color', v($event))" /></label>
              <label class="fld">Selling price *<input class="field" type="number" min="0" step="0.01" [value]="c.price" (input)="set(i, 'price', v($event))" placeholder="You enter this" /></label>
              <label class="fld wide">Sizes <span class="hint">{{ c.sizes ? 'read from the photo' : 'none visible in the photo: type them if you know them, or leave empty' }}</span>
                <input class="field" [value]="c.sizes" (input)="set(i, 'sizes', v($event))" placeholder="6, 7, 8" /></label>
              <label class="fld wide">Description<textarea class="field" rows="2" [value]="c.description" (input)="set(i, 'description', v($event))"></textarea></label>
            </div>
            <div class="actions">
              <button class="btn accent" [disabled]="c.state === 'saving'" (click)="save(i)">{{ c.state === 'saving' ? 'Saving…' : 'Save for review' }}</button>
              <button class="btn ghost" (click)="drop(i)">Discard</button>
            </div>
          }
        }
      </div>
    </div>
  }`,
})
export class AiCreatePage implements OnInit, OnDestroy {
  private api = inject(CatalogApi); private router = inject(Router);
  readonly v = val; readonly maxMb = MAX_IMAGE_MB; readonly genders: Gender[] = ['men', 'women', 'unisex', 'kids']; readonly genderLabel = GENDER_LABEL;
  configured = signal<boolean | null>(null); error = signal('');
  brands = signal<Brand[]>([]); categories = signal<Category[]>([]); cards = signal<Card[]>([]);

  async ngOnInit() {
    try {
      const [s, b, c] = await Promise.all([this.api.get<{ configured: boolean }>('/ai/status'), this.api.get<Brand[]>('/brands'), this.api.get<Category[]>('/categories')]);
      this.configured.set(s.configured); this.brands.set(b); this.categories.set(c);
    } catch (e) { this.error.set(e instanceof ApiError ? e.pretty : String(e)); }
  }
  ngOnDestroy() { for (const c of this.cards()) URL.revokeObjectURL(c.preview); }

  async pick(e: Event) {
    const input = e.target as HTMLInputElement; const files = [...(input.files ?? [])].slice(0, 10); input.value = '';
    this.error.set('');
    for (const f of files) {
      if (!IMAGE_TYPES.includes(f.type) || f.size > MAX_IMAGE_MB * 1024 * 1024) { this.error.set(`${f.name}: use a JPEG, PNG, WebP or GIF under ${MAX_IMAGE_MB} MB.`); continue; }
      const card: Card = { file: f, preview: URL.createObjectURL(f), state: 'reading', error: '', name: '', brandId: '', brandSeen: '', categoryId: '', categorySeen: '', productType: '', gender: '',
        color: '', description: '', sizes: '', price: '', review: [] };
      this.cards.update((a) => [...a, card]);
      void this.read(card);
    }
  }
  private patch(card: Card, p: Partial<Card>) { this.cards.update((a) => a.map((c) => (c === card ? Object.assign(c, p) && { ...c } : c))); }
  private async read(card: Card) {
    try {
      const s = await this.api.suggest(card.file);
      this.patch(card, { state: 'ready', name: s.name ?? '', brandId: s.brand.matchedId ?? '', brandSeen: s.brand.text ?? '', categoryId: s.category.matchedId ?? '', categorySeen: s.category.text ?? '',
        productType: s.productType ?? '', gender: s.gender ?? '', color: s.color ?? '', description: s.description ?? '', sizes: s.sizesVisible.join(', '), review: s.review });
    } catch (e) { this.patch(card, { state: 'error', error: e instanceof ApiError ? e.pretty : String(e) }); }
  }
  set(i: number, k: Key, value: string) { this.cards.update((a) => a.map((c, j) => (j === i ? { ...c, [k]: value } : c))); }
  drop(i: number) { const c = this.cards()[i]; URL.revokeObjectURL(c.preview); this.cards.update((a) => a.filter((_, j) => j !== i)); }

  async save(i: number) {
    const c = this.cards()[i]; this.error.set('');
    const price = num(c.price);
    if (!c.name.trim()) { this.error.set('Give the product a name before saving.'); return; }
    if (price === null || price < 0) { this.error.set('Enter the selling price: the AI never guesses prices.'); return; }
    this.patch(c, { state: 'saving' });
    try {
      const sizes = [...new Set(c.sizes.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean))];
      const prefix = c.name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 6) || 'P';
      const tag = c.color.trim().slice(0, 3).toUpperCase();
      const variants = sizes.map((s) => ({ sku: [prefix, tag, s].filter(Boolean).join('-').toUpperCase().replace(/\s+/g, ''), color: c.color.trim() || null, size: s }));
      const p = await this.api.post<Product>('/products', { name: c.name.trim(), description: c.description.trim() || null, brandId: c.brandId || null, categoryId: c.categoryId || null,
        productType: c.productType.trim() || null, gender: c.gender || null, sellingPrice: price, status: 'pending_review', variants });
      let warn = '';
      try { await this.api.uploadImage(p.id, c.file); } catch { warn = 'The product was saved but its photo could not be uploaded.'; }
      this.patch(c, { state: 'saved', savedId: p.id });
      if (warn) this.error.set(warn);
    } catch (e) { this.patch(c, { state: 'ready' }); this.error.set(e instanceof ApiError ? e.pretty : String(e)); }
  }
}
