import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class Api {
  private http = inject(HttpClient);
  get<T = any>(path: string, params: Record<string, any> = {}): Observable<T> {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
    return this.http.get<T>('/api' + path, { params: p });
  }
  blob(path: string, params: Record<string, any> = {}): Observable<Blob> {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
    return this.http.get('/api' + path, { params: p, responseType: 'blob' });
  }
  post<T = any>(path: string, body: any): Observable<T> { return this.http.post<T>('/api' + path, body); }
  put<T = any>(path: string, body: any): Observable<T> { return this.http.put<T>('/api' + path, body); }
  delete<T = any>(path: string): Observable<T> { return this.http.delete<T>('/api' + path); }
  upload<T = any>(path: string, file: File, force = false): Observable<T> {
    const f = new FormData();
    f.append('file', file);
    return this.http.post<T>('/api' + path + (force ? '?force=true' : ''), f);
  }
}

export function errorText(e: any): string {
  return e?.error?.error || (e?.status === 0 ? 'Cannot reach the server.' : 'Something went wrong.');
}
