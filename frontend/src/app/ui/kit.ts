import { Component, Injectable, input, output, signal } from '@angular/core';

/** Toast notifications. Inject `Toast` anywhere and call ok() / err(). Rendered once by <kf-overlays> in the shell. */
@Injectable({ providedIn: 'root' })
export class Toast {
  items = signal<{ id: number; kind: 'ok' | 'err'; text: string }[]>([]);
  private n = 0;
  private push(kind: 'ok' | 'err', text: string, ms: number) {
    const id = ++this.n;
    this.items.update((a) => [...a.slice(-3), { id, kind, text }]);
    setTimeout(() => this.dismiss(id), ms);
  }
  ok(text: string) { this.push('ok', text, 4000); }
  err(text: string) { this.push('err', text, 8000); }
  dismiss(id: number) { this.items.update((a) => a.filter((t) => t.id !== id)); }
}

export interface ConfirmOptions { title: string; message: string; confirmLabel?: string; danger?: boolean }

/** Promise-based confirmation dialog for destructive or irreversible actions: `if (await confirm.ask({...})) ...` */
@Injectable({ providedIn: 'root' })
export class Confirm {
  state = signal<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  ask(o: ConfirmOptions): Promise<boolean> {
    return new Promise((resolve) => this.state.set({ ...o, resolve }));
  }
  close(v: boolean) { const s = this.state(); this.state.set(null); s?.resolve(v); }
}

@Component({
  selector: 'kf-overlays', standalone: true,
  template: `
    <div class="toasts" aria-live="polite">
      @for (t of toast.items(); track t.id) {
        <div class="toast-item" [class.err]="t.kind === 'err'" [attr.role]="t.kind === 'err' ? 'alert' : 'status'">
          <span>{{ t.text }}</span><button class="x" (click)="toast.dismiss(t.id)" aria-label="Dismiss">×</button>
        </div>
      }
    </div>
    @if (confirm.state(); as c) {
      <div class="modal-back" (click)="confirm.close(false)" (keydown.escape)="confirm.close(false)">
        <div class="modal" role="alertdialog" aria-modal="true" [attr.aria-label]="c.title" (click)="$event.stopPropagation()">
          <h3>{{ c.title }}</h3><p>{{ c.message }}</p>
          <div class="actions"><span class="spacer"></span>
            <button class="btn ghost" (click)="confirm.close(false)">Cancel</button>
            <button class="btn" [class.danger]="c.danger" autofocus (click)="confirm.close(true)">{{ c.confirmLabel || 'Confirm' }}</button></div>
        </div>
      </div>
    }`,
})
export class Overlays {
  constructor(public toast: Toast, public confirm: Confirm) {}
}

/** Status badge used by every table: draft, pending review, active, archived, ok, error... */
@Component({
  selector: 'kf-badge', standalone: true,
  template: `<span class="pill" [class.good]="tone() === 'good'" [class.bad]="tone() === 'bad'" [class.warn]="tone() === 'warn'" [class.info]="tone() === 'info'"><ng-content/></span>`,
})
export class Badge { tone = input<'good' | 'bad' | 'warn' | 'info' | 'neutral'>('neutral'); }

@Component({
  selector: 'kf-empty', standalone: true,
  template: `<div class="empty-box"><b>{{ title() }}</b>@if (hint()) { <div class="muted">{{ hint() }}</div> }<ng-content/></div>`,
})
export class Empty { title = input.required<string>(); hint = input(''); }

/** Debounced search box. Emits the trimmed text 300 ms after typing stops, or immediately on Enter. */
@Component({
  selector: 'kf-search', standalone: true,
  template: `<input class="field search" type="search" [placeholder]="placeholder()" [value]="value()" (input)="typed($any($event.target).value)" (keydown.enter)="flush($any($event.target).value)" [attr.aria-label]="placeholder()">`,
})
export class Search {
  placeholder = input('Search…'); value = input('');
  changed = output<string>();
  private t: ReturnType<typeof setTimeout> | undefined;
  typed(v: string) { clearTimeout(this.t); this.t = setTimeout(() => this.changed.emit(v.trim()), 300); }
  flush(v: string) { clearTimeout(this.t); this.changed.emit(v.trim()); }
}

/** Side drawer used for every detail view (order, customer, product...). Escape or the backdrop closes it. */
@Component({
  selector: 'kf-drawer', standalone: true,
  host: { '(document:keydown.escape)': 'closed.emit()' },
  template: `
    @if (open()) {
      <div class="drawer-bg" (click)="closed.emit()"></div>
      <aside class="drawer" role="dialog" aria-modal="true" [attr.aria-label]="title()">
        <div class="drawer-head"><h1>{{ title() }}</h1><button class="btn ghost sm" (click)="closed.emit()">Close</button></div>
        <ng-content/>
      </aside>
    }`,
})
export class Drawer { open = input(false); title = input(''); closed = output<void>(); }

/** Labelled form field with hint and error text. Put the input/select inside. */
@Component({
  selector: 'kf-field', standalone: true,
  template: `<label class="fld" [class.miss]="!!error()"><span>{{ label() }}@if (required()) { <b aria-hidden="true"> *</b> }</span><ng-content/>
    @if (error()) { <span class="msg" role="alert">{{ error() }}</span> } @else if (hint()) { <span class="hint">{{ hint() }}</span> }</label>`,
})
export class Field { label = input.required<string>(); hint = input(''); error = input(''); required = input(false); }
