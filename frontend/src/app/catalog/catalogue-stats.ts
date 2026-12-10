import { ChangeDetectionStrategy, Component, inject, OnInit, output, signal } from '@angular/core';
import { ApiError, CatalogApi, CatalogueStats, shortDate, STATUS_LABEL } from './catalog-api';

/** Catalogue counts and the most recently added products. */
@Component({
  selector: 'cat-stats',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error()) { <div class="error-box" role="alert">{{ error() }}</div> }
    @if (s(); as s) {
      <div class="grid g-kpi">
        <div class="kpi"><div class="kpi-label">Total products</div><div class="kpi-value">{{ s.products.total }}</div></div>
        <div class="kpi"><div class="kpi-label">Active</div><div class="kpi-value">{{ s.products.active }}</div></div>
        <div class="kpi"><div class="kpi-label">Draft</div><div class="kpi-value">{{ s.products.draft }}</div></div>
        <div class="kpi" [class.kpi-muted]="s.products.pendingReview === 0"><div class="kpi-label">Pending review</div><div class="kpi-value">{{ s.products.pendingReview }}</div></div>
        <div class="kpi"><div class="kpi-label">Total variants</div><div class="kpi-value">{{ s.variants }}</div></div>
      </div>
      @if (s.recent.length) {
        <div class="card" style="margin-bottom:16px">
          <h2>Recently added</h2>
          <div class="product-cards">
            @for (r of s.recent; track r.id) {
              <button class="pcard" (click)="open.emit(r.id)">
                @if (r.imageUrl) { <img [src]="api.asset(r.imageUrl)" [alt]="r.name" /> } @else { <div class="ph">No image</div> }
                <div class="pc-name">{{ r.name }}</div>
                <div class="muted">{{ r.brandName ?? 'No brand' }} · {{ statusLabel[r.status] }}</div>
                <div class="muted">{{ date(r.createdAt) }}</div>
              </button>
            }
          </div>
        </div>
      }
    }
  `,
})
export class KfDashboard implements OnInit {
  readonly api = inject(CatalogApi);
  readonly open = output<string>();
  readonly s = signal<CatalogueStats | null>(null); readonly error = signal('');
  readonly date = shortDate; readonly statusLabel = STATUS_LABEL;
  async ngOnInit(): Promise<void> {
    try { this.s.set(await this.api.get<CatalogueStats>('/stats')); } catch (e) { this.error.set(e instanceof ApiError ? e.pretty : String(e)); }
  }
}
