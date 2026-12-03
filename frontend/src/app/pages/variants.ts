import { Component, inject } from '@angular/core';
import { Api } from '../core/api';
import { liveData } from '../core/live';
import { RangeService } from '../core/range';
import { int, money0 } from '../core/fmt';
import { Bars, State, Unavailable } from '../ui/ui';

@Component({
  standalone: true, imports: [Bars, State, Unavailable],
  template: `
  <div class="page-head"><div><h1>Size &amp; colour</h1><p>Variant analytics for sizes, colours and frequently bought variants.</p></div></div>
  <kf-state [loading]="d.loading() && !d.data()" [error]="d.error()">
  @if (d.data(); as v) {
    @if (!v.size.available) { <kf-unavailable title="Size analytics are not possible with this data" [reason]="v.size.reason" [required]="v.size.required"/> }
    @if (!v.colour.available) { <kf-unavailable title="Colour analytics are not possible with this data" [reason]="v.colour.reason" [required]="v.colour.required"/> }
    @if (v.by_size.length) {
      <div class="card"><h2>Units by size</h2><kf-bars [data]="sizes(v)" [fmt]="fmt"/></div>
    }
    <div class="note">Variants are deliberately not guessed from product names. Once the POS records size and colour on its items (for example one item per product-size-colour, or SizeGID / colour fields filled in), this page fills in automatically after the next import or sync: sales by size, best-selling sizes and colours, variant performance and size-wise stock.</div>
  }
  </kf-state>`,
})
export class VariantsPage {
  private api = inject(Api); private rs = inject(RangeService);
  fmt = (v: number) => int(v);
  d = liveData((p) => this.api.get('/variants', p));
  sizes = (v: any) => v.by_size.map((x: any) => ({ label: x.size, value: +x.units, note: money0(x.revenue) }));
}
