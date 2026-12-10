import { Component, inject } from '@angular/core';
import { Api } from '../core/api';
import { liveData } from '../core/live';
import { int } from '../core/fmt';
import { Bars, Kpi, State, Unavailable } from '../ui/ui';
import { Col, DataTable } from '../ui/table';

@Component({
  standalone: true, imports: [Kpi, Bars, State, Unavailable, DataTable],
  template: `
  <div class="page-head"><div><h1>Inventory</h1><p>Stock as recorded in the POS item master. No stock quantities are changed by this dashboard.</p></div></div>
  <kf-state [loading]="d.loading() && !d.data()" [error]="d.error()">
  @if (d.data(); as v) {
    @if (v.stock_note) { <div class="note warn"><b>Stock is not reliable.</b> {{ v.stock_note }}</div> }
    <div class="grid g-kpi">
      <kf-kpi label="Total products" [value]="int(v.total_products)"/>
      <kf-kpi label="Active products" [value]="int(v.active_products)" [hint]="int(v.disabled_products) + ' disabled'"/>
      <kf-kpi label="Units in stock" [value]="int(v.stock_units_positive)" hint="Positive quantities only"/>
      <kf-kpi label="Negative stock" [value]="int(v.negative_stock_products)" hint="Sold more than received"/>
      <kf-kpi label="Out of stock" [value]="int(v.zero_stock_products)" hint="Quantity exactly 0"/>
      <kf-kpi label="Below reorder level" [value]="v.with_reorder_level ? int(v.low_stock_products) : 'Not available'" [muted]="!v.with_reorder_level" [hint]="v.with_reorder_level ? '' : 'No reorder levels set in the POS'"/>
      <kf-kpi label="Inventory value" value="Not available" [muted]="true" hint="Needs cost and reliable stock"/>
    </div>
    @if (v.reorder_note) { <kf-unavailable title="Reorder alerts cannot be produced" [reason]="v.reorder_note" [required]="['A reorder level per product in the POS item master', 'Stock received into the POS so quantities stay accurate']"/> }
    @if (v.inventory_value_note) { <div class="note">{{ v.inventory_value_note }}</div> }
    <div class="grid g-2">
      <div class="card"><h2>Stock by department <small>units, positive stock only</small></h2><kf-bars [data]="dept(v)" [fmt]="fmt"/></div>
      <div class="card"><h2>Stock by category</h2><kf-bars [data]="cat(v)" [fmt]="fmt" color="var(--s3)"/></div>
    </div>
    <kf-unavailable title="Stock by size and colour" [reason]="v.size_colour_note" [required]="['Size and colour per product variant in the POS']"/>
    @if (v.reorder.length) {
      <div class="card"><h2>Reorder requirements</h2><kf-table [columns]="cols" [rows]="v.reorder" rowKey="item_id" searchPlaceholder="Search products…" exportName="reorder.csv" [initialSize]="25"/></div>
    }
  }
  </kf-state>`,
})
export class InventoryPage {
  private api = inject(Api);
  cols: Col[] = [{ key: 'name', label: 'Product', strong: true }, { key: 'in_stock_qty', label: 'In stock', num: true }, { key: 'reorder_level', label: 'Reorder level', num: true }, { key: 'reorder_qty', label: 'Reorder qty', num: true }];
  int = int; fmt = (v: number) => int(v);
  d = liveData(() => this.api.get('/inventory'));
  dept = (v: any) => v.by_department.map((x: any) => ({ label: x.name, value: +x.stock_units, note: x.negative ? x.negative + ' negative' : '' }));
  cat = (v: any) => v.by_category.map((x: any) => ({ label: x.name, value: +x.stock_units, note: x.negative ? x.negative + ' negative' : '' }));
}
