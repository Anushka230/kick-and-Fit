import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, errorText } from '../core/api';
import { RangeService } from '../core/range';
import { Badge } from '../ui/kit';
import { Col, DataTable, TableQuery } from '../ui/table';

const ENTITIES = [['', 'All activity'], ['product', 'Products'], ['variant', 'Variants'], ['import', 'Imports'], ['brand', 'Brands'], ['category', 'Categories'], ['supplier', 'Suppliers'], ['image', 'Images']];

/** Read-only trail of owner actions in the catalogue (create, edit, archive, bulk changes, imports). */
@Component({
  standalone: true, imports: [FormsModule, DataTable],
  template: `
  <div class="page-head"><div><h1>Audit log</h1><p>Who changed what in the product catalogue, newest first.</p></div></div>
  <div class="card">
    <kf-table #t [columns]="cols" [rows]="rows()" [total]="total()" [loading]="loading()" [error]="error()" rowKey="id" searchPlaceholder="Search action, user or details"
      exportName="audit-log.csv" [initialSize]="50" emptyText="No activity found. Catalogue changes and imports appear here as soon as they happen." (query)="onQuery($event)">
      <ng-container filters>
        <select class="field" [ngModel]="entity()" (ngModelChange)="entity.set($event); t.go(0)" aria-label="Filter by type">@for (e of entities; track e[0]) { <option [value]="e[0]">{{ e[1] }}</option> }</select>
      </ng-container>
    </kf-table>
  </div>`,
})
export class AuditPage {
  private api = inject(Api);
  entities = ENTITIES;
  entity = signal(''); total = signal(0); rows = signal<any[]>([]); loading = signal(false); error = signal<string | null>(null);
  cols: Col[] = [
    { key: 'at', label: 'When', sort: false, text: (r) => new Date(r.at).toLocaleString() }, { key: 'username', label: 'User', sort: false, text: (r) => r.username || '—' },
    { key: 'entity', label: 'Type', sort: false, badge: (r) => ({ text: r.entity, tone: 'neutral' }) }, { key: 'action', label: 'Action', sort: false },
    { key: 'entityId', label: 'ID', sort: false, text: (r) => String(r.entityId ?? '—') }, { key: 'changes', label: 'Details', sort: false, text: (r) => r.changes },
  ];
  onQuery(q: TableQuery) {
    this.loading.set(true); this.error.set(null);
    this.api.get('/audit', { q: q.q, entity: this.entity(), limit: q.size, offset: q.page * q.size }).subscribe({
      next: (r) => { this.rows.set(r.items); this.total.set(r.total); this.loading.set(false); },
      error: (e) => { this.error.set(errorText(e)); this.loading.set(false); } });
  }
}

/** Read-only view of how this installation is configured. Values come from the server; nothing is editable here. */
@Component({
  standalone: true, imports: [RouterLink, Badge],
  template: `
  <div class="page-head"><div><h1>Settings</h1><p>How this store is configured. These values are set on the server (environment variables), so they are shown here but not editable.</p></div></div>
  <div class="grid g-2">
    <div class="card"><h2>Store</h2>
      <dl class="kv"><dt>Time zone</dt><dd>{{ meta()?.timezone ?? '…' }}</dd>
        <dt>Latest POS data</dt><dd>{{ meta()?.last_date ?? '…' }}</dd></dl>
      <p class="muted small">Sales dates and ranges use this time zone. Change it with STORE_TIMEZONE on the backend.</p></div>
    <div class="card"><h2>AI product suggestions</h2>
      @if (ai() === null) { <p class="muted">Checking…</p> }
      @else { <p><kf-badge [tone]="ai() ? 'good' : 'warn'">{{ ai() ? 'Configured' : 'Not configured' }}</kf-badge></p>
        <p class="muted small">{{ ai() ? 'Catalog Mode can suggest names, categories and colours from photos. You always confirm the result.' : 'Set GEMINI_API_KEY (free) or ANTHROPIC_API_KEY on the backend to turn this on. Catalog Mode still works by hand without it.' }}</p> }</div>
    <div class="card"><h2>Catalogue lists</h2><p><a routerLink="/brands">Brands</a> · <a routerLink="/categories">Categories</a> · <a routerLink="/suppliers">Suppliers</a></p></div>
    <div class="card"><h2>More</h2><p><a routerLink="/assistant">Ask the store</a> · <a routerLink="/performance">Product performance</a> · <a routerLink="/products">POS products</a> · <a routerLink="/account">Change password</a></p></div>
  </div>`,
})
export class SettingsPage implements OnInit {
  private api = inject(Api); private rs = inject(RangeService);
  meta = this.rs.meta; ai = signal<boolean | null>(null);
  ngOnInit() { this.api.get('/catalog/ai/status').subscribe({ next: (s) => this.ai.set(!!s.configured), error: () => this.ai.set(false) }); }
}
