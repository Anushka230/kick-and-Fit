import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import { RangeService } from '../core/range';
import { dt, int, money, money0, pct } from '../core/fmt';
import { Kpi, LineChart, Pager, State, Unavailable } from '../ui/ui';

type Level = 'department' | 'category' | 'product' | 'transaction';
interface Crumb { level: 'department' | 'category' | 'product'; key: string; label: string }
const ORDER: Level[] = ['department', 'category', 'product', 'transaction'];
const NAMES: Record<string, string> = { department: 'Departments', category: 'Categories', product: 'Products (SKUs)', transaction: 'Transactions' };

/** Overall > Department > Category > Product/SKU > Transaction line. Every figure comes from /api/drill (SQL aggregation). */
@Component({
  standalone: true, imports: [FormsModule, Kpi, LineChart, State, Pager, Unavailable],
  template: `
  <div class="page-head"><div><h1>Drill-down reports</h1><p>{{ rs.label() }} · start from the whole business and click down to the individual transactions behind any figure.</p></div>
    <div class="seg" role="tablist" aria-label="Report">
      <button [class.on]="tab() === 'sales'" (click)="tab.set('sales')">Sales</button>
      <button [class.on]="tab() === 'inventory'" (click)="tab.set('inventory')">Inventory</button>
    </div>
  </div>

  <nav class="crumbs" aria-label="Drill-down path">
    <button [class.cur]="!crumbs().length" (click)="goCrumb(-1)">Overall</button>
    @for (c of crumbs(); track c.level; let i = $index) {
      <span class="sep">›</span><button [class.cur]="i === crumbs().length - 1 && level() === next(c.level)" (click)="goCrumb(i)" [title]="c.level">{{ c.label }}</button>
    }
    <span class="sep">›</span><span><b>{{ names[level()] }}</b></span>
  </nav>

  @if (tab() === 'sales') {
    <kf-state [loading]="sumLoading() && !sum()" [error]="sumError()">
    @if (sum(); as s) {
      <div class="grid g-kpi">
        <kf-kpi label="Revenue" [value]="money(s.kpis.revenue)" hint="Sales before tax, after line discounts"/>
        <kf-kpi label="Returns" [value]="money(s.kpis.returns)" [hint]="int(s.kpis.units_returned) + ' units'" [good]="false"/>
        <kf-kpi label="Net sales" [value]="money(s.kpis.net)" hint="Revenue − returns"/>
        <kf-kpi label="Units sold" [value]="int(s.kpis.units_sold)"/>
        <kf-kpi label="Transactions" [value]="int(s.kpis.orders)" hint="Closed sale invoices"/>
        <kf-kpi label="Average order value" [value]="money(s.kpis.avg_order_value)"/>
        <kf-kpi label="Gross profit" [value]="s.kpis.profit === null ? 'Not available' : money(s.kpis.profit)" [muted]="s.kpis.profit === null || s.kpis.profit_coverage_pct < 50"
          [hint]="s.kpis.profit === null ? 'No historical cost' : pct(s.kpis.profit_margin_pct) + ' margin on ' + pct(s.kpis.profit_coverage_pct) + ' of revenue'"/>
      </div>
      <div class="note">{{ s.kpis.profit_note }} Discounts in this selection: {{ money(s.kpis.discounts) }}. Line totals differ from invoice sub-totals by a few cents of POS rounding.</div>
      <div class="card"><h2>Trend <small>revenue vs returns</small></h2>
        <div class="toolbar"><div class="seg" role="group" aria-label="Group trend by">
          @for (g of grains; track g) { <button [class.on]="grain() === g" (click)="grain.set(g)">{{ g }}</button> }</div></div>
        @if (s.series.length) { <kf-line-chart [labels]="labels(s)" [series]="trend(s)" [fmt]="money0" label="Revenue trend"/> } @else { <div class="empty-box">No sales in this selection.</div> }
      </div>
    }
    </kf-state>

    <div class="toolbar">
      <div class="seg" role="group" aria-label="Group by">
        @for (l of levels; track l) { <button [class.on]="level() === l" (click)="setLevel(l)">{{ names[l] }}</button> }
      </div>
      <input class="field" placeholder="Search…" [(ngModel)]="q" (keyup.enter)="reload()" aria-label="Search">
      @if (level() === 'transaction') {
        <select class="field" [(ngModel)]="kind" (change)="reload()" aria-label="Type"><option value="">Sales &amp; returns</option><option value="SALE">Sales only</option><option value="RETURN">Returns only</option></select>
      }
      <button class="btn" (click)="reload()">Search</button>
      <span style="flex:1"></span>
      <button class="btn ghost" (click)="exportCsv()" [disabled]="exporting()" title="Transactions for the current selection (opens in Excel)">{{ exporting() ? 'Preparing…' : 'Export Excel (CSV)' }}</button>
      <button class="btn ghost" (click)="print()" title="Use Save as PDF in the print dialog">Export PDF</button>
    </div>

    @if (level() !== 'transaction') {
      <div class="grid g-2">
        <div class="card"><h2>{{ names[level()] }} by revenue <small>click a bar to drill down</small></h2>
          <kf-state [loading]="loading() && !bd()" [error]="error()" [empty]="bd()?.rows?.length === 0" emptyText="No sales for this selection.">
          @if (bd(); as b) {
            <div class="bars cbars">
              @for (r of top(b); track r.key) {
                <div class="bar-row" (click)="drill(r)" tabindex="0" (keyup.enter)="drill(r)" [title]="r.label + ': ' + money(r.revenue)">
                  <div class="bar-label">{{ r.label }}</div>
                  <div class="bar-track"><div class="bar-fill" [style.width.%]="(r.revenue / maxRev(b)) * 100" style="background:var(--s1)"></div></div>
                  <div class="bar-val">{{ money0(r.revenue) }}<small>{{ pct(r.share_pct) }}</small></div>
                </div>
              }
            </div>
          }
          </kf-state>
        </div>
        <div class="card"><h2>Rank <small>{{ sort() === 'revenue' && dir() === 'asc' ? 'lowest' : 'top' }} sellers</small></h2>
          <p class="muted">Use the column headers to sort. Sort by revenue ascending to see the lowest-selling {{ names[level()].toLowerCase() }}.</p>
          <div class="toolbar"><button class="btn sm ghost" (click)="sortBy('revenue', 'desc')">Top sellers</button><button class="btn sm ghost" (click)="sortBy('revenue', 'asc')">Lowest sellers</button></div>
        </div>
      </div>
      <div class="card">
        <kf-state [loading]="loading() && !bd()" [error]="error()" [empty]="bd()?.rows?.length === 0" emptyText="No sales for this selection.">
        @if (bd(); as b) {
          <div class="table-wrap"><table>
            <thead><tr>
              <th class="sortable" (click)="sortBy('name')">{{ label1() }}</th><th class="num sortable" (click)="sortBy('revenue')">Revenue</th>
              <th class="num sortable" (click)="sortBy('returns')">Returns</th><th class="num sortable" (click)="sortBy('net')">Net sales</th>
              <th class="num sortable" (click)="sortBy('units')">Units</th><th class="num sortable" (click)="sortBy('orders')">Orders</th>
              <th class="num">Share</th><th class="num">Profit</th></tr></thead>
            <tbody>@for (r of b.rows; track r.key) {
              <tr class="click" (click)="drill(r)" tabindex="0" (keyup.enter)="drill(r)">
                <td>{{ r.label }}@if (level() === 'product') { <br><small class="muted">SKU {{ r.key }}</small> }</td>
                <td class="num">{{ money(r.revenue) }}</td><td class="num">{{ money(r.returns) }}</td><td class="num"><b>{{ money(r.net) }}</b></td>
                <td class="num">{{ int(r.units_sold) }}</td><td class="num">{{ int(r.orders) }}</td>
                <td class="num"><span class="share" [style.width.px]="r.share_pct * 0.6"></span>{{ pct(r.share_pct) }}</td>
                <td class="num">{{ r.profit === null ? '—' : money(r.profit) }}@if (r.profit !== null) { <br><small class="muted">{{ pct(r.profit_coverage_pct) }} covered</small> }</td></tr>
            }</tbody>
            <tfoot><tr><td><b>Total</b></td><td class="num"><b>{{ money(b.totalRevenue) }}</b></td><td colspan="6"></td></tr></tfoot></table></div>
        }
        </kf-state>
      </div>
      @if (level() === 'product') {
        <kf-unavailable title="Size, colour and variant drill-down" reason="The workbook does not split products into sizes, colours or variants, so the drill path ends at the SKU (POS item id) and its transactions."
          [required]="['Size and colour values on each item in the POS item master', 'One item row per size/colour variant, or a size/colour on each invoice line']"/>
      }
    } @else {
      <div class="card">
        <kf-state [loading]="loading() && !tx()" [error]="error()" [empty]="tx()?.rows?.length === 0" emptyText="No transactions match these filters.">
        @if (tx(); as t) {
          <p class="muted">{{ int(t.total) }} lines · sales {{ money(t.totals.sales) }} · returns {{ money(t.totals.returns) }} · net {{ money(t.totals.amount) }}</p>
          <div class="table-wrap"><table>
            <thead><tr><th class="sortable" (click)="txSort('invoice')">Invoice</th><th class="sortable" (click)="txSort('date')">Date &amp; time</th>
              <th class="sortable" (click)="txSort('product')">Product</th><th>SKU</th><th>Size / colour</th><th class="num sortable" (click)="txSort('qty')">Qty</th>
              <th class="num">Price</th><th class="num">Discount</th><th class="num sortable" (click)="txSort('amount')">Total</th><th>Payment</th></tr></thead>
            <tbody>@for (r of t.rows; track r.invoice_id + '-' + r.line_number) {
              <tr class="click" (click)="open(r.invoice_id)" tabindex="0" (keyup.enter)="open(r.invoice_id)">
                <td>{{ r.invoice_id }}@if (r.kind === 'RETURN') { <span class="pill bad" style="margin-left:6px">Return</span> }</td><td>{{ dt(r.started_at) }}</td>
                <td>{{ r.product }}<br><small class="muted">{{ r.department }} · {{ r.category }}</small></td><td>{{ r.sku }}</td><td class="muted">not recorded</td>
                <td class="num">{{ r.quantity }}</td><td class="num">{{ money(r.unit_price) }}</td><td class="num">{{ money(r.discount) }}</td>
                <td class="num"><b>{{ money(r.amount) }}</b></td><td>{{ r.payment_methods || '—' }}</td></tr>
            }</tbody></table></div>
          <kf-pager [page]="t.page" [size]="t.size" [total]="t.total" (go)="goto($event)"/>
        }
        </kf-state>
      </div>
    }
  } @else {
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Group inventory by">
        @for (l of invLevels; track l) { <button [class.on]="invLevel() === l" (click)="invLevel.set(l)">{{ names[l] }}</button> }
      </div>
    </div>
    <kf-state [loading]="loading() && !inv()" [error]="error()">
    @if (inv(); as v) {
      @for (n of v.notes; track n) { <div class="note warn">{{ n }}</div> }
      <div class="grid g-2">
        <div class="card"><h2>Stock ageing <small>days since last sale, as of {{ v.asOf }}</small></h2>
          <div class="table-wrap"><table><thead><tr><th>Since last sale</th><th class="num">Products</th><th class="num">Units in stock</th></tr></thead>
          <tbody>@for (a of v.ageing; track a.bucket) { <tr><td>{{ a.bucket }}</td><td class="num">{{ int(a.products) }}</td><td class="num">{{ int(a.stock_units) }}</td></tr> }</tbody></table></div></div>
        <div class="card"><h2>Stock movement <small>units sold and returned</small></h2>
          @if (mv(); as m) {
            <div class="toolbar"><div class="seg" role="group" aria-label="Movement period">@for (g of grains; track g) { <button [class.on]="grain() === g" (click)="grain.set(g)">{{ g }}</button> }</div></div>
            <div class="table-wrap" style="max-height:260px;overflow:auto"><table><thead><tr><th>Period</th><th class="num">Sold</th><th class="num">Returned</th><th class="num">Net out</th></tr></thead>
              <tbody>@for (p of m.periods; track p.period) { <tr><td>{{ p.period }}</td><td class="num">{{ int(p.units_sold) }}</td><td class="num">{{ int(p.units_returned) }}</td><td class="num">{{ int(p.net_units_out) }}</td></tr> }</tbody></table></div>
            <p class="muted">Current stock snapshot for this selection: <b>{{ int(m.stock.closing_stock_snapshot) }}</b> units. {{ m.unavailable }}</p>
          }
        </div>
      </div>
      <div class="card"><h2>{{ names[invLevel()] }} <small>click a row to filter the whole report</small></h2>
        <div class="table-wrap"><table>
          <thead><tr><th>{{ invLevel() === 'product' ? 'Product' : invLevel() === 'category' ? 'Category' : 'Department' }}</th><th class="num">Products</th><th class="num">Units in stock</th><th class="num">Negative stock</th>
            <th class="num">Sold (90 days)</th><th class="num">Sold (all time)</th><th>Last sold</th><th class="num">Slow-moving</th><th class="num">Never sold</th></tr></thead>
          <tbody>@for (r of v.rows; track r.key) {
            <tr [class.click]="invLevel() !== 'product'" (click)="invDrill(r)"><td>{{ r.label }}</td><td class="num">{{ int(r.products) }}</td><td class="num">{{ int(r.stock_units) }}</td>
              <td class="num">{{ int(r.negative_products) }}</td><td class="num">{{ int(r.sold_last_90d) }}</td><td class="num">{{ int(r.sold_all_time) }}</td>
              <td>{{ r.last_sold || '—' }}</td><td class="num">{{ int(r.slow_moving) }}</td><td class="num">{{ int(r.never_sold) }}</td></tr>
          }</tbody></table></div></div>
      <kf-unavailable title="Inventory valuation, low-stock alerts and size/colour stock" reason="Product cost is 0 for every item, no reorder level is set, and the workbook has no size or colour on products. Stock quantities are the POS snapshot only."
        [required]="['Purchase cost per item', 'A reorder level per item', 'Stock received / adjustment records', 'Size and colour per item']"/>
    }
    </kf-state>
  }

  @if (detail(); as o) {
    <div class="drawer-bg" (click)="detail.set(null)"></div>
    <aside class="drawer" role="dialog" aria-label="Transaction detail">
      <div style="display:flex;justify-content:space-between;align-items:center"><h1 style="font-size:24px">Invoice {{ o.invoice.invoice_id }}</h1><button class="btn ghost sm" (click)="detail.set(null)">Close</button></div>
      <p><span class="pill" [class.bad]="o.invoice.kind === 'RETURN'" [class.info]="o.invoice.kind === 'SALE'">{{ o.invoice.kind === 'RETURN' ? 'Return' : 'Sale' }}</span> {{ dt(o.invoice.started_at) }}</p>
      <dl class="dl"><dt>Sub-total</dt><dd>{{ money(o.invoice.sub_total) }}</dd><dt>Tax</dt><dd>{{ money(o.invoice.tax_amount) }}</dd><dt>Grand total</dt><dd><b>{{ money(o.invoice.grand_total) }}</b></dd></dl>
      <h2>Products</h2>
      <div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Line</th></tr></thead>
        <tbody>@for (l of o.lines; track l.line_number) { <tr><td>{{ l.product_name }}<br><small class="muted">item {{ l.item_id }}</small></td><td class="num">{{ l.quantity }}</td><td class="num">{{ money(l.unit_price) }}</td><td class="num">{{ money(l.line_amount) }}</td></tr> }</tbody></table></div>
      <h2 style="margin-top:16px">Payments</h2>
      <div class="table-wrap"><table><thead><tr><th>Method</th><th class="num">Paid</th><th class="num">Net</th></tr></thead>
        <tbody>@for (x of o.payments; track x.payment_id) { <tr><td>{{ x.pay_type }}</td><td class="num">{{ money(x.pay_amount) }}</td><td class="num">{{ money(x.net_amount) }}</td></tr> }</tbody></table></div>
    </aside>
  }`,
})
export class DrillDownPage {
  private api = inject(Api); rs = inject(RangeService);
  money = money; money0 = money0; int = int; pct = pct; dt = dt; names = NAMES;
  levels: Level[] = ORDER; invLevels: Level[] = ['department', 'category', 'product'];
  grains = ['day', 'week', 'month', 'year'];

