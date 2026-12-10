import { Component, computed, input, output, signal } from '@angular/core';
import { compact } from '../core/fmt';

export interface Series { name: string; values: number[]; color?: string }
export const C = ['var(--s1)', 'var(--s2)', 'var(--s3)'];

/** Line/area chart with a crosshair tooltip. >= 2 series get a legend. */
@Component({
  selector: 'kf-line-chart',
  standalone: true,
  template: `
    @if (series().length > 1) {
      <div class="legend">@for (s of series(); track s.name; let i = $index) { <span><i [style.background]="s.color || colors[i]"></i>{{ s.name }}</span> }</div>
    }
    <div class="chart-wrap" (mouseleave)="hover.set(-1)">
      <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" preserveAspectRatio="none" role="img" [attr.aria-label]="label()" (mousemove)="move($event)">
        @for (t of ticks(); track t.y) {
          <line [attr.x1]="L" [attr.x2]="W - 8" [attr.y1]="t.y" [attr.y2]="t.y" class="gl"/>
          <text [attr.x]="L - 6" [attr.y]="t.y + 4" class="axis" text-anchor="end">{{ t.text }}</text>
        }
        @for (x of xt(); track x.i) { <text [attr.x]="x.x" [attr.y]="H - 6" class="axis" text-anchor="middle">{{ x.text }}</text> }
        @for (s of paths(); track s.name; let i = $index) {
          @if (i === 0 && series().length === 1) { <path [attr.d]="s.area" [attr.fill]="s.color" opacity=".10"/> }
          <path [attr.d]="s.line" fill="none" [attr.stroke]="s.color" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
        }
        @if (hover() >= 0) {
          <line [attr.x1]="hx()" [attr.x2]="hx()" [attr.y1]="T" [attr.y2]="H - B" class="cross"/>
          @for (s of paths(); track s.name) { <circle [attr.cx]="hx()" [attr.cy]="s.ys[hover()]" r="4" [attr.fill]="s.color" stroke="var(--surface)" stroke-width="2"/> }
        }
      </svg>
      @if (hover() >= 0) {
        <div class="tip" [style.left.%]="hx() / W * 100" [class.flip]="hx() > W * .6">
          <b>{{ labels()[hover()] }}</b>
          @for (s of series(); track s.name; let i = $index) { <div><i [style.background]="s.color || colors[i]"></i>{{ s.name }}: <b>{{ fmt()(s.values[hover()]) }}</b></div> }
        </div>
      }
    </div>`,
})
export class LineChart {
  labels = input.required<string[]>();
  series = input.required<Series[]>();
  fmt = input<(v: number) => string>((v) => String(v));
  label = input('Line chart');
  colors = C;
  hover = signal(-1);
  readonly W = 720; readonly H = 260; readonly L = 52; readonly T = 12; readonly B = 26;

  private max = computed(() => {
    const m = Math.max(0, ...this.series().flatMap((s) => s.values));
    const mag = Math.pow(10, Math.floor(Math.log10(m || 1)));
    return Math.ceil((m || 1) / mag * 2) / 2 * mag; // round up to a 1/2/2.5 style step
  });
  private x = (i: number) => this.L + (this.labels().length <= 1 ? (this.W - this.L - 8) / 2 : (i / (this.labels().length - 1)) * (this.W - this.L - 8));
  private y = (v: number) => this.T + (1 - v / this.max()) * (this.H - this.T - this.B);
  hx = computed(() => this.x(this.hover()));
  ticks = computed(() => [0, 1, 2, 3, 4].map((k) => ({ y: this.y((this.max() * k) / 4), text: compact((this.max() * k) / 4) })));
  xt = computed(() => {
    const n = this.labels().length; const step = Math.max(1, Math.ceil(n / 7));
    return this.labels().map((text, i) => ({ i, x: this.x(i), text })).filter((p) => p.i % step === 0);
  });
  paths = computed(() => this.series().map((s, k) => {
    const ys = s.values.map((v) => this.y(v));
    const line = s.values.map((_, i) => `${i ? 'L' : 'M'}${this.x(i).toFixed(1)},${ys[i].toFixed(1)}`).join('');
    const area = line + `L${this.x(s.values.length - 1).toFixed(1)},${this.H - this.B}L${this.x(0).toFixed(1)},${this.H - this.B}Z`;
    return { name: s.name, color: s.color || C[k % C.length], ys, line, area };
  }));
  move(e: MouseEvent) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * this.W; const n = this.labels().length;
    if (!n) return;
    this.hover.set(Math.max(0, Math.min(n - 1, Math.round(((px - this.L) / (this.W - this.L - 8)) * (n - 1)))));
  }
}

