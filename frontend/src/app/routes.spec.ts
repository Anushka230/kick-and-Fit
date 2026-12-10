import { routes } from './routes';
import { NAV } from './pages/shell';

describe('Navigation', () => {
  const children = routes.find((r) => r.path === '')!.children!;
  const paths = children.map((c) => c.path);
  const items = NAV.flatMap((g) => g.items);

  it('has no duplicate sidebar destinations or labels', () => {
    expect(new Set(items.map((i) => i[0])).size).toBe(items.length);
    expect(new Set(items.map((i) => i[1])).size).toBe(items.length);
  });
  it('lists the groups and pages from the brief', () => {
    expect(NAV.map((g) => g.group)).toEqual(['Overview', 'Product Management', 'Operations', 'Administration']);
    expect(items.map((i) => i[1])).toEqual(['Dashboard', 'Sales Analytics', 'Orders', 'Payments', 'Returns', 'Customers', 'Product Catalogue', 'Catalog Mode', 'Categories', 'Brands', 'Variants',
      'Inventory', 'Data Import', 'Reports and Exports', 'Audit Log', 'Settings', 'Account Management']);
  });
  it('every sidebar item has a route', () => { for (const [p] of items) expect(paths).toContain(p); });
  it('old URLs redirect and the signed-in routes are guarded', () => {
    const red = (p: string) => children.find((c) => c.path === p)?.redirectTo;
    expect(red('drilldown')).toBe('reports'); expect(red('data')).toBe('import'); expect(red('catalogue/ai')).toBe('catalog-mode');
    expect(routes.find((r) => r.path === '')!.canActivate?.length).toBe(1);
  });
  it('catalogue/ai is matched before catalogue/:id', () => { expect(paths.indexOf('catalogue/ai')).toBeLessThan(paths.indexOf('catalogue/:id')); });
});