  tab = signal<'sales' | 'inventory'>('sales');
  crumbs = signal<Crumb[]>([]);
  level = signal<Level>('department');
  invLevel = signal<Level>('department');
  grain = signal('month');
  sort = signal('revenue'); dir = signal('desc');
  q = ''; kind = ''; txSortCol = 'date'; txDir = 'desc'; pageNo = 0;

  sum = signal<any>(null); bd = signal<any>(null); tx = signal<any>(null); inv = signal<any>(null); mv = signal<any>(null); detail = signal<any>(null);
  sumLoading = signal(true); sumError = signal<string | null>(null); loading = signal(true); error = signal<string | null>(null); exporting = signal(false);
  label1 = computed(() => (this.level() === 'department' ? 'Department' : this.level() === 'category' ? 'Category' : 'Product'));
  private seq = 0;

  constructor() {
    effect(() => {
      this.rs.params(); this.rs.tick(); this.tab(); this.crumbs(); this.level(); this.invLevel(); this.grain(); this.sort(); this.dir();
      if (!this.rs.customReady()) return;
      untracked(() => { this.pageNo = 0; this.load(); });
    });
  }

  private filters(): Record<string, string> {
    const f: Record<string, string> = {};
    for (const c of this.crumbs()) f[c.level] = c.key;
    return { ...this.rs.params(), ...f };
  }
  next(l: string) { return ORDER[ORDER.indexOf(l as Level) + 1]; }

