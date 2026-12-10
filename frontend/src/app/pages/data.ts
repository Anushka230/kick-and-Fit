import { Component, inject, signal } from '@angular/core';
import { forkJoin } from 'rxjs';
import { Api, errorText } from '../core/api';
import { liveData } from '../core/live';
import { dt, int } from '../core/fmt';
import { State } from '../ui/ui';

@Component({
  selector: 'kf-data-page', standalone: true, imports: [State],
  template: `
  <div class="page-head"><div><h2>POS workbook &amp; sync</h2><p>Workbook imports, reconciliation against the source, data-quality checks and POS connector activity.</p></div></div>
  <div class="card" style="margin-bottom:16px"><h2>Import the POS workbook</h2>
    <p class="muted">Upload the .xlsx export. Re-importing the same file changes nothing; a newer export adds new invoices and updates changed ones. Nothing is ever deleted.</p>
    <div class="toolbar"><input type="file" accept=".xlsx" (change)="file = $any($event.target).files[0]" aria-label="Workbook file">
      <button class="btn accent" [disabled]="!file || busy()" (click)="upload(false)">{{ busy() ? 'Importing…' : 'Import' }}</button>
      <button class="btn ghost" [disabled]="!file || busy()" (click)="upload(true)" title="Run again even though the same file was imported before">Re-run same file</button></div>
    @if (msg()) { <div class="note">{{ msg() }}</div> }
    @if (err()) { <div class="error-box">{{ err() }}</div> }
    @if (last(); as r) {
      <h3>Reconciliation: source workbook vs database <span class="pill" [class.good]="r.allMatch" [class.bad]="!r.allMatch">{{ r.allMatch ? 'All totals match' : 'Mismatch' }}</span></h3>
      <div class="table-wrap"><table><thead><tr><th>Check</th><th class="num">Workbook</th><th class="num">Database</th><th></th></tr></thead>
        <tbody>@for (c of r.checks; track c.name) { <tr><td>{{ c.name }}</td><td class="num">{{ c.source }}</td><td class="num">{{ c.database }}</td><td><span class="pill" [class.good]="c.match" [class.bad]="!c.match">{{ c.match ? 'match' : 'differs' }}</span></td></tr> }</tbody></table></div>
    }
  </div>
  <kf-state [loading]="d.loading() && !d.data()" [error]="d.error()">
  @if (d.data(); as v) {
    <div class="card" style="margin-bottom:16px"><h2>Import history</h2>
      <div class="table-wrap"><table><thead><tr><th>Run</th><th>File</th><th>Status</th><th>Finished</th><th class="num">Invoices +/~</th><th class="num">Lines +/~</th><th class="num">Payments +/~</th><th class="num">Rejected</th></tr></thead>
        <tbody>@for (r of v.runs; track r.id) { <tr><td>{{ r.id }}</td><td>{{ r.file_name }}</td><td><span class="pill" [class.good]="r.status === 'SUCCEEDED'" [class.bad]="r.status === 'FAILED'">{{ r.status }}</span></td><td>{{ dt(r.finished_at) }}</td>
          <td class="num">{{ r.summary?.merge?.InvoiceMaster?.inserted ?? '—' }} / {{ r.summary?.merge?.InvoiceMaster?.updated ?? '—' }}</td>
          <td class="num">{{ r.summary?.merge?.InvoiceItems?.inserted ?? '—' }} / {{ r.summary?.merge?.InvoiceItems?.updated ?? '—' }}</td>
          <td class="num">{{ r.summary?.merge?.InvoicePayment?.inserted ?? '—' }} / {{ r.summary?.merge?.InvoicePayment?.updated ?? '—' }}</td><td class="num">{{ r.summary?.rejected ?? '—' }}</td></tr> }
          @if (!v.runs.length) { <tr><td colspan="8" class="muted">No imports yet.</td></tr> }</tbody></table></div></div>
    <div class="card" style="margin-bottom:16px"><h2>Data-quality checks <small>live from the database; reported, never silently corrected</small></h2>
      @for (c of v.checks; track c.id) {
        <details style="padding:8px 0;border-bottom:1px solid var(--line)"><summary><span class="pill" [class.warn]="c.severity === 'warn' && +c.count > 0" [class.good]="+c.count === 0">{{ int(c.count) }}</span> &nbsp;{{ c.title }}</summary>
          <p class="muted">{{ c.meaning }}</p>
          @if (c.sample.length) { <div class="table-wrap"><table><thead><tr>@for (k of keys(c.sample[0]); track k) { <th>{{ k }}</th> }</tr></thead>
            <tbody>@for (s of c.sample; track $index) { <tr>@for (k of keys(s); track k) { <td>{{ s[k] }}</td> }</tr> }</tbody></table></div> }
        </details>
      }
    </div>
    <div class="card"><h2>POS connector activity</h2>
      <p class="muted">The connector endpoint is <code>POST /api/connector/batch</code> (see docs/POS_INTEGRATION.md). Real-time sync is <b>not verified</b> until it has been tested against the live POS.</p>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>Result</th><th class="num">Invoices</th><th class="num">Lines</th><th class="num">Payments</th><th>Message</th></tr></thead>
        <tbody>@for (l of v.sync; track l.id) { <tr><td>{{ dt(l.at) }}</td><td><span class="pill" [class.good]="l.ok" [class.bad]="!l.ok">{{ l.ok ? 'ok' : 'failed' }}</span></td><td class="num">{{ l.invoices }}</td><td class="num">{{ l.lines }}</td><td class="num">{{ l.payments }}</td><td>{{ l.message }}</td></tr> }
          @if (!v.sync.length) { <tr><td colspan="6" class="muted">No connector batches received yet. Last successful sync: never.</td></tr> }</tbody></table></div></div>
  }
  </kf-state>`,
})
export class DataPage {
  private api = inject(Api);
  int = int; dt = dt; file: File | null = null;
  busy = signal(false); msg = signal(''); err = signal(''); last = signal<any>(null);
  d = liveData(() => forkJoin({ runs: this.api.get<any[]>('/import/runs'), checks: this.api.get<any[]>('/data/integrity'), sync: this.api.get<any[]>('/sync/logs') }));
  keys = (o: any) => Object.keys(o);
  upload(force: boolean) {
    if (!this.file) return;
    this.busy.set(true); this.msg.set(''); this.err.set('');
    this.api.upload('/import', this.file, force).subscribe({
      next: (r: any) => {
        this.busy.set(false);
        this.msg.set(r.duplicate ? r.summary.message : `Import ${r.status.toLowerCase()}: ${int(r.summary.merge.InvoiceMaster.inserted)} new invoices, ${int(r.summary.merge.InvoiceMaster.updated)} updated, ${r.summary.rejected} rejected rows.`);
        this.last.set(r.summary?.reconciliation ?? null); this.d.reload();
      },
      error: (e) => { this.err.set(errorText(e)); this.busy.set(false); },
    });
  }
}
