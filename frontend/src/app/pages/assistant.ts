import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorText } from '../core/api';

@Component({
  standalone: true, imports: [FormsModule],
  template: `
  <div class="page-head"><div><h1>Ask the store</h1><p>Plain-English questions answered by exact database queries. It never estimates; if it can't calculate something, it says why.</p></div></div>
  <div class="chat">
    <form class="ask" (ngSubmit)="ask(q)"><input class="field" name="q" [(ngModel)]="q" placeholder="e.g. Which products sold the most this month?" maxlength="300" aria-label="Question"><button class="btn accent" [disabled]="busy() || !q.trim()">Ask</button></form>
    <div class="chips">@for (e of examples(); track e) { <button class="chip" (click)="ask(e)">{{ e }}</button> }</div>
    @if (error()) { <div class="error-box">{{ error() }}</div> }
    @for (a of history(); track $index) {
      <div class="card answer">
        <div class="muted">“{{ a.q }}”</div>
        <h3 style="margin:6px 0">{{ a.answer }}</h3>
        @if (a.rows.length) {
          <div class="table-wrap"><table><thead><tr>@for (c of a.columns; track c) { <th>{{ c.replace('_', ' ') }}</th> }</tr></thead>
            <tbody>@for (r of a.rows; track $index) { <tr>@for (c of a.columns; track c) { <td>{{ r[c] }}</td> }</tr> }</tbody></table></div>
        }
        <div class="basis">Period: {{ a.period }} · Basis: {{ a.basis }}</div>
      </div>
    }
  </div>`,
})
export class AssistantPage {
  private api = inject(Api);
  q = ''; busy = signal(false); error = signal(''); history = signal<any[]>([]); examples = signal<string[]>([]);
  constructor() { this.api.get<string[]>('/assistant/examples').subscribe((e) => this.examples.set(e)); }
  ask(text: string) {
    if (!text.trim()) return;
    this.busy.set(true); this.error.set('');
    this.api.post('/assistant', { question: text }).subscribe({
      next: (a: any) => { this.history.update((h) => [{ ...a, q: text }, ...h]); this.busy.set(false); this.q = ''; },
      error: (e) => { this.error.set(errorText(e)); this.busy.set(false); },
    });
  }
}