export interface Bar { label: string; value: number; note?: string }

/** Horizontal ranked bars (HTML, so labels wrap and stay readable). */
@Component({
  selector: 'kf-bars',
  standalone: true,
  template: `
    <div class="bars">
      @for (b of data(); track b.label) {
        <div class="bar-row" [title]="b.label + ': ' + fmt()(b.value)">
          <div class="bar-label">{{ b.label }}</div>
          <div class="bar-track"><div class="bar-fill" [style.width.%]="(b.value / max()) * 100" [style.background]="color()"></div></div>
          <div class="bar-val">{{ fmt()(b.value) }}@if (b.note) { <small>{{ b.note }}</small> }</div>
        </div>
      }
    </div>`,
})
export class Bars {
  data = input.required<Bar[]>();
  fmt = input<(v: number) => string>((v) => String(v));
  color = input('var(--s1)');
  max = computed(() => Math.max(1, ...this.data().map((d) => d.value)));
}

/** Vertical columns (hour of day, day of week). */
@Component({
  selector: 'kf-columns',
  standalone: true,
  template: `
    <div class="cols">
      @for (b of data(); track b.label) {
        <div class="col" [title]="b.label + ': ' + fmt()(b.value)">
          <div class="col-val">{{ b.value > 0 ? short()(b.value) : '' }}</div>
          <div class="col-bar" [style.height.%]="(b.value / max()) * 100" [style.background]="color()"></div>
          <div class="col-label">{{ b.label }}</div>
        </div>
      }
    </div>`,
})
export class Columns {
  data = input.required<Bar[]>();
  fmt = input<(v: number) => string>((v) => String(v));
  short = input<(v: number) => string>((v) => compact(v));
  color = input('var(--s1)');
  max = computed(() => Math.max(1, ...this.data().map((d) => d.value)));
}

/** Donut with legend (share of a total). */
@Component({
  selector: 'kf-donut',
  standalone: true,
  template: `
    <div class="donut-wrap">
      <svg viewBox="0 0 120 120" class="donut" role="img" [attr.aria-label]="label()">
        <circle cx="60" cy="60" r="44" fill="none" stroke="var(--line)" stroke-width="16"/>
        @for (a of arcs(); track a.label) {
          <circle cx="60" cy="60" r="44" fill="none" [attr.stroke]="a.color" stroke-width="16" [attr.stroke-dasharray]="a.dash" [attr.stroke-dashoffset]="a.off" transform="rotate(-90 60 60)"><title>{{ a.label }}: {{ fmt()(a.value) }} ({{ a.pct }}%)</title></circle>
        }
        <text x="60" y="58" text-anchor="middle" class="donut-t">{{ center() }}</text>
        <text x="60" y="73" text-anchor="middle" class="donut-s">{{ sub() }}</text>
      </svg>
      <ul class="donut-leg">@for (a of arcs(); track a.label) { <li><i [style.background]="a.color"></i><span>{{ a.label }}</span><b>{{ fmt()(a.value) }}</b><small>{{ a.pct }}%</small></li> }</ul>
    </div>`,
})
export class Donut {
  data = input.required<Bar[]>();
  fmt = input<(v: number) => string>((v) => String(v));
  center = input('');
  sub = input('');
  label = input('Share chart');
  arcs = computed(() => {
    const total = this.data().reduce((s, d) => s + Math.max(0, d.value), 0) || 1;
    const circ = 2 * Math.PI * 44; let acc = 0;
    return this.data().map((d, i) => {
      const f = Math.max(0, d.value) / total; const o = { label: d.label, value: d.value, pct: (f * 100).toFixed(1), color: C[i % C.length], dash: `${Math.max(0, f * circ - 2)} ${circ}`, off: -acc * circ };
      acc += f; return o;
    });
  });
}

