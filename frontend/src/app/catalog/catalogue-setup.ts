import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { ApiError, Brand, Category, CatalogApi, Supplier, val } from './catalog-api';

type Kind = 'brands' | 'categories' | 'suppliers';

@Component({
  selector: 'cat-setup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head"><h1>{{ title() }}</h1><p>Used by your catalogue products.</p></div>
    @if (error()) { <div class="error-box" role="alert"><span>{{ error() }}</span><button class="link" (click)="error.set('')">Dismiss</button></div> }
    <div class="kf-cols">
      @if (show("brands")) {
      <section class="card">
        <h3>Brands <span class="pill">{{ brands().length }}</span></h3>
        @if (api.canWrite()) {
          <form class="inline" (submit)="$event.preventDefault(); addBrand()">
            <input placeholder="New brand, e.g. Nike" [value]="brandName()" (input)="brandName.set(v($event))" maxlength="120" aria-label="New brand name" />
            <button class="btn accent" [disabled]="!brandName().trim()">Add</button>
          </form>
        }
        <ul class="kf-list">
          @for (b of brands(); track b.id) {
            <li>
              @if (editing() === b.id) {
                <input [value]="editName()" (input)="editName.set(v($event))" (keydown.enter)="saveRename('brands', b.id)" (keydown.escape)="editing.set('')" aria-label="Rename" />
                <button class="btn sm primary" (click)="saveRename('brands', b.id)">Save</button><button class="btn sm" (click)="editing.set('')">Cancel</button>
              } @else {
                <span class="grow">{{ b.name }}</span>
                @if (api.canWrite()) { <button class="btn sm ghost" (click)="startRename(b.id, b.name)">Rename</button>
                  <button class="btn sm" [class.danger]="confirm() === b.id" (click)="remove('brands', b.id)">{{ confirm() === b.id ? 'Confirm delete' : 'Delete' }}</button> }
              }
            </li>
          } @empty { <li class="muted">No brands yet.</li> }
        </ul>
      </section>
      }

      @if (show("categories")) {
      <section class="card">
        <h3>Categories <span class="pill">{{ categories().length }}</span></h3>
        @if (api.canWrite()) {
          <form class="inline" (submit)="$event.preventDefault(); addCategory()">
            <input placeholder="New category" [value]="catName()" (input)="catName.set(v($event))" maxlength="120" aria-label="New category name" />
            <select [value]="catParent()" (change)="catParent.set(v($event))" aria-label="Parent category">
              <option value="">Top level</option>
              @for (c of parents(); track c.id) { <option [value]="c.id">Under {{ c.name }}</option> }
            </select>
            <button class="btn accent" [disabled]="!catName().trim()">Add</button>
          </form>
        }
        <ul class="kf-list">
          @for (c of tree(); track c.id) {
            <li [class.sub]="c.parentId">
              @if (editing() === c.id) {
                <input [value]="editName()" (input)="editName.set(v($event))" (keydown.enter)="saveRename('categories', c.id)" (keydown.escape)="editing.set('')" aria-label="Rename" />
                <button class="btn sm primary" (click)="saveRename('categories', c.id)">Save</button><button class="btn sm" (click)="editing.set('')">Cancel</button>
              } @else {
                <span class="grow">{{ c.parentId ? '↳ ' : '' }}{{ c.name }}</span>
                @if (api.canWrite()) { <button class="btn sm ghost" (click)="startRename(c.id, c.name)">Rename</button>
                  <button class="btn sm" [class.danger]="confirm() === c.id" (click)="remove('categories', c.id)">{{ confirm() === c.id ? (c.parentId ? 'Confirm delete' : 'Confirm (deletes subcategories)') : 'Delete' }}</button> }
              }
            </li>
          } @empty { <li class="muted">No categories yet.</li> }
        </ul>
      </section>
      }

      @if (show("suppliers")) {
      <section class="card">
        <h3>Suppliers <span class="pill">{{ suppliers().length }}</span></h3>
        @if (api.canWrite()) {
          <form class="inline" (submit)="$event.preventDefault(); addSupplier()">
            <input placeholder="Supplier name" [value]="supName()" (input)="supName.set(v($event))" maxlength="160" aria-label="Supplier name" />
            <input placeholder="Phone (optional)" [value]="supPhone()" (input)="supPhone.set(v($event))" maxlength="40" aria-label="Supplier phone" />
            <button class="btn accent" [disabled]="!supName().trim()">Add</button>
          </form>
        }
        <ul class="kf-list">
          @for (s of suppliers(); track s.id) {
            <li><span class="grow">{{ s.name }}@if (s.phone) { <span class="muted"> · {{ s.phone }}</span> }</span>
              @if (api.canWrite()) { <button class="btn sm" [class.danger]="confirm() === s.id" (click)="remove('suppliers', s.id)">{{ confirm() === s.id ? 'Confirm delete' : 'Delete' }}</button> }
            </li>
          } @empty { <li class="muted">No suppliers yet.</li> }
        </ul>
      </section>
      }
    </div>
  `,
})
export class KfSetup implements OnInit {
  only = input<Kind | ''>('');
  show = (k: Kind) => !this.only() || this.only() === k;
  title = () => ({ brands: 'Brands', categories: 'Categories', suppliers: 'Suppliers', '': 'Brands, categories & suppliers' })[this.only()];
  readonly api = inject(CatalogApi);
  readonly v = val;
  readonly brands = signal<Brand[]>([]); readonly categories = signal<Category[]>([]); 
  readonly suppliers = signal<Supplier[]>([]); readonly supName = signal(''); readonly supPhone = signal('');
  readonly error = signal(''); readonly editing = signal(''); readonly editName = signal(''); readonly confirm = signal('');
  readonly brandName = signal(''); readonly catName = signal(''); readonly catParent = signal(''); 
  readonly parents = computed(() => this.categories().filter(c => !c.parentId));
  /** parents first, each followed by its subcategories */
  readonly tree = computed(() => { const all = this.categories(); return this.parents().flatMap(p => [p, ...all.filter(c => c.parentId === p.id)]); });

  ngOnInit(): void { void this.load(); }
  private async load(): Promise<void> {
    await this.run(async () => {
      const [b, c, s] = await Promise.all([this.api.get<Brand[]>('/brands'), this.api.get<Category[]>('/categories'), this.api.get<Supplier[]>('/suppliers')]);
      this.brands.set(b); this.categories.set(c); this.suppliers.set(s);
    });
  }
  private async run(fn: () => Promise<void>): Promise<void> {
    try { this.error.set(''); await fn(); } catch (e) { this.error.set(e instanceof ApiError ? e.pretty : String(e)); }
  }
  async addBrand(): Promise<void> { await this.run(async () => { await this.api.post('/brands', { name: this.brandName().trim() }); this.brandName.set(''); await this.load(); }); }
  async addCategory(): Promise<void> { await this.run(async () => { await this.api.post('/categories', { name: this.catName().trim(), parentId: this.catParent() || null }); this.catName.set(''); await this.load(); }); }
  async addSupplier(): Promise<void> { await this.run(async () => { await this.api.post('/suppliers', { name: this.supName().trim(), phone: this.supPhone().trim() || null }); this.supName.set(''); this.supPhone.set(''); await this.load(); }); }
  startRename(id: string, name: string): void { this.editing.set(id); this.editName.set(name); this.confirm.set(''); }
  async saveRename(kind: Kind, id: string): Promise<void> {
    if (!this.editName().trim()) return;
    await this.run(async () => { await this.api.put(`/${kind}/${id}`, { name: this.editName().trim() }); this.editing.set(''); await this.load(); });
  }
  /** first click arms the button, second click deletes (no browser confirm dialog) */
  async remove(kind: Kind, id: string): Promise<void> {
    if (this.confirm() !== id) { this.confirm.set(id); return; }
    this.confirm.set('');
    await this.run(async () => { await this.api.del(`/${kind}/${id}`); await this.load(); });
  }
}
