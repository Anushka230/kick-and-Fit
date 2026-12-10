import { TestBed } from '@angular/core/testing';
import { Component } from '@angular/core';
import { Confirm, Drawer, Field, Overlays, Toast } from './kit';

describe('Confirm dialog', () => {
  it('resolves true on confirm and false on cancel', async () => {
    const f = TestBed.createComponent(Overlays); const c = TestBed.inject(Confirm);
    const yes = c.ask({ title: 'Delete?', message: 'Sure?' }); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Delete?');
    (f.nativeElement.querySelectorAll('.modal .btn')[1] as HTMLElement).click();
    expect(await yes).toBeTrue();
    const no = c.ask({ title: 'Again?', message: 'm', danger: true }); f.detectChanges();
    expect(f.nativeElement.querySelector('.modal .btn.danger')).not.toBeNull();
    (f.nativeElement.querySelectorAll('.modal .btn')[0] as HTMLElement).click();
    expect(await no).toBeFalse(); f.detectChanges();
    expect(f.nativeElement.querySelector('.modal')).toBeNull();
  });
});

describe('Toast', () => {
  it('shows success and error messages and can dismiss them', () => {
    const f = TestBed.createComponent(Overlays); const t = TestBed.inject(Toast);
    t.ok('Saved'); t.err('Failed'); f.detectChanges();
    expect(f.nativeElement.querySelectorAll('.toast-item').length).toBe(2);
    expect(f.nativeElement.querySelector('.toast-item.err')?.getAttribute('role')).toBe('alert');
    (f.nativeElement.querySelector('.x') as HTMLElement).click(); f.detectChanges();
    expect(f.nativeElement.querySelectorAll('.toast-item').length).toBe(1);
  });
});

@Component({ standalone: true, imports: [Drawer, Field], template: `<kf-drawer [open]="open" title="Detail" (closed)="open = false; n = n + 1">body</kf-drawer>
  <kf-field label="Name" [required]="true" [error]="err"><input></kf-field>` })
class Host { open = true; n = 0; err = ''; }

describe('Drawer and Field', () => {
  it('closes on Escape and on backdrop click, and renders nothing when closed', () => {
    const f = TestBed.createComponent(Host); f.detectChanges();
    expect(f.nativeElement.querySelector('.drawer')?.textContent).toContain('body');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); f.detectChanges();
    expect(f.componentInstance.open).toBeFalse(); expect(f.nativeElement.querySelector('.drawer')).toBeNull();
    f.componentInstance.open = true; f.detectChanges();
    (f.nativeElement.querySelector('.drawer-bg') as HTMLElement).click(); f.detectChanges();
    expect(f.componentInstance.n).toBe(2);
  });
  it('shows the field error and marks it required', () => {
    const f = TestBed.createComponent(Host); f.componentInstance.err = 'Name is required.'; f.detectChanges();
    const fld = f.nativeElement.querySelector('kf-field'); expect(fld.textContent).toContain('Name is required.'); expect(fld.querySelector('.fld.miss')).not.toBeNull();
    expect(fld.textContent).toContain('*');
  });
});
