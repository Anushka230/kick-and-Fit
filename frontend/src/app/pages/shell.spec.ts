import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { Shell } from './shell';

describe('Shell layout', () => {
  beforeEach(() => localStorage.removeItem('kf.sidebar'));
  beforeEach(() => TestBed.configureTestingModule({ imports: [Shell], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] }));
  function make() {
    const f = TestBed.createComponent(Shell); f.detectChanges();
    TestBed.inject(HttpTestingController).match(() => true).forEach((r) => r.flush({ data_version: 'v', last_date: '2026-01-01', timezone: 'UTC' }));
    return f;
  }
  it('collapses the sidebar and remembers the choice', () => {
    const f = make(); const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.shell')?.classList).not.toContain('collapsed');
    (el.querySelector('.collapse-btn') as HTMLElement).click(); f.detectChanges();
    expect(el.querySelector('.shell')?.classList).toContain('collapsed'); expect(localStorage.getItem('kf.sidebar')).toBe('collapsed');
    expect(el.querySelector('.collapse-btn')?.getAttribute('aria-pressed')).toBe('true');
    const g = make(); expect((g.nativeElement as HTMLElement).querySelector('.shell')?.classList).toContain('collapsed');   // restored on the next visit
  });
  it('opens as an overlay on small screens and closes on the scrim', () => {
    const f = make(); const el = f.nativeElement as HTMLElement;
    (el.querySelector('.menu-btn') as HTMLElement).click(); f.detectChanges();
    expect(el.querySelector('.side')?.classList).toContain('open'); expect(el.querySelector('.scrim')).not.toBeNull();
    (el.querySelector('.scrim') as HTMLElement).click(); f.detectChanges();
    expect(el.querySelector('.side')?.classList).not.toContain('open');
  });
  it('renders every nav label once, each as a link', () => {
    const f = make(); const labels = [...(f.nativeElement as HTMLElement).querySelectorAll('a.nav .lbl')].map((x) => x.textContent);
    expect(labels.length).toBe(17); expect(new Set(labels).size).toBe(17);
  });
});
