import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { CatalogApi } from './catalog-api';
import { CatalogModePage } from './catalog-mode';

async function setup(over: any = {}) {
  const api = { get: jasmine.createSpy().and.callFake(async (p: string) => (p === '/ai/status' ? { configured: true } : p === '/brands' ? [{ id: '1', name: 'Nike' }] : [{ id: '7', name: 'Shoes', parentId: null }])),
    post: jasmine.createSpy().and.resolveTo({ id: '42', conflicts: [] }), uploadImage: jasmine.createSpy().and.resolveTo({}), suggest: jasmine.createSpy(), asset: (x: string) => x, ...over };
  TestBed.configureTestingModule({ imports: [CatalogModePage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: CatalogApi, useValue: api }] });
  const f = TestBed.createComponent(CatalogModePage); f.detectChanges(); await f.whenStable(); f.detectChanges();
  return { f, c: f.componentInstance as any, api, el: f.nativeElement as HTMLElement };
}
const img = () => ({ file: new File(['x'], 'a.png', { type: 'image/png' }), url: 'blob:a' });

describe('Catalog Mode', () => {
  it('shows the six steps in order', async () => {
    const { el } = await setup();
    expect([...el.querySelectorAll('.steps button')].map((b) => b.textContent?.replace(/\d\.\s*/, '').trim())).toEqual(['Photos', 'Identify', 'Variants', 'Details', 'Preview', 'Save']);
  });

  it('generates a unique size x colour matrix and keeps edits when regenerated', async () => {
    const { c } = await setup();
    c.patch({ name: 'Air Max', colors: 'Black, White', sizes: '6, 7' }); c.generate();
    const rows = c.d().variants; expect(rows.length).toBe(4);
    const skus = rows.map((r: any) => r.sku.toLowerCase()); expect(new Set(skus).size).toBe(4);
    c.setV(0, 'barcode', '8901'); c.setV(0, 'sku', 'CUSTOM-1');
    c.patch({ sizes: '6, 7, 8' }); c.generate();
    expect(c.d().variants.length).toBe(6); expect(c.d().variants[0].sku).toBe('CUSTOM-1'); expect(c.d().variants[0].barcode).toBe('8901');
  });

  it('highlights what is missing and never lets an incomplete product go to review', async () => {
    const { c } = await setup();
    expect(c.problemsDraft()).toEqual(jasmine.arrayContaining(['product name', 'selling price above 0', 'category', 'at least one photo', 'at least one variant']));
    c.patch({ name: 'Air Max', selling: '120', mrp: '100' });
    expect(c.problemsDraft()).toContain('selling price is above MRP'); expect(c.canDraft()).toBeFalse();
    c.patch({ mrp: '150', categoryId: '7', images: [img()] }); c.patch({ colors: 'Black', sizes: '8' }); c.generate();
    expect(c.problemsDraft()).toEqual([]); expect(c.canDraft()).toBeTrue();
    c.setV(0, 'price', '200'); expect(c.problemsDraft().some((p: string) => p.startsWith('valid price on'))).toBeTrue();
  });

  it('flags duplicate SKUs and barcodes inside the matrix', async () => {
    const { c } = await setup();
    c.patch({ name: 'A', selling: '10', categoryId: '7', images: [img()], colors: 'Black', sizes: '6, 7' }); c.generate();
    c.setV(1, 'sku', c.d().variants[0].sku); expect(c.problemsDraft()).toContain('unique SKUs');
    c.generate(); c.regenSkus(); c.setV(0, 'barcode', '1'); c.setV(1, 'barcode', '1'); expect(c.problemsDraft()).toContain('unique barcodes');
  });

  it('AI suggestions fill only empty fields, never a price, and need an explicit review tick', async () => {
    const { c } = await setup();
    c.patch({ name: 'My own name', selling: '' });
    c.patch({ sug: { name: 'AI name', brand: { text: 'Nike', matchedId: '1' }, category: { text: 'Shoes', matchedId: '7' }, productType: null, gender: null, color: 'Red', material: 'Mesh', style: null, description: 'd', sizesVisible: ['9'], notes: null, review: [] } });
    c.applySuggestion();
    expect(c.d().name).toBe('My own name'); expect(c.d().brandId).toBe('1'); expect(c.d().colors).toBe('Red'); expect(c.d().sizes).toBe('9');
    expect(c.d().selling).toBe(''); expect(c.d().aiUsed).toBeTrue(); expect(c.d().reviewed).toBeFalse();
  });

  it('saves as draft or pending review with the chosen status, then uploads photos', async () => {
    const { c, api } = await setup();
    c.patch({ name: 'Air Max', selling: '99', categoryId: '7', images: [img()], colors: 'Black', sizes: '8' }); c.generate();
    await c.save('pending_review');
    const body = api.post.calls.mostRecent().args[1];
    expect(api.post.calls.mostRecent().args[0]).toBe('/products'); expect(body.status).toBe('pending_review'); expect(body.sellingPrice).toBe(99); expect(body.variants.length).toBe(1);
    expect(api.uploadImage).toHaveBeenCalledTimes(1); expect(c.d().saved).toEqual({ id: '42', status: 'pending_review' });
  });

  it('prevents double submission while saving', async () => {
    let release: any; const api = { post: jasmine.createSpy().and.returnValue(new Promise((r) => (release = r))) };
    const { c } = await setup(api);
    c.patch({ name: 'A', selling: '5' });
    const first = c.save('draft'); void c.save('draft');
    expect(api.post).toHaveBeenCalledTimes(1); release({ id: '1' }); await first;
  });

  it('rejects non-image and oversized photos and caps photos per product', async () => {
    const { c } = await setup();
    const ev = (files: File[]) => ({ target: { files, value: '' } }) as any;
    c.addImages(ev([new File(['x'], 'a.txt', { type: 'text/plain' })]), false); expect(c.error()).toContain('JPEG, PNG, WebP or GIF'); expect(c.d().images.length).toBe(0);
    c.addImages(ev([new File([new Uint8Array(6 * 1024 * 1024)], 'big.png', { type: 'image/png' })]), false); expect(c.error()).toContain('larger than 5 MB');
    c.addImages(ev(Array.from({ length: 10 }, (_, i) => new File(['x'], i + '.png', { type: 'image/png' }))), false);
    expect(c.d().images.length).toBe(8);
    const main = c.d().images[3]; c.makeMain(3); expect(c.d().images[0]).toBe(main);
    c.removeImage(0); expect(c.d().images.length).toBe(7);
  });
});
