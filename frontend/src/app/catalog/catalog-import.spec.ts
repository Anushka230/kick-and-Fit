import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { CatalogApi } from './catalog-api';
import { Confirm } from '../ui/kit';
import { ImportPage } from './catalog-import';

const row = (n: number, errors: any = {}, fields: any = { name: 'Air Max', sku: 'AM-' + n, sellingPrice: '10' }) => ({ row: n, fields, errors, warnings: {}, invoice: 'found' });
function setup(api: any) {
  TestBed.configureTestingModule({ imports: [ImportPage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: CatalogApi, useValue: api }] });
  const f = TestBed.createComponent(ImportPage); f.detectChanges();
  return { f, c: f.componentInstance as any, el: f.nativeElement as HTMLElement };
}
const dropEvent = (files: File[]) => { const dt = new DataTransfer(); files.forEach((x) => dt.items.add(x)); return new DragEvent('drop', { dataTransfer: dt }); };
const xlsx = () => new File([new Uint8Array([80, 75])], 'products.xlsx');

describe('Catalogue import page', () => {
  it('accepts one .xlsx and one .pdf dropped together and rejects other types and big files', () => {
    const { c } = setup({});
    c.drop(dropEvent([xlsx(), new File(['%PDF'], 'inv.pdf')]));
    expect(c.excel().name).toBe('products.xlsx'); expect(c.pdf().name).toBe('inv.pdf'); expect(c.error()).toBe('');
    c.drop(dropEvent([new File(['x'], 'notes.txt')]));
    expect(c.error()).toContain('only .xlsx sheets and .pdf invoices');
    c.excel.set(null);
    c.drop(dropEvent([new File([new Uint8Array(11 * 1024 * 1024)], 'huge.xlsx')]));
    expect(c.error()).toContain('larger than 10 MB'); expect(c.excel()).toBeNull();
  });

  it('keeps Preview disabled until an Excel file is chosen, and sends both files', async () => {
    const api = { postForm: jasmine.createSpy().and.resolveTo({ fileHash: 'h', excelName: 'products.xlsx', pdfName: 'inv.pdf', matchedColumns: [], ignoredColumns: [], rows: [row(2), row(3, { sku: 'Duplicate SKU' })] }) };
    const { f, c, el } = setup(api);
    const previewBtn = () => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Preview import')) as HTMLButtonElement;
    expect(previewBtn().disabled).toBeTrue();
    c.drop(dropEvent([xlsx(), new File(['%PDF'], 'inv.pdf')])); f.detectChanges();
    expect(previewBtn().disabled).toBeFalse();
    await c.runPreview(); f.detectChanges();
    const fd = api.postForm.calls.mostRecent().args[1] as FormData;
    expect(fd.get('excel')).toBeTruthy(); expect(fd.get('pdf')).toBeTruthy();
    expect(c.ready()).toBe(1); expect(c.errorCount()).toBe(1);
    expect(c.rows()[0].selected).toBeTrue(); expect(c.rows()[1].selected).toBeFalse();     // rows with errors are never pre-selected
    expect(el.textContent).toContain('Duplicate SKU');
  });

  it('cannot save until the owner confirms, never sends rows with errors, and asks again in a dialog', async () => {
    const api = { postForm: jasmine.createSpy().and.resolveTo({ fileHash: 'h', excelName: 'p.xlsx', pdfName: null, matchedColumns: [], ignoredColumns: [], rows: [row(2), row(3, { sku: 'bad' })] }),
      post: jasmine.createSpy().and.resolveTo({ products: 1, variants: 1 }) };
    const { f, c, el } = setup(api);
    c.excel.set(xlsx()); await c.runPreview(); f.detectChanges();
    const save = () => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Save 1 rows')) as HTMLButtonElement;
    expect(save().disabled).toBeTrue();
    c.select(c.rows()[1], true);                 // even if forced, an error row must not be committed
    c.confirmed.set(true); f.detectChanges(); expect(save().disabled).toBeFalse();
    const ask = spyOn(TestBed.inject(Confirm), 'ask').and.resolveTo(false);
    await c.commit(); expect(ask).toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled();   // cancelled in the dialog
    ask.and.resolveTo(true);
    await c.commit();
    const body = api.post.calls.mostRecent().args[1];
    expect(body.confirmed).toBeTrue(); expect(body.rows.map((r: any) => r.row)).toEqual([2]);
    expect(c.result().products).toBe(1);
  });

  it('editing a cell un-confirms, and re-check shows the server verdict', async () => {
    const api = { postForm: jasmine.createSpy().and.resolveTo({ fileHash: 'h', excelName: 'p.xlsx', pdfName: null, matchedColumns: [], ignoredColumns: [], rows: [row(2, { sellingPrice: 'required' }, { name: 'A', sku: 'A1' })] }),
      post: jasmine.createSpy().and.resolveTo({ rows: [row(2, {}, { name: 'A', sku: 'A1', sellingPrice: '9' })] }) };
    const { c } = setup(api);
    c.excel.set(xlsx()); await c.runPreview();
    c.confirmed.set(true); c.edit(c.rows()[0], 'sellingPrice', ' 9 ');
    expect(c.confirmed()).toBeFalse(); expect(c.rows()[0].fields.sellingPrice).toBe('9');
    await c.recheck();
    expect(api.post.calls.mostRecent().args[0]).toBe('/import/validate');
    expect(c.errorCount()).toBe(0);
  });

  it('builds a CSV error report that neutralises formulas', async () => {
    const api = { postForm: jasmine.createSpy().and.resolveTo({ fileHash: 'h', excelName: 'p.xlsx', pdfName: null, matchedColumns: [], ignoredColumns: [], rows: [row(5, { sku: 'Already exists' }, { name: '=cmd()', sku: 'S1' })] }) };
    const { c } = setup(api);
    c.excel.set(xlsx()); await c.runPreview();
    let blob: Blob | null = null; spyOn(URL, 'createObjectURL').and.callFake((b: any) => { blob = b; return 'blob:x'; });
    spyOn(HTMLAnchorElement.prototype, 'click');
    c.downloadErrors();
    const text = await blob!.text();
    expect(text).toContain('"Row","Field","Problem","Name","SKU"'); expect(text).toContain('"5","sku","Already exists","\'=cmd()","S1"');
  });
});
