import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { Auth } from './core/auth';

const guard: CanActivateFn = () => (inject(Auth).token() ? true : inject(Router).parseUrl('/login'));

export const routes: Routes = [
  { path: 'login', loadComponent: () => import('./pages/login').then((m) => m.LoginPage) },
  {
    path: '', canActivate: [guard], loadComponent: () => import('./pages/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'overview' },
      { path: 'overview', loadComponent: () => import('./pages/overview').then((m) => m.OverviewPage) },
      { path: 'sales', loadComponent: () => import('./pages/sales').then((m) => m.SalesPage) },
      { path: 'orders', loadComponent: () => import('./pages/orders').then((m) => m.OrdersPage) },
      { path: 'payments', loadComponent: () => import('./pages/payments').then((m) => m.PaymentsPage) },
      { path: 'returns', loadComponent: () => import('./pages/returns').then((m) => m.ReturnsPage) },
      { path: 'customers', loadComponent: () => import('./pages/customers').then((m) => m.CustomersPage) },
      // Product management
      { path: 'catalogue', loadComponent: () => import('./catalog/catalog-pages').then((m) => m.CataloguePage) },
      { path: 'catalogue/ai', redirectTo: 'catalog-mode' },
      { path: 'catalogue/new', loadComponent: () => import('./catalog/catalog-pages').then((m) => m.ProductFormPage) },
      { path: 'catalogue/:id', loadComponent: () => import('./catalog/catalog-pages').then((m) => m.ProductDetailPage) },
      { path: 'catalogue/:id/edit', loadComponent: () => import('./catalog/catalog-pages').then((m) => m.ProductFormPage) },
      { path: 'catalog-mode', loadComponent: () => import('./catalog/catalog-mode').then((m) => m.CatalogModePage) },
      { path: 'categories', data: { only: 'categories' }, loadComponent: () => import('./catalog/catalog-pages').then((m) => m.CatalogueSetupPage) },
      { path: 'brands', data: { only: 'brands' }, loadComponent: () => import('./catalog/catalog-pages').then((m) => m.CatalogueSetupPage) },
      { path: 'suppliers', data: { only: 'suppliers' }, loadComponent: () => import('./catalog/catalog-pages').then((m) => m.CatalogueSetupPage) },
      { path: 'variants', loadComponent: () => import('./pages/variants').then((m) => m.VariantsPage) },
      // Operations
      { path: 'inventory', loadComponent: () => import('./pages/inventory').then((m) => m.InventoryPage) },
      { path: 'import', loadComponent: () => import('./catalog/catalog-import').then((m) => m.ImportPage) },
      { path: 'reports', loadComponent: () => import('./pages/drilldown').then((m) => m.DrillDownPage) },
      // Administration
      { path: 'audit', loadComponent: () => import('./pages/admin').then((m) => m.AuditPage) },
      { path: 'settings', loadComponent: () => import('./pages/admin').then((m) => m.SettingsPage) },
      { path: 'account', loadComponent: () => import('./pages/account').then((m) => m.AccountPage) },
      // Secondary pages kept reachable (links from the pages above), not in the sidebar
      { path: 'products', loadComponent: () => import('./pages/products').then((m) => m.ProductsPage) },
      { path: 'performance', loadComponent: () => import('./pages/performance').then((m) => m.PerformancePage) },
      { path: 'assistant', loadComponent: () => import('./pages/assistant').then((m) => m.AssistantPage) },
      // Old URLs
      { path: 'drilldown', redirectTo: 'reports' },
      { path: 'data', redirectTo: 'import' },
      { path: 'catalogue-setup', redirectTo: 'brands' },
    ],
  },
  { path: '**', redirectTo: '' },
];
