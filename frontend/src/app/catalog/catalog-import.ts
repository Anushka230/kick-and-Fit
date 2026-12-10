import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataPage } from '../pages/data';
import { Badge } from '../ui/kit';
import { Confirm, Toast } from '../ui/kit';
import { ApiError, CatalogApi } from './catalog-api';

type Fields = Record<string, string>;
interface ImpRow { row: number; fields: Fields; errors: Record<string, string>; warnings: Record<string, string>; invoice?: 'found' | 'not_found'; selected: boolean }
interface Preview { fileHash: string; excelName: string; pdfName: string | null; matchedColumns: string[]; ignoredColumns: string[]; invoiceNote?: string; invoiceWarning?: string; invoiceLinesNotInExcel?: string[]; rows: ImpRow[] }

const COLS: [string, string][] = [['name', 'Name'], ['productCode', 'Product ID'], ['sku', 'SKU'], ['barcode', 'Barcode'], ['brand', 'Brand'], ['category', 'Category'], ['color', 'Colour'], ['size', 'Size'],
  ['material', 'Material'], ['style', 'Style'], ['gender', 'Gender'], ['purchasePrice', 'Cost'], ['mrp', 'MRP'], ['sellingPrice', 'Selling price']];
const MAX_MB = 10;

/**
 * Data Import: catalogue import from an Excel sheet and an optional invoice PDF, plus the existing POS workbook sync.
 * Flow: choose files -> preview (nothing saved) -> correct cells -> tick the confirmation -> save as DRAFT products.
 */