/** KPI card with change vs previous period. */
@Component({
  selector: 'kf-kpi',
  standalone: true,
  template: `
    <div class="kpi" [class.kpi-muted]="muted()" [attr.title]="hint() || null">
      <div class="kpi-label">{{ label() }}</div>
      <div class="kpi-value">{{ value() }}</div>
      @if (change() !== null && change() !== undefined) {
        <div class="kpi-delta" [class.up]="good() ? change()! >= 0 : change()! <= 0" [class.down]="good() ? change()! < 0 : change()! > 0">{{ change()! >= 0 ? '▲' : '▼' }} {{ abs(change()!) }}% <span>vs previous period</span></div>
      }
      @if (hint()) { <div class="kpi-hint">{{ hint() }}</div> }
    </div>`,
})
export class Kpi {
  label = input.required<string>();
  value = input.required<string>();
  change = input<number | null | undefined>(null);
  hint = input('');
  muted = input(false);
  /** true when a rise is good (sales); false for returns/discounts */
  good = input(true);
  abs = (n: number) => Math.abs(n).toFixed(1);
}

/** Explains a feature the source data cannot support, and what to add to the POS. */
@Component({
  selector: 'kf-unavailable',
  standalone: true,
  template: `
    <div class="unavail">
      <div class="unavail-icon">!</div>
      <div>
        <h3>{{ title() }}</h3>
        <p>{{ reason() }}</p>
        @if (required().length) { <p class="req-h">What the POS data needs</p><ul>@for (r of required(); track r) { <li>{{ r }}</li> }</ul> }
      </div>
    </div>`,
})
export class Unavailable {
  title = input('Not available in the source data');
  reason = input.required<string>();
  required = input<string[]>([]);
}

@Component({
  selector: 'kf-state',
  standalone: true,
  template: `
    @if (loading()) { <div class="skeleton-block"><div class="sk"></div><div class="sk"></div><div class="sk short"></div></div> }
    @else if (error()) { <div class="error-box" role="alert">{{ error() }}</div> }
    @else if (empty()) { <div class="empty-box">{{ emptyText() }}</div> }
    @else { <ng-content/> }`,
})
export class State {
  loading = input(false);
  error = input<string | null>(null);
  empty = input(false);
  emptyText = input('No data for this selection.');
}

@Component({
  selector: 'kf-pager',
  standalone: true,
  template: `
    <div class="pager">
      <span>{{ from() }}–{{ to() }} of {{ total() }}</span>
      <button class="btn sm" [disabled]="page() === 0" (click)="go.emit(page() - 1)">Prev</button>
      <span>Page {{ page() + 1 }} / {{ pages() }}</span>
      <button class="btn sm" [disabled]="page() + 1 >= pages()" (click)="go.emit(page() + 1)">Next</button>
    </div>`,
})
export class Pager {
  page = input.required<number>();
  size = input.required<number>();
  total = input.required<number>();
  go = output<number>();
  pages = computed(() => Math.max(1, Math.ceil(this.total() / this.size())));
  from = computed(() => (this.total() === 0 ? 0 : this.page() * this.size() + 1));
  to = computed(() => Math.min(this.total(), (this.page() + 1) * this.size()));
}
