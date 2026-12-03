const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const num = new Intl.NumberFormat('en-US');

export const money = (v: any) => (v === null || v === undefined ? '—' : usd.format(+v));
export const money0 = (v: any) => (v === null || v === undefined ? '—' : usd0.format(+v));
export const int = (v: any) => (v === null || v === undefined ? '—' : num.format(+v));
export const pct = (v: any) => (v === null || v === undefined ? '—' : (+v).toFixed(1) + '%');
export const compact = (v: number) => (Math.abs(v) >= 1000 ? (v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1) + 'k' : String(Math.round(v)));
export const dt = (s: string) => (s ? s.replace('T', ' ').slice(0, 16) : '—');
export const day = (s: string) => (s ? new Date(s + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
export const DOW = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const hourLabel = (h: number) => (h === 0 ? '12a' : h < 12 ? h + 'a' : h === 12 ? '12p' : h - 12 + 'p');
/** change vs previous period in % (null when there is no base) */
export const delta = (cur: number, prev: number | null | undefined) => (prev === null || prev === undefined || +prev === 0 ? null : ((cur - +prev) / Math.abs(+prev)) * 100);
