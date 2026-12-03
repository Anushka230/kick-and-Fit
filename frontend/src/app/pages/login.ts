import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Auth } from '../core/auth';
import { errorText } from '../core/api';

@Component({
  standalone: true, imports: [FormsModule],
  template: `
  <div class="login">
    <div class="login-art">
      <div class="brand" style="padding:0">Kicks <b>&amp;</b> Fits<small>MERCHANT DASHBOARD</small></div>
      <div class="big">Know<br>what <b>moves.</b></div>
      <div style="color:#8d8b93">Sales, stock, payments and returns from your POS, in one place.</div>
    </div>
    <div class="login-form">
      <form (ngSubmit)="submit()">
        <h1 style="font-size:26px">Owner sign in</h1>
        <label>Username<input class="field" name="u" [(ngModel)]="user" autocomplete="username" required></label>
        <label>Password<input class="field" name="p" type="password" [(ngModel)]="pass" autocomplete="current-password" required></label>
        @if (error()) { <div class="error-box" role="alert">{{ error() }}</div> }
        <button class="btn accent" [disabled]="busy() || !user || !pass">{{ busy() ? 'Signing in…' : 'Sign in' }}</button>
      </form>
    </div>
  </div>`,
})
export class LoginPage {
  private auth = inject(Auth); private router = inject(Router);
  user = ''; pass = ''; busy = signal(false); error = signal('');
  submit() {
    this.busy.set(true); this.error.set('');
    this.auth.login(this.user, this.pass).subscribe({
      next: () => this.router.navigateByUrl('/overview'),
      error: (e) => { this.error.set(errorText(e)); this.busy.set(false); },
    });
  }
}
