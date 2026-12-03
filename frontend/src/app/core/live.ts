import { effect, inject, signal, untracked } from '@angular/core';
import { Observable } from 'rxjs';
import { errorText } from './api';
import { RangeService } from './range';

/** Loads data for the global date range and reloads when the range or the server data version changes. Call in a field initializer. */
export function liveData<T>(load: (p: Record<string, string>) => Observable<T>) {
  const rs = inject(RangeService);
  const data = signal<T | null>(null);
  const loading = signal(true);
  const error = signal<string | null>(null);
  let seq = 0;
  const manual = signal(0);
  effect(() => {
    const p = rs.params();
    rs.tick();
    manual();
    if (!rs.customReady()) return;
    untracked(() => {
      const mine = ++seq;
      loading.set(true);
      load(p).subscribe({
        next: (v) => { if (mine === seq) { data.set(v); loading.set(false); error.set(null); } },
        error: (e) => { if (mine === seq) { error.set(errorText(e)); loading.set(false); } },
      });
    });
  });
  return { data, loading, error, reload: () => manual.update((n) => n + 1) };
}
