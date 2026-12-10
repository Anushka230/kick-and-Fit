import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';
import { RangeService } from '../core/range';
import { dt, int, money, money0, pct } from '../core/fmt';
import { Kpi, LineChart, State, Unavailable } from '../ui/ui';
import { Drawer } from '../ui/kit';
import { Col, DataTable, TableQuery } from '../ui/table';

type Level = 'department' | 'category' | 'product' | 'transaction';
interface Crumb { level: 'department' | 'category' | 'product'; key: string; label: string }
const ORDER: Level[] = ['department', 'category', 'product', 'transaction'];
const NAMES: Record<string, string> = { department: 'Departments', category: 'Categories', product: 'Products (SKUs)', transaction: 'Transactions' };

/** Overall > Department > Category > Product/SKU > Transaction line. Every figure comes from /api/drill (SQL aggregation). */
@Component({
  standalone: true, imports: [FormsModule, Kpi, LineChart, State, Unavailable, DataTable, Drawer],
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
      <span style="flex:1"></span>
      <button class="btn ghost" (click)="exportCsv()" [disabled]="exporting()" title="Transactions for the current selection (opens in Excel)">{{ exporting() ? 'Preparing…' : 'Export Excel (CSV)' }}</button>
      <button class="btn ghost" (click)="print()" title="Use Save as PDF in the print dialog">Export PDF</button>
    </div>

    @if (level() !== 'transaction') {
      <div class="grid">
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
      </div>
      <div class="card">
        <kf-state [loading]="loading() && !bd()" [error]="error()" [empty]="bd()?.rows?.length === 0" emptyText="No sales for this selection.">
        @if (bd(); as b) {
          <p class="muted small">Total revenue for this selection: <b>{{ money(b.totalRevenue) }}</b>. Click a row to drill down.</p>
          <kf-table [columns]="bdCols()" [rows]="b.rows" rowKey="key" [clickable]="level() !== 'transaction'" searchPlaceholder="Search…" defaultSort="revenue" [exportName]="level() + '-report.csv'" (rowClick)="drill($event)"/>
        }
        </kf-state>
      </div>
      @if (level() === 'product') {
        <kf-unavailable title="Size, colour and variant drill-down" reason="The workbook does not split products into sizes, colours or variants, so the drill path ends at the SKU (POS item id) and its transactions."
          [required]="['Size and colour values on each item in the POS item master', 'One item row per size/colour variant, or a size/colour on each invoice line']"/>
      }
    } @else {
      <div class="card">
        <kf-state [loading]="loading() && !tx()" [error]="error()">
        @if (tx(); as t) {
          <p class="muted">{{ int(t.total) }} lines · sales {{ money(t.totals.sales) }} · returns {{ money(t.totals.returns) }} · net {{ money(t.totals.amount) }}</p>
          <kf-table #tt [columns]="txCols" [rows]="t.rows" [total]="t.total" [loading]="loading()" rowKey="_k" [clickable]="true" searchPlaceholder="Search product or invoice…"
            defaultSort="date" defaultDir="desc" exportName="transactions.csv" [serverExport]="true" (query)="onTx($event)" (rowClick)="open($event.invoice_id)" (exportAll)="exportCsv()">
            <ng-container filters><select class="field" [(ngModel)]="kind" (change)="tt.go(0)" aria-label="Type"><option value="">Sales &amp; returns</option><option value="SALE">Sales only</option><option value="RETURN">Returns only</option></select></ng-container>
          </kf-table>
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
        <kf-table [columns]="invCols()" [rows]="v.rows" rowKey="key" [clickable]="invLevel() !== 'product'" searchPlaceholder="Search…" defaultSort="stock_units" exportName="inventory-report.csv" (rowClick)="invDrill($event)"/></div>
      <kf-unavailable title="Inventory valuation, low-stock alerts and size/colour stock" reason="Product cost is 0 for every item, no reorder level is set, and the workbook has no size or colour on products. Stock quantities are the POS snapshot only."
        [required]="['Purchase cost per item', 'A reorder level per item', 'Stock received / adjustment records', 'Size and colour per item']"/>
    }
    </kf-state>
  }

  <kf-drawer [open]="!!detail()" title="Transaction detail" (closed)="detail.set(null)">
    @if (detail(); as o) {
      <h2>Invoice {{ o.invoice.invoice_id }}</h2>
      <p><span class="pill" [class.bad]="o.invoice.kind === 'RETURN'" [class.info]="o.invoice.kind === 'SALE'">{{ o.invoice.kind === 'RETURN' ? 'Return' : 'Sale' }}</span> {{ dt(o.invoice.started_at) }}</p>
      <dl class="dl"><dt>Sub-total</dt><dd>{{ money(o.invoice.sub_total) }}</dd><dt>Tax</dt><dd>{{ money(o.invoice.tax_amount) }}</dd><dt>Grand total</dt><dd><b>{{ money(o.invoice.grand_total) }}</b></dd></dl>
      <h2>Products</h2>
      <div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Line</th></tr></thead>
        <tbody>@for (l of o.lines; track l.line_number) { <tr><td>{{ l.product_name }}<br><small class="muted">item {{ l.item_id }}</small></td><td class="num">{{ l.quantity }}</td><td class="num">{{ money(l.unit_price) }}</td><td class="num">{{ money(l.line_amount) }}</td></tr> }</tbody></table></div>
      <h2 style="margin-top:16px">Payments</h2>
      <div class="table-wrap"><table><thead><tr><th>Method</th><th class="num">Paid</th><th class="num">Net</th></tr></thead>
        <tbody>@for (x of o.payments; track x.payment_id) { <tr><td>{{ x.pay_type }}</td><td class="num">{{ money(x.pay_amount) }}</td><td class="num">{{ money(x.net_amount) }}</td></tr> }</tbody></table></div>
    }
  </kf-drawer>`,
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
  bdCols = computed<Col[]>(() => [
    { key: 'label', label: this.label1(), strong: true, text: (r) => r.label + (this.level() === 'product' ? ' (SKU ' + r.key + ')' : '') },
    { key: 'revenue', label: 'Revenue', num: true, value: (r) => +r.revenue, text: (r) => money(r.revenue) }, { key: 'returns', label: 'Returns', num: true, value: (r) => +r.returns, text: (r) => money(r.returns) },
    { key: 'net', label: 'Net sales', num: true, value: (r) => +r.net, text: (r) => money(r.net) }, { key: 'units_sold', label: 'Units', num: true, value: (r) => +r.units_sold, text: (r) => int(r.units_sold) },
    { key: 'orders', label: 'Orders', num: true, value: (r) => +r.orders, text: (r) => int(r.orders) }, { key: 'share_pct', label: 'Share', num: true, value: (r) => +r.share_pct, text: (r) => pct(r.share_pct) },
    { key: 'profit', label: 'Profit', num: true, value: (r) => (r.profit === null ? null : +r.profit), text: (r) => (r.profit === null ? '—' : money(r.profit)) },
  ]);
  txCols: Col[] = [
    { key: 'invoice_id', label: 'Invoice', sort: 'invoice', text: (r) => r.invoice_id + (r.kind === 'RETURN' ? ' (return)' : '') }, { key: 'started_at', label: 'Date & time', sort: 'date', text: (r) => dt(r.started_at) },
    { key: 'product', label: 'Product', sort: 'product' }, { key: 'sku', label: 'SKU', sort: false }, { key: 'quantity', label: 'Qty', num: true, sort: 'qty' },
    { key: 'unit_price', label: 'Price', num: true, sort: false, text: (r) => money(r.unit_price) }, { key: 'discount', label: 'Discount', num: true, sort: false, hidden: true, text: (r) => money(r.discount) },
    { key: 'amount', label: 'Total', num: true, sort: 'amount', strong: true, text: (r) => money(r.amount) }, { key: 'payment_methods', label: 'Payment', sort: false, text: (r) => r.payment_methods || '—' },
  ];
  invCols = computed<Col[]>(() => [
    { key: 'label', label: this.invLevel() === 'product' ? 'Product' : this.invLevel() === 'category' ? 'Category' : 'Department', strong: true },
    ...[['products', 'Products'], ['stock_units', 'Units in stock'], ['negative_products', 'Negative stock'], ['sold_last_90d', 'Sold (90 days)'], ['sold_all_time', 'Sold (all time)'], ['slow_moving', 'Slow-moving'], ['never_sold', 'Never sold']]
      .map(([k, l]): Col => ({ key: k, label: l, num: true, value: (r) => +r[k], text: (r) => int(r[k]) })),
    { key: 'last_sold', label: 'Last sold', text: (r) => r.last_sold || '—' },
  ]);
  private txq: TableQuery | null = null;
  onTx(q: TableQuery) { this.txq = q; this.q = q.q; this.txSortCol = q.sort || 'date'; this.txDir = q.dir; this.pageNo = q.page; this.txSize = q.size; this.loadTx(); }
  txSize = 25;
  private loadTx() {
    const mine = ++this.seq; this.loading.set(true);
    this.api.get('/drill/transactions', { ...this.filters(), q: this.q, kind: this.kind, sort: this.txSortCol, dir: this.txDir, page: this.pageNo, size: this.txSize }).subscribe({
      next: (t: any) => { if (mine === this.seq) { t.rows.forEach((r: any) => (r._k = r.invoice_id + '-' + r.line_number)); this.tx.set(t); this.loading.set(false); this.error.set(null); } },
      error: (e) => { if (mine === this.seq) { this.error.set(errorText(e)); this.loading.set(false); } } });
  }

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
        this.loadTx();
      } else {
        this.api.get('/drill/breakdown', { ...f, level: this.level(), sort: 'revenue', dir: 'desc' })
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
