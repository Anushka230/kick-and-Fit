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
      { path: 'drilldown', loadComponent: () => import('./pages/drilldown').then((m) => m.DrillDownPage) },
      { path: 'sales', loadComponent: () => import('./pages/sales').then((m) => m.SalesPage) },
      { path: 'orders', loadComponent: () => import('./pages/orders').then((m) => m.OrdersPage) },
      { path: 'catalogue', loadComponent: () => import('./catalog/catalog-pages').then((m) => m.CataloguePage) },
      { path: 'catalogue/new', loadComponent: () => import('./catalog/catalog-pages').then((m) => m.ProductFormPage) },
      { path: 'catalogue/ai', loadComponent: () => import('./catalog/ai-create').then((m) => m.AiCreatePage) },
      { path: 'catalogue/:id', loadComponent: () => import('./catalog/catalog-pages').then((m) => m.ProductDetailPage) },
      { path: 'catalogue/:id/edit', loadComponent: () => import('./catalog/catalog-pages').then((m) => m.ProductFormPage) },
      { path: 'catalogue-setup', loadComponent: () => import('./catalog/catalog-pages').then((m) => m.CatalogueSetupPage) },
      { path: 'products', loadComponent: () => import('./pages/products').then((m) => m.ProductsPage) },
      { path: 'performance', loadComponent: () => import('./pages/performance').then((m) => m.PerformancePage) },
      { path: 'inventory', loadComponent: () => import('./pages/inventory').then((m) => m.InventoryPage) },
      { path: 'variants', loadComponent: () => import('./pages/variants').then((m) => m.VariantsPage) },
      { path: 'payments', loadComponent: () => import('./pages/payments').then((m) => m.PaymentsPage) },
      { path: 'returns', loadComponent: () => import('./pages/returns').then((m) => m.ReturnsPage) },
      { path: 'customers', loadComponent: () => import('./pages/customers').then((m) => m.CustomersPage) },
      { path: 'assistant', loadComponent: () => import('./pages/assistant').then((m) => m.AssistantPage) },
      { path: 'account', loadComponent: () => import('./pages/account').then((m) => m.AccountPage) },
      { path: 'data', loadComponent: () => import('./pages/data').then((m) => m.DataPage) },
    ],
  },
  { path: '**', redirectTo: '' },
];
