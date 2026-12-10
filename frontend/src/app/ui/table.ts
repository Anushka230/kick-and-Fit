import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { Badge } from './kit';
import { Search } from './kit';

export type Tone = 'good' | 'bad' | 'warn' | 'info' | 'neutral';
export interface Col<T = any> {
  key: string; label: string; num?: boolean;
  /** sort key sent to the server (server mode) or compared client-side via value(). false = not sortable */
  sort?: string | false;
  hidden?: boolean;
  value?: (r: T) => any;
  text?: (r: T) => string;
  badge?: (r: T) => { text: string; tone: Tone } | null;
  img?: (r: T) => string | null;
  strong?: boolean;
}
export interface TableQuery { q: string; sort: string; dir: 'asc' | 'desc'; page: number; size: number }
export interface BulkAction { id: string; label: string; danger?: boolean }

export const cellText = (r: any, c: Col): string => (c.text ? c.text(r) : c.badge ? (c.badge(r)?.text ?? '') : String((c.value ? c.value(r) : r[c.key]) ?? ''));
const csvCell = (s: string) => '"' + (/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"';
export function toCsv(rows: any[], cols: Col[]): string {
  return [cols.map((c) => csvCell(c.label)).join(','), ...rows.map((r) => cols.map((c) => csvCell(cellText(r, c))).join(','))].join('\r\n');
}
export function download(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * The one table used across the app. Two modes:
 *  - client mode (total not set): give it all rows; search, sort and paging happen here.
 *  - server mode (total set): give it the current page; it emits (query) whenever search/sort/page/size change.
 * Also: page size, row selection, bulk actions, column visibility, CSV export of the visible columns, loading skeleton, empty and error states.
 */
@Component({
  selector: 'kf-table', standalone: true, imports: [Badge, Search],
  template: `
  <div class="toolbar">
    @if (searchable()) { <kf-search [placeholder]="searchPlaceholder()" (changed)="onSearch($event)"/> }
    <ng-content select="[filters]"/>
    <span class="spacer"></span>
    <ng-content select="[actions]"/>
    <div class="colmenu">
      <button class="btn ghost sm" (click)="menu.set(!menu())" [attr.aria-expanded]="menu()">Columns</button>
      @if (menu()) { <div class="menu" role="menu">@for (c of columns(); track c.key) {
        <label><input type="checkbox" [checked]="!hidden().has(c.key)" (change)="toggleCol(c.key)"> {{ c.label }}</label> }</div> }
    </div>
    @if (exportName()) { <button class="btn ghost sm" [disabled]="!view().length" (click)="exportCsv()">Export CSV</button> }
  </div>
  @if (selectable() && selected().size) {
    <div class="bulkbar" role="region" aria-label="Bulk actions"><b>{{ selected().size }} selected</b>
      @for (a of bulkActions(); track a.id) { <button class="btn sm" [class.danger]="a.danger" (click)="bulk.emit({ action: a.id, rows: selectedRows() })">{{ a.label }}</button> }
      <span class="spacer"></span><button class="link" (click)="selected.set(none)">Clear selection</button></div>
  }
  @if (error()) { <div class="error-box" role="alert">{{ error() }}</div> }
  @else if (loading() && !view().length) { <div class="skeleton-block"><div class="sk"></div><div class="sk"></div><div class="sk"></div><div class="sk short"></div></div> }
  @else {
  <div class="table-wrap" [class.loading]="loading()"><table>
    <thead><tr>
      @if (selectable()) { <th class="chk"><input type="checkbox" [checked]="allOnPage()" (change)="togglePage($any($event.target).checked)" aria-label="Select all rows on this page"></th> }
      @for (c of visible(); track c.key) {
        <th [class.num]="c.num" [class.sortable]="c.sort !== false" (click)="sortBy(c)" [attr.aria-sort]="ariaSort(c)">{{ c.label }}@if (sortKey() === sortOf(c)) { {{ dir() === 'asc' ? '▲' : '▼' }} }</th> }
    </tr></thead>
    <tbody>
      @for (r of view(); track keyOf(r)) {
        <tr [class.click]="clickable()" (click)="rowClick.emit(r)" [attr.tabindex]="clickable() ? 0 : null" (keyup.enter)="rowClick.emit(r)">
          @if (selectable()) { <td class="chk" (click)="$event.stopPropagation()"><input type="checkbox" [checked]="selected().has(keyOf(r))" (change)="toggleRow(r)" aria-label="Select row"></td> }
          @for (c of visible(); track c.key) {
            <td [class.num]="c.num">
              @if (c.img) { @if (c.img(r); as u) { <img class="mini" [src]="u" alt=""> } @else { <span class="mini ph" aria-hidden="true">▣</span> } }
              @else if (c.badge) { @if (c.badge(r); as b) { <kf-badge [tone]="b.tone">{{ b.text }}</kf-badge> } }
              @else if (c.strong) { <b>{{ text(r, c) }}</b> } @else { {{ text(r, c) }} }
            </td> }
        </tr>
      } @empty { <tr><td [attr.colspan]="visible().length + (selectable() ? 1 : 0)" class="center muted pad">{{ emptyText() }}</td></tr> }
    </tbody></table></div>
  }
  <div class="pager">
    <span class="muted">{{ from() }}–{{ to() }} of {{ totalCount() }}</span>
    <label class="muted small">Rows <select class="field" [value]="size()" (change)="setSize(+$any($event.target).value)" aria-label="Rows per page">
      @for (s of pageSizes(); track s) { <option [value]="s" [selected]="s === size()">{{ s }}</option> }</select></label>
    <button class="btn sm" [disabled]="page() === 0" (click)="go(page() - 1)">Prev</button>
    <span>Page {{ page() + 1 }} / {{ pages() }}</span>
    <button class="btn sm" [disabled]="page() + 1 >= pages()" (click)="go(page() + 1)">Next</button>
  </div>`,
})
export class DataTable {
  columns = input.required<Col[]>(); rows = input<any[]>([]);
  rowKey = input<string | ((r: any) => any)>('id');
  /** set = server mode */
  total = input<number | null>(null);
  loading = input(false); error = input<string | null>(null); emptyText = input('Nothing to show.');
  selectable = input(false); bulkActions = input<BulkAction[]>([]);
  searchable = input(true); searchPlaceholder = input('Search…');
  pageSizes = input([10, 25, 50, 100]); initialSize = input(25);
  defaultSort = input(''); defaultDir = input<'asc' | 'desc'>('desc');
  exportName = input('export.csv'); serverExport = input(false); clickable = input(false);
  query = output<TableQuery>(); rowClick = output<any>(); bulk = output<{ action: string; rows: any[] }>(); exportAll = output<void>();

  q = signal(''); sortKey = signal(''); dir = signal<'asc' | 'desc'>('desc'); page = signal(0); size = signal(25);
  selected = signal<Set<any>>(new Set()); hidden = signal<Set<string>>(new Set()); menu = signal(false); readonly none = new Set<any>();
  private ready = false;

  server = computed(() => this.total() !== null);
  visible = computed(() => this.columns().filter((c) => !this.hidden().has(c.key)));
  constructor() {
    effect(() => { const cols = this.columns(); untracked(() => this.hidden.set(new Set(cols.filter((c) => c.hidden).map((c) => c.key)))); });
    effect(() => { const s = this.initialSize(), sk = this.defaultSort(), d = this.defaultDir(); untracked(() => { this.size.set(s); this.sortKey.set(sk); this.dir.set(d); if (!this.ready) { this.ready = true; this.emit(); } }); });
  }
  sortOf = (c: Col) => (c.sort === false ? '' : (c.sort || c.key));
  keyOf = (r: any) => (typeof this.rowKey() === 'function' ? (this.rowKey() as (r: any) => any)(r) : r[this.rowKey() as string]);
  text = (r: any, c: Col) => cellText(r, c);
  ariaSort = (c: Col) => (this.sortKey() === this.sortOf(c) && this.sortOf(c) ? (this.dir() === 'asc' ? 'ascending' : 'descending') : null);

  filtered = computed(() => {
    if (this.server()) return this.rows();
    const q = this.q().toLowerCase();
    let out = q ? this.rows().filter((r) => this.columns().some((c) => cellText(r, c).toLowerCase().includes(q))) : [...this.rows()];
    const col = this.columns().find((c) => this.sortOf(c) === this.sortKey());
    if (col) {
      const f = (r: any) => (col.value ? col.value(r) : r[col.key]); const m = this.dir() === 'asc' ? 1 : -1;
      out.sort((a, b) => { const x = f(a), y = f(b); if (x == null) return 1; if (y == null) return -1; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * m; });
    }
    return out;
  });
  view = computed(() => (this.server() ? this.rows() : this.filtered().slice(this.page() * this.size(), (this.page() + 1) * this.size())));
  totalCount = computed(() => (this.server() ? this.total()! : this.filtered().length));
  pages = computed(() => Math.max(1, Math.ceil(this.totalCount() / this.size())));
  from = computed(() => (this.totalCount() === 0 ? 0 : this.page() * this.size() + 1));
  to = computed(() => Math.min(this.totalCount(), (this.page() + 1) * this.size()));
  selectedRows = computed(() => this.view().filter((r) => this.selected().has(this.keyOf(r))));
  allOnPage = computed(() => this.view().length > 0 && this.view().every((r) => this.selected().has(this.keyOf(r))));

  private emit() { this.query.emit({ q: this.q(), sort: this.sortKey(), dir: this.dir(), page: this.page(), size: this.size() }); }
  private changed() { this.selected.set(new Set()); if (this.server()) this.emit(); }
  onSearch(v: string) { this.q.set(v); this.page.set(0); this.changed(); }
  sortBy(c: Col) { const k = this.sortOf(c); if (!k) return; this.dir.set(this.sortKey() === k && this.dir() === 'desc' ? 'asc' : this.sortKey() === k ? 'desc' : 'asc'); this.sortKey.set(k); this.page.set(0); this.changed(); }
  go(p: number) { this.page.set(Math.max(0, Math.min(p, this.pages() - 1))); this.changed(); }
  setSize(n: number) { this.size.set(n); this.page.set(0); this.changed(); }
  toggleRow(r: any) { const k = this.keyOf(r); this.selected.update((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; }); }
  togglePage(on: boolean) { this.selected.update((s) => { const n = new Set(s); for (const r of this.view()) on ? n.add(this.keyOf(r)) : n.delete(this.keyOf(r)); return n; }); }
  toggleCol(k: string) { this.hidden.update((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; }); }
  /** Re-send the current query (parents call this after the date range changes). */
  refresh() { this.emit(); }
  clearSelection() { this.selected.set(new Set()); }

  exportCsv() {
    if (this.server() && this.serverExport()) { this.exportAll.emit(); return; }
    download(this.exportName(), toCsv(this.server() ? this.rows() : this.filtered(), this.visible()));
  }
}
