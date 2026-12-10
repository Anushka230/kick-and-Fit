import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output, signal } from '@angular/core';
import { val } from './catalog-api';

export interface BuiltVariant { color: string; size: string; sku: string }

const split = (s: string): string[] => {
  const seen = new Set<string>(); const out: string[] = [];
  for (const x of s.split(/[,\n;]/).map(t => t.trim()).filter(Boolean)) { if (!seen.has(x.toLowerCase())) { seen.add(x.toLowerCase()); out.push(x); } }
  return out;
};
const key = (color: string, size: string) => `${color.toLowerCase()}|${size.toLowerCase()}`;

/**
 * Pick which colour/size combinations are really sold. Nothing is generated automatically:
 * the merchant ticks the cells they want, then adds only those.
 */
@Component({
  selector: 'cat-variant-builder',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="form-grid gen">
      <label class="fld">Colours <span class="hint">comma separated</span><input [value]="colorsText()" (input)="colorsText.set(v($event)); prune()" placeholder="Black, White, Blue" /></label>
      <label class="fld">Sizes <span class="hint">comma separated</span><input [value]="sizesText()" (input)="sizesText.set(v($event)); prune()" placeholder="6, 7, 8, 9, 10" /></label>
      <label class="fld">SKU prefix<input [value]="prefix()" (input)="prefix.set(v($event))" placeholder="N-AM" /></label>
    </div>

    @if (colors().length && sizes().length) {
      <p class="muted">Tick the combinations you actually sell. Greyed cells already exist.</p>
      <div class="table-wrap"><table class="matrix">
        <thead><tr><th></th>@for (s of sizes(); track s) { <th class="center"><button class="link" type="button" (click)="toggleSize(s)" [attr.aria-label]="'Toggle size ' + s">{{ s }}</button></th> }</tr></thead>
        <tbody>
          @for (c of colors(); track c) {
            <tr><th><button class="link" type="button" (click)="toggleColor(c)" [attr.aria-label]="'Toggle colour ' + c">{{ c }}</button></th>
              @for (s of sizes(); track s) {
                <td class="center">
                  @if (exists().has(key(c, s))) { <span class="muted" title="Already a variant">✓</span> }
                  @else { <input type="checkbox" [checked]="selected().has(key(c, s))" (change)="toggle(c, s)" [attr.aria-label]="c + ' size ' + s" /> }
                </td>
              }
            </tr>
          }
        </tbody>
      </table></div>
      <div class="actions">
        <button type="button" class="btn sm" (click)="selectAll()">Select all</button>
        <button type="button" class="btn sm" (click)="selected.set(empty)" [disabled]="!selected().size">Clear</button>
        <span class="spacer"></span>
        <span class="muted">{{ selected().size }} selected</span>
        <button type="button" class="btn accent" [disabled]="!selected().size" (click)="emit()">Add {{ selected().size || '' }} variant{{ selected().size === 1 ? '' : 's' }}</button>
      </div>
    } @else {
      <p class="muted">Enter at least one colour and one size to see the grid. Products with only sizes or only colours can use "+ Add variant row" below.</p>
    }
  `,
})
export class KfVariantBuilder {
  /** colour/size pairs that already exist, so they are not offered again */
  readonly existing = input<{ color: string | null; size: string | null }[]>([]);
  readonly defaultPrefix = input('');
  readonly add = output<BuiltVariant[]>();
  readonly v = val; readonly key = key; readonly empty = new Set<string>();

  readonly colorsText = signal(''); readonly sizesText = signal('');
  readonly selected = signal<Set<string>>(new Set());
  readonly colors = computed(() => split(this.colorsText()));
  readonly sizes = computed(() => split(this.sizesText()));
  readonly exists = computed(() => new Set(this.existing().map(e => key(e.color ?? '', e.size ?? ''))));
  /** follows the product's suggestion until the merchant types their own */
  readonly prefix = linkedSignal(() => this.defaultPrefix());

  /** forget ticks for combinations that no longer exist in the grid */
  prune(): void {
    const valid = new Set(this.colors().flatMap(c => this.sizes().map(s => key(c, s))));
    this.selected.update(sel => new Set([...sel].filter(k => valid.has(k))));
  }
  toggle(c: string, s: string): void {
    this.selected.update(sel => { const n = new Set(sel); const k = key(c, s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  }
  private setMany(cells: [string, string][]): void {
    const free = cells.filter(([c, s]) => !this.exists().has(key(c, s)));
    const all = free.every(([c, s]) => this.selected().has(key(c, s)));
    this.selected.update(sel => { const n = new Set(sel); for (const [c, s] of free) { if (all) n.delete(key(c, s)); else n.add(key(c, s)); } return n; });
  }
  toggleColor(c: string): void { this.setMany(this.sizes().map(s => [c, s])); }
  toggleSize(s: string): void { this.setMany(this.colors().map(c => [c, s])); }
  selectAll(): void { this.setMany(this.colors().flatMap(c => this.sizes().map(s => [c, s] as [string, string]))); }

  emit(): void {
    // one letter per colour when that is unambiguous (B-7), otherwise three (BLA-7, BLU-7)
    const cs = this.colors(); const oneLetter = new Set(cs.map(c => c[0]?.toLowerCase())).size === cs.length;
    const out: BuiltVariant[] = [];
    for (const c of cs) for (const s of this.sizes()) {
      if (!this.selected().has(key(c, s)) || this.exists().has(key(c, s))) continue;
      const sku = [this.prefix().trim(), c.slice(0, oneLetter ? 1 : 3), s].filter(Boolean).join('-').toUpperCase().replace(/\s+/g, '');
      out.push({ color: c, size: s, sku });
    }
    this.add.emit(out);
    this.selected.set(new Set());
  }
}
