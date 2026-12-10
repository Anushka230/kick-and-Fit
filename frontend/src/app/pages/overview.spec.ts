import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { granularityFor, OverviewPage } from './overview';

describe('Overview', () => {
  it('picks a sensible default grouping per range', () => {
    expect(granularityFor({ range: 'last30' })).toBe('day'); expect(granularityFor({ range: 'thisYear' })).toBe('week'); expect(granularityFor({ range: 'all' })).toBe('month');
    expect(granularityFor({ range: 'custom', from: '2026-01-01', to: '2026-01-31' })).toBe('day');
  });

  it('the Day/Week/Month toggle re-requests the series and movement with that grouping', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(OverviewPage); f.detectChanges(); await f.whenStable();
    const flushAll = () => http.match(() => true).forEach((r) => {
      const u = r.request.url;
      r.flush(u.includes('/kpis') ? { current: { gross_sales: '1' }, previous: null } : u.includes('/payments/summary') ? { by_type: [] } : u.includes('/drill/movement') ? { periods: [] } : []);
    });
    flushAll(); f.detectChanges();
    const buttons = [...(f.nativeElement as HTMLElement).querySelectorAll('.seg button')] as HTMLElement[];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Auto', 'Day', 'Week', 'Month']);
    buttons[2].click(); f.detectChanges(); await f.whenStable();
    const reqs = http.match(() => true);
    expect(reqs.find((r) => r.request.url.includes('/sales/series'))?.request.params.get('granularity')).toBe('week');
    expect(reqs.find((r) => r.request.url.includes('/drill/movement'))?.request.params.get('grain')).toBe('week');
    expect(buttons[2].classList).toContain('on');
  });
});