@Component({
  standalone: true, imports: [Badge, DataPage, RouterLink], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="page-head"><div><h1>Data import</h1><p>Bring products in from a spreadsheet and supplier invoice, or sync the POS workbook.</p></div></div>
  <div class="tabs" role="tablist">
    <button role="tab" [class.on]="tab() === 'catalogue'" (click)="tab.set('catalogue')">Product catalogue (Excel + invoice PDF)</button>
    <button role="tab" [class.on]="tab() === 'pos'" (click)="tab.set('pos')">POS workbook and sync</button>
  </div>
  @if (tab() === 'pos') { <kf-data-page/> } @else {
  @if (!result()) {
  <div class="note">Imported products are saved as <b>drafts</b>. Existing products are never changed or merged: a row that matches an existing SKU, barcode or Product ID is rejected so you can decide what to do. Invoice data is read from the PDF as text and is only used to cross-check your sheet. This never touches sales, payments or stock.</div>
  <div class="dropzone" [class.over]="over()" (dragover)="$event.preventDefault(); over.set(true)" (dragleave)="over.set(false)" (drop)="drop($event)">
    <p><b>Drag and drop</b> an Excel sheet (.xlsx) and, optionally, an invoice (.pdf) here</p>
    <label class="btn ghost">Choose files<input type="file" hidden multiple accept=".xlsx,.pdf" (change)="pick($event)"></label>
    <div class="files">
      @if (excel(); as f) { <span class="pill good">{{ f.name }} <button class="link" (click)="excel.set(null); preview.set(null)" aria-label="Remove Excel file">×</button></span> } @else { <span class="muted">No Excel sheet yet (required)</span> }
      @if (pdf(); as f) { <span class="pill good">{{ f.name }} <button class="link" (click)="pdf.set(null); preview.set(null)" aria-label="Remove PDF">×</button></span> } @else { <span class="muted">No invoice PDF (optional)</span> }
    </div>
    @if (error()) { <div class="error-box" role="alert" style="margin-top:12px">{{ error() }}</div> }
    <div class="actions" style="justify-content:center"><button class="btn accent" [disabled]="!excel() || busy()" (click)="runPreview()">{{ busy() ? 'Reading files…' : 'Preview import' }}</button></div>
    <p class="muted small">Column titles are matched by name: Name, SKU, Barcode, Brand, Category, Colour, Size, MRP, Selling Price, Cost, Product ID, Gender, Material, Style, Description. Max {{ maxMb }} MB per file.</p>
  </div>
  }
  @if (preview(); as p) {
    @if (!result()) {
    <div class="card" style="margin-top:16px">
      <h2>Preview <small>{{ p.excelName }}{{ p.pdfName ? ' + ' + p.pdfName : '' }}</small></h2>
      <div class="actions">
        <span class="pill good">{{ ready() }} ready</span>
        <span class="pill bad">{{ errorCount() }} with errors</span>
        <span class="pill warn">{{ warnCount() }} with warnings</span>
        <span class="spacer"></span>
        <select class="field" [value]="filter()" (change)="filter.set($any($event.target).value)" aria-label="Show rows">
          <option value="all">All rows</option><option value="errors">Only errors</option><option value="warnings">Only warnings</option></select>
        <button class="btn ghost sm" [disabled]="busy()" (click)="recheck()">{{ busy() ? 'Checking…' : 'Re-check my edits' }}</button>
        <button class="btn ghost sm" [disabled]="!errorCount()" (click)="downloadErrors()">Download error report</button>
      </div>
      @if (p.ignoredColumns.length) { <p class="muted small">Ignored columns (not recognised): {{ p.ignoredColumns.join(', ') }}</p> }
      @if (p.invoiceNote) { <div class="note warn">{{ p.invoiceNote }}</div> }
      @if (p.invoiceWarning) { <div class="note warn" role="alert">{{ p.invoiceWarning }}</div> }
      <div class="table-wrap"><table class="imp-table">
        <thead><tr><th><input type="checkbox" [checked]="allSelected()" (change)="toggleAll($any($event.target).checked)" aria-label="Select all valid rows"></th><th>Row</th>
          @for (c of cols; track c[0]) { <th>{{ c[1] }}</th> }@if (p.pdfName) { <th>On invoice</th> }</tr></thead>
        <tbody>@for (r of shown(); track r.row) {
          <tr>
            <td><input type="checkbox" [checked]="r.selected" [disabled]="hasErr(r)" (change)="select(r, $any($event.target).checked)" [attr.aria-label]="'Select row ' + r.row"></td>
            <td>{{ r.row }}</td>
            @for (c of cols; track c[0]) {
              <td [class.bad]="r.errors[c[0]]" [class.warn]="!r.errors[c[0]] && r.warnings[c[0]]">
                <input [value]="r.fields[c[0]]" (change)="edit(r, c[0], $any($event.target).value)" [attr.aria-label]="c[1] + ' row ' + r.row">
                @if (r.errors[c[0]]) { <div class="msg">{{ r.errors[c[0]] }}</div> } @else if (r.warnings[c[0]] && c[0] !== 'barcode') { <div class="msg w">{{ r.warnings[c[0]] }}</div> }
              </td>
            }
            @if (p.pdfName) { <td>@if (r.invoice === 'found') { <kf-badge tone="good">found</kf-badge> } @else if (r.invoice) { <kf-badge tone="warn">not found</kf-badge> } @else { — }</td> }
          </tr> }</tbody></table></div>
      @if (p.invoiceLinesNotInExcel?.length) {
        <details><summary>{{ p.invoiceLinesNotInExcel!.length }} invoice line(s) not in your Excel sheet (unconfirmed, not imported)</summary>
          <ul class="small">@for (l of p.invoiceLinesNotInExcel; track l) { <li>{{ l }}</li> }</ul></details> }
      <div class="actions sticky">
        <label><input type="checkbox" [checked]="confirmed()" (change)="confirmed.set($any($event.target).checked)"> I have reviewed these rows and want to save {{ selectedCount() }} as draft products.</label>
        <span class="spacer"></span>
        <button class="btn ghost" (click)="reset()">Cancel</button>
        <button class="btn accent" [disabled]="!confirmed() || !selectedCount() || busy()" (click)="commit()">{{ busy() ? 'Saving…' : 'Save ' + selectedCount() + ' rows as drafts' }}</button>
      </div>
    </div>
    }
  }
  @if (result(); as r) {
    <div class="card"><h2>Import complete</h2>
      <p><b>{{ r.products }}</b> draft product(s) with <b>{{ r.variants }}</b> variant(s) were created. Nothing was activated.</p>
      @if (skipped()) { <p class="muted">{{ skipped() }} row(s) were not imported (errors or not selected).</p> }
      <div class="actions">
        @if (skipped()) { <button class="btn ghost" (click)="downloadErrors(true)">Download skipped-rows report</button> }
        <a class="btn" routerLink="/catalogue">Open catalogue</a><button class="btn ghost" (click)="reset()">Import another file</button></div></div>
  }
  }`,
})
export class ImportPage {
  private api = inject(CatalogApi); private toast = inject(Toast); private confirm = inject(Confirm);
  readonly cols = COLS; readonly maxMb = MAX_MB;
  tab = signal<'catalogue' | 'pos'>('catalogue');
  excel = signal<File | null>(null); pdf = signal<File | null>(null); over = signal(false); busy = signal(false); error = signal('');
  preview = signal<Preview | null>(null); rows = signal<ImpRow[]>([]); filter = signal<'all' | 'errors' | 'warnings'>('all'); confirmed = signal(false);
  result = signal<{ products: number; variants: number } | null>(null);

  hasErr = (r: ImpRow) => Object.keys(r.errors).length > 0;
  shown = computed(() => this.rows().filter((r) => this.filter() === 'all' || (this.filter() === 'errors' ? this.hasErr(r) : Object.keys(r.warnings).length > 0 && !this.hasErr(r))));
  errorCount = computed(() => this.rows().filter(this.hasErr).length);
  warnCount = computed(() => this.rows().filter((r) => !this.hasErr(r) && Object.keys(r.warnings).filter((k) => k !== 'barcode').length > 0).length);
  ready = computed(() => this.rows().length - this.errorCount());
  selectedCount = computed(() => this.rows().filter((r) => r.selected && !this.hasErr(r)).length);
  allSelected = computed(() => this.ready() > 0 && this.selectedCount() === this.ready());
  skipped = computed(() => this.rows().length - this.selectedCount());

  drop(e: DragEvent) { e.preventDefault(); this.over.set(false); this.take([...(e.dataTransfer?.files ?? [])]); }
  pick(e: Event) { const i = e.target as HTMLInputElement; this.take([...(i.files ?? [])]); i.value = ''; }
  private take(files: File[]) {
    this.error.set(''); this.preview.set(null);
    for (const f of files) {
      const n = f.name.toLowerCase();
      if (f.size > MAX_MB * 1024 * 1024) { this.error.set(`${f.name} is larger than ${MAX_MB} MB.`); continue; }
      if (n.endsWith('.xlsx')) this.excel.set(f); else if (n.endsWith('.pdf')) this.pdf.set(f);
      else this.error.set(`${f.name}: only .xlsx sheets and .pdf invoices are accepted.`);
    }
  }

  async runPreview() {
    const e = this.excel(); if (!e || this.busy()) return;
    this.busy.set(true); this.error.set('');
    try {
      const fd = new FormData(); fd.append('excel', e); if (this.pdf()) fd.append('pdf', this.pdf()!);
      const p = await this.api.postForm<Preview>('/import/preview', fd);
      this.preview.set(p); this.confirmed.set(false);
      this.rows.set(p.rows.map((r) => ({ ...r, selected: Object.keys(r.errors).length === 0 })));
    } catch (x) { this.error.set(x instanceof ApiError ? x.pretty : String(x)); }
    finally { this.busy.set(false); }
  }

  edit(r: ImpRow, k: string, v: string) {
    this.rows.update((a) => a.map((x) => (x === r ? { ...x, fields: { ...x.fields, [k]: v.trim() } } : x)));
    this.confirmed.set(false);
  }
  select(r: ImpRow, on: boolean) { this.rows.update((a) => a.map((x) => (x === r ? { ...x, selected: on } : x))); }
  toggleAll(on: boolean) { this.rows.update((a) => a.map((x) => ({ ...x, selected: on && !this.hasErr(x) }))); }

  /** Re-runs the server checks on the corrected cells (duplicates, prices, required fields). */
  async recheck() {
    this.busy.set(true);
    try {
      const res = await this.api.post<{ rows: ImpRow[] }>('/import/validate', { rows: this.rows().map((r) => ({ row: r.row, fields: r.fields })) });
      const old = new Map(this.rows().map((r) => [r.row, r]));
      this.rows.set(res.rows.map((r) => ({ ...r, invoice: old.get(r.row)?.invoice, selected: (old.get(r.row)?.selected ?? true) && Object.keys(r.errors).length === 0 })));
      this.toast.ok('Rows re-checked.');
    } catch (x) { this.toast.err(x instanceof ApiError ? x.pretty : String(x)); }
    finally { this.busy.set(false); }
  }

  async commit() {
    const p = this.preview(); if (!p || this.busy()) return;
    const sel = this.rows().filter((r) => r.selected && !this.hasErr(r));
    if (!(await this.confirm.ask({ title: 'Save import?', message: `${sel.length} row(s) will be created as draft products. Existing products are not changed.`, confirmLabel: 'Save drafts' }))) return;
    this.busy.set(true);
    try {
      const r = await this.api.post<{ products: number; variants: number }>('/import/commit', {
        confirmed: true, fileHash: p.fileHash, excelName: p.excelName, pdfName: p.pdfName, rows: sel.map((x) => ({ row: x.row, fields: x.fields })) });
      this.result.set(r); this.toast.ok(`Imported ${r.products} draft product(s).`);
    } catch (x) { this.toast.err(x instanceof ApiError ? x.pretty : String(x)); }
    finally { this.busy.set(false); }
  }

  /** CSV of rows with their problems (or, after saving, of the rows that were skipped). */
  downloadErrors(skippedOnly = false) {
    const esc = (s: string) => { const t = /^[=+\-@]/.test(s) ? "'" + s : s; return '"' + t.replace(/"/g, '""') + '"'; };
    const rows = this.rows().filter((r) => (skippedOnly ? !(r.selected && !this.hasErr(r)) : this.hasErr(r)));
    const lines = [['Row', 'Field', 'Problem', 'Name', 'SKU'].map(esc).join(',')];
    for (const r of rows) {
      const issues = Object.entries(r.errors);
      if (!issues.length) lines.push([String(r.row), '', 'Not selected', r.fields['name'] ?? '', r.fields['sku'] ?? ''].map(esc).join(','));
      for (const [f, m] of issues) lines.push([String(r.row), f, m, r.fields['name'] ?? '', r.fields['sku'] ?? ''].map(esc).join(','));
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = 'import-errors.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  reset() { this.preview.set(null); this.rows.set([]); this.excel.set(null); this.pdf.set(null); this.result.set(null); this.error.set(''); this.confirmed.set(false); }
}
