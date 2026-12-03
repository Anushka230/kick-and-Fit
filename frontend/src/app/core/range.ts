import { Injectable, computed, inject, signal } from '@angular/core';
import { Api } from './api';
import { interval } from 'rxjs';

export const PRESETS = [
  { id: 'today', label: 'Today' }, { id: 'yesterday', label: 'Yesterday' }, { id: 'last7', label: 'Last 7 days' },
  { id: 'last30', label: 'Last 30 days' }, { id: 'last90', label: 'Last 90 days' }, { id: 'thisYear', label: 'This year' },
  { id: 'all', label: 'All time' }, { id: 'custom', label: 'Custom range' },
];

/** The date range shared by every page, plus a tick that bumps whenever new data lands (polling the data version). */
@Injectable({ providedIn: 'root' })
export class RangeService {
  private api = inject(Api);
  name = signal('last30');
  from = signal('');
  to = signal('');
  tick = signal(0);
  meta = signal<any>(null);
  private version = '';

  params = computed<Record<string, string>>(() =>
    this.name() === 'custom' ? { range: 'custom', from: this.from(), to: this.to() } : ({ range: this.name() } as Record<string, string>));
  label = computed(() => PRESETS.find((p) => p.id === this.name())?.label ?? '');
  customReady = computed(() => this.name() !== 'custom' || (!!this.from() && !!this.to() && this.from() <= this.to()));

  set(name: string) { this.name.set(name); }
  setCustom(from: string, to: string) { this.from.set(from); this.to.set(to); }

  startPolling() {
    const check = () => this.api.get('/meta').subscribe({
      next: (m) => {
        this.meta.set(m);
        if (this.version && m.data_version !== this.version) this.tick.update((n) => n + 1);
        this.version = m.data_version;
      }, error: () => {} });
    check();
    return interval(10000).subscribe(check);
  }
}
