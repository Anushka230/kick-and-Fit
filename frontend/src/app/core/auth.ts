import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpInterceptorFn } from '@angular/common/http';
import { Router } from '@angular/router';
import { tap } from 'rxjs';

const KEY = 'kf.token';

@Injectable({ providedIn: 'root' })
export class Auth {
  private http = inject(HttpClient);
  private router = inject(Router);
  // sessionStorage: the token is dropped when the tab closes
  token = signal<string | null>(sessionStorage.getItem(KEY));
  user = signal<string>('');

  login(username: string, password: string) {
    return this.http.post<{ token: string; username: string }>('/api/auth/login', { username, password }).pipe(
      tap((r) => { sessionStorage.setItem(KEY, r.token); this.token.set(r.token); this.user.set(r.username); }));
  }
  changePassword(currentPassword: string, newPassword: string) {
    return this.http.post<{ token: string; username: string }>('/api/auth/password', { currentPassword, newPassword }).pipe(
      tap((r) => { sessionStorage.setItem(KEY, r.token); this.token.set(r.token); }));
  }
  logout() {
    sessionStorage.removeItem(KEY);
    this.token.set(null);
    this.router.navigateByUrl('/login');
  }
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(Auth);
  const t = auth.token();
  const r = t && req.url.startsWith('/api') ? req.clone({ setHeaders: { Authorization: `Bearer ${t}` } }) : req;
  return next(r).pipe(tap({ error: (e) => { if (e.status === 401 && !req.url.includes('/auth/login') && !req.url.includes('/auth/password')) auth.logout(); } }));
};
