import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Col, DataTable, toCsv } from './table';

const ROWS = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, name: 'Item ' + String(i + 1).padStart(2, '0'), price: (30 - i) * 10, tag: i % 2 ? 'odd' : 'even' }));
const COLS: Col[] = [{ key: 'name', label: 'Name' }, { key: 'price', label: 'Price', num: true }, { key: 'tag', label: 'Tag', hidden: true }];

@Component({ standalone: true, imports: [DataTable], template: `<kf-table [columns]="cols" [rows]="rows" [selectable]="true" [bulkActions]="[{id:'x',label:'Do X'}]" [initialSize]="10" (bulk)="last = $event"/>` })
class Host { cols = COLS; rows = ROWS; last: any = null; }

describe('DataTable (client mode)', () => {
  let el: HTMLElement; let t: DataTable; let host: Host; let fixture: any;
  beforeEach(() => {
    fixture = TestBed.createComponent(Host); fixture.detectChanges();
    el = fixture.nativeElement; host = fixture.componentInstance;
    t = fixture.debugElement.children[0].componentInstance;
  });
  const names = () => [...el.querySelectorAll('tbody tr')].map((r) => r.querySelector('td:nth-child(2)')?.textContent?.trim());

  it('pages with the configured page size', () => {
    expect(names().length).toBe(10);
    expect(el.querySelector('.pager')?.textContent).toContain('1–10 of 30');
    t.go(2); fixture.detectChanges();
    expect(names().length).toBe(10); expect(names()[0]).toBe('Item 21');
  });
  it('changes page size and resets to the first page', () => {
    t.go(1); t.setSize(25); fixture.detectChanges();
    expect(names().length).toBe(25); expect(t.page()).toBe(0);
  });
  it('searches every column and resets paging', () => {
    t.go(1); t.onSearch('item 07'); fixture.detectChanges();
    expect(names()).toEqual(['Item 07']);
    t.onSearch('zzz'); fixture.detectChanges();
    expect(el.textContent).toContain('Nothing to show.');
  });
  it('sorts numerically in both directions by clicking the header', () => {
    const th = [...el.querySelectorAll('th')].find((h) => h.textContent?.includes('Price')) as HTMLElement;
    th.click(); fixture.detectChanges();           // first click: ascending
    expect(t.dir()).toBe('asc'); expect(names()[0]).toBe('Item 30');
    th.click(); fixture.detectChanges();
    expect(t.dir()).toBe('desc'); expect(names()[0]).toBe('Item 01');
  });
  it('hides columns that start hidden and toggles visibility', () => {
    expect([...el.querySelectorAll('th')].some((h) => h.textContent?.includes('Tag'))).toBeFalse();
    t.toggleCol('tag'); fixture.detectChanges();
    expect([...el.querySelectorAll('th')].some((h) => h.textContent?.includes('Tag'))).toBeTrue();
  });
  it('selects rows and emits bulk actions with the selected rows only', () => {
    const boxes = el.querySelectorAll<HTMLInputElement>('tbody input[type=checkbox]');
    boxes[0].click(); boxes[2].click(); fixture.detectChanges();
    expect(el.querySelector('.bulkbar')?.textContent).toContain('2 selected');
    (el.querySelector('.bulkbar button.btn') as HTMLElement).click();
    expect(host.last.action).toBe('x'); expect(host.last.rows.map((r: any) => r.id)).toEqual([1, 3]);
    t.go(1); fixture.detectChanges();
    expect(el.querySelector('.bulkbar')).toBeNull();      // selection is cleared when the page changes
  });
  it('select-all selects the visible page only', () => {
    t.togglePage(true); fixture.detectChanges();
    expect(t.selected().size).toBe(10);
  });
});

describe('toCsv', () => {
  it('quotes values and neutralises spreadsheet formulas', () => {
    const csv = toCsv([{ name: '=HYPERLINK("x")', price: 5 }, { name: 'a "b", c', price: 6 }], COLS.slice(0, 2));
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"a ""b"", c"');
    expect(csv.split('\r\n')[0]).toBe('"Name","Price"');
  });
});