  load() {
    const mine = ++this.seq, f = this.filters();
    const fail = (e: any) => { if (mine === this.seq) { this.error.set(errorText(e)); this.loading.set(false); this.sumError.set(errorText(e)); this.sumLoading.set(false); } };
    this.loading.set(true);
    if (this.tab() === 'sales') {
      this.sumLoading.set(true);
      this.api.get('/drill/summary', { ...f, grain: this.grain() }).subscribe({ next: (s) => { if (mine === this.seq) { this.sum.set(s); this.sumLoading.set(false); this.sumError.set(null); } }, error: fail });
      if (this.level() === 'transaction') {
        this.api.get('/drill/transactions', { ...f, q: this.q, kind: this.kind, sort: this.txSortCol, dir: this.txDir, page: this.pageNo, size: 25 })
          .subscribe({ next: (t) => { if (mine === this.seq) { this.tx.set(t); this.loading.set(false); this.error.set(null); } }, error: fail });
      } else {
        this.api.get('/drill/breakdown', { ...f, level: this.level(), q: this.q, sort: this.sort(), dir: this.dir() })
          .subscribe({ next: (b) => { if (mine === this.seq) { this.bd.set(b); this.loading.set(false); this.error.set(null); } }, error: fail });
      }
    } else {
      this.api.get('/drill/inventory', { ...this.invFilters(), level: this.invLevel() })
        .subscribe({ next: (v) => { if (mine === this.seq) { this.inv.set(v); this.loading.set(false); this.error.set(null); } }, error: fail });
      this.api.get('/drill/movement', { ...f, grain: this.grain() }).subscribe({ next: (m) => { if (mine === this.seq) this.mv.set(m); }, error: fail });
    }
  }
  private invFilters() { const f: Record<string, string> = {}; for (const c of this.crumbs()) f[c.level] = c.key; return f; }

