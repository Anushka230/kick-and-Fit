import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Auth } from '../core/auth';
import { errorText } from '../core/api';

@Component({
  standalone: true, imports: [FormsModule],
  template: `
  <div class="page-head"><div><h1>Account</h1><p>Change the owner password. You stay signed in on this device; any other signed-in device is signed out.</p></div></div>
  <div class="card" style="max-width:460px">
    <form (ngSubmit)="submit()">
      <label>Current password<input class="field" type="password" name="cur" [(ngModel)]="current" autocomplete="current-password" required></label>
      <label>New password <small class="muted">at least 10 characters</small><input class="field" type="password" name="new" [(ngModel)]="next" autocomplete="new-password" minlength="10" required></label>
      <label>Repeat new password<input class="field" type="password" name="rep" [(ngModel)]="repeat" autocomplete="new-password" required></label>
      @if (error()) { <div class="error-box" role="alert">{{ error() }}</div> }
      @if (done()) { <div class="note" role="status">Password changed.</div> }
      <button class="btn accent" [disabled]="busy() || !valid()">{{ busy() ? 'Saving…' : 'Change password' }}</button>
    </form>
  </div>`,
})
export class AccountPage {
  private auth = inject(Auth);
  current = ''; next = ''; repeat = '';
  busy = signal(false); error = signal(''); done = signal(false);
  valid = () => !!this.current && this.next.length >= 10 && this.next === this.repeat && this.next !== this.current;
  submit() {
    if (!this.valid()) return;
    this.busy.set(true); this.error.set(''); this.done.set(false);
    this.auth.changePassword(this.current, this.next).subscribe({
      next: () => { this.busy.set(false); this.done.set(true); this.current = this.next = this.repeat = ''; },
      error: (e) => { this.error.set(errorText(e)); this.busy.set(false); },
    });
  }
}
