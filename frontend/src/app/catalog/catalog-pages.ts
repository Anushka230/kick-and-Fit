import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { KfDashboard } from './catalogue-stats';
import { KfSetup } from './catalogue-setup';
import { KfProductDetail } from './product-detail';
import { KfProductEditor } from './product-form';
import { KfProducts } from './product-list';

/** Thin route wrappers around the catalogue components. */

@Component({
  standalone: true, imports: [KfDashboard, KfProducts, RouterLink], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <cat-stats (open)="router.navigate(['/catalogue', $event])" />
    <cat-product-list (edit)="router.navigate($event === 'new' ? ['/catalogue/new'] : ['/catalogue', $event, 'edit'])" (view)="router.navigate(['/catalogue', $event])" />
    <p class="muted">Adding many products? Use <a routerLink="/catalog-mode">Catalog Mode</a> (photos, variants and review in one flow) or <a routerLink="/import">import an Excel sheet and invoice</a>.</p>`,
})
export class CataloguePage { router = inject(Router); }

@Component({
  standalone: true, imports: [KfProductEditor], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (k of [key()]; track k) { <cat-product-form [productId]="k" (saved)="saved($event)" (cancel)="router.navigate(['/catalogue'])" /> }`,
})
export class ProductFormPage {
  router = inject(Router);
  id = input<string>();            // route param, absent on /catalogue/new
  key = () => this.id() ?? 'new';
  saved(e: { id: string; warning?: string }) { this.router.navigate(['/catalogue', e.id], { state: { warning: e.warning ?? '' } }); }
}

@Component({
  standalone: true, imports: [KfProductDetail], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (k of [id()]; track k) { <cat-product-detail [productId]="k" [warning]="warning" (back)="router.navigate(['/catalogue'])" (edit)="router.navigate(['/catalogue', $event.id, 'edit'])" /> }`,
})
export class ProductDetailPage {
  router = inject(Router);
  id = input.required<string>();
  warning: string = (history.state?.warning as string) ?? '';
}

@Component({ standalone: true, imports: [KfSetup], changeDetection: ChangeDetectionStrategy.OnPush, template: `<cat-setup [only]="only()" />` })
export class CatalogueSetupPage { only = input<'brands' | 'categories' | 'suppliers' | ''>(''); }