  reload() { this.pageNo = 0; this.load(); }
  goto(p: number) { this.pageNo = p; this.load(); }
  setLevel(l: Level) { this.level.set(l); }
  sortBy(col: string, d?: string) { this.dir.set(d ?? (this.sort() === col && this.dir() === 'desc' ? 'asc' : 'desc')); this.sort.set(col); }
  txSort(c: string) { this.txDir = this.txSortCol === c && this.txDir === 'desc' ? 'asc' : 'desc'; this.txSortCol = c; this.reload(); }

  /** Clicking a row filters by it and moves one level down the hierarchy. */
  drill(r: any) {
    const lv = this.level();
    if (lv === 'transaction') return;
    const kept = this.crumbs().filter((c) => ORDER.indexOf(c.level) < ORDER.indexOf(lv));
    this.q = '';
    this.crumbs.set([...kept, { level: lv, key: String(r.key), label: r.label }]);
    this.level.set(this.next(lv));
  }
  invDrill(r: any) {
    const lv = this.invLevel();
    if (lv === 'product' || lv === 'transaction') return;
    this.crumbs.set([...this.crumbs().filter((c) => ORDER.indexOf(c.level) < ORDER.indexOf(lv)), { level: lv, key: String(r.key), label: r.label }]);
    this.invLevel.set(this.next(lv) as Level);
  }
  goCrumb(i: number) {
    const cs = this.crumbs();
    this.q = '';
    if (i < 0) { this.crumbs.set([]); this.level.set('department'); this.invLevel.set('department'); return; }
    this.crumbs.set(cs.slice(0, i + 1));
    this.level.set(this.next(cs[i].level)); this.invLevel.set((this.next(cs[i].level) === 'transaction' ? 'product' : this.next(cs[i].level)) as Level);
  }

  top(b: any) { return b.rows.slice(0, 12); }
  maxRev(b: any) { return Math.max(1, ...b.rows.map((r: any) => +r.revenue)); }
  labels(s: any) { return s.series.map((p: any) => s.grain === 'year' ? p.bucket.slice(0, 4) : s.grain === 'month' ? p.bucket.slice(0, 7) : p.bucket); }
  trend(s: any) { return [{ name: 'Revenue', values: s.series.map((p: any) => +p.revenue) }, { name: 'Returns', values: s.series.map((p: any) => +p.returns) }]; }

  open(id: number) { this.api.get('/orders/' + id).subscribe((o) => this.detail.set(o)); }

  exportCsv() {
    this.exporting.set(true);
    this.api.blob('/drill/transactions/export', { ...this.filters(), q: this.q, kind: this.kind }).subscribe({
      next: (b) => {
        const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'kicks-and-fits-transactions.csv'; a.click(); URL.revokeObjectURL(a.href);
        this.exporting.set(false);
      }, error: (e) => { this.error.set(errorText(e)); this.exporting.set(false); } });
  }
  print() { window.print(); }
}
