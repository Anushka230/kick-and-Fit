import { Injectable, inject } from '@angular/core';
import { Auth } from '../core/auth';

export interface Brand { id: string; name: string }
export interface Category { id: string; name: string; parentId: string | null }
export interface Supplier { id: string; name: string; contact: string | null; email: string | null; phone: string | null }
export type ProductStatus = 'draft' | 'pending_review' | 'active' | 'archived';
export type Gender = 'men' | 'women' | 'unisex' | 'kids';
export const STATUS_LABEL: Record<ProductStatus, string> = { draft: 'Draft', pending_review: 'Pending review', active: 'Active', archived: 'Archived' };
export const GENDER_LABEL: Record<Gender, string> = { men: 'Men', women: 'Women', unisex: 'Unisex', kids: 'Kids' };
export type AttrMap = Record<string, string | number | boolean>;

export interface Variant { id: string; sku: string; barcode: string | null; size: string | null; color: string | null; material: string | null; style: string | null; price: number | null; status: 'active' | 'inactive' }
export interface ProductListItem {
  id: string; name: string; status: ProductStatus; brandName: string | null; categoryName: string | null; sellingPrice: number; currency: string;
  productCode: string | null; imageUrl: string | null; firstSku: string | null; variantCount: number; createdAt: string; updatedAt: string;
}
export interface Product {
  id: string; name: string; description: string | null; status: ProductStatus; brandId: string | null; brandName: string | null;
  categoryId: string | null; categoryName: string | null; categoryParentName: string | null; supplierId: string | null; supplierName: string | null;
  productType: string | null; gender: Gender | null; currency: string; productCode: string | null; manufacturer: string | null; attributes: AttrMap;
  purchasePrice: number | null; sellingPrice: number; mrp: number | null; discountPercent: number | null; taxPercent: number | null;
  createdAt: string; updatedAt: string; variants: Variant[]; images: { id: string; url: string; alt: string | null }[];
}
export interface ProductPage { total: number; limit: number; offset: number; items: ProductListItem[] }
export interface CatalogueStats {
  products: { total: number; active: number; draft: number; pendingReview: number; archived: number }; variants: number;
  recent: { id: string; name: string; status: ProductStatus; createdAt: string; imageUrl: string | null; brandName: string | null }[];
}
export interface HistoryRow { id: number; entity: 'product' | 'variant'; action: string; changes: Record<string, unknown>; createdAt: string; userEmail: string | null }
export interface Conflict { kind: 'sku' | 'barcode'; value: string; productId: string; productName: string }
export interface Suggestion {
  name: string | null; brand: { text: string | null; matchedId: string | null }; category: { text: string | null; matchedId: string | null };
  productType: string | null; gender: Gender | null; color: string | null; material: string | null; style: string | null; description: string | null;
  sizesVisible: string[]; notes: string | null; review: string[];
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
  get pretty(): string { return this.message; }
}

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const MAX_IMAGE_MB = 5;

/** ids arrive as numbers from the Java API; the screens treat them as strings (they come from <select> values). */
const idReviver = (key: string, v: unknown) => (typeof v === 'number' && (key === 'id' || key.endsWith('Id') || key === 'matchedId') ? String(v) : v);

/**
 * Talks to /api/catalog/**. Same-origin, so on Render the static site's /api/* rewrite reaches the backend.
 * Authentication is the dashboard's own session token.
 */
@Injectable({ providedIn: 'root' })
export class CatalogApi {
  private auth = inject(Auth);
  readonly canWrite = () => true; // every signed-in user is the owner

  /** Image URLs returned by the API are already absolute paths on this origin. */
  asset(path: string | null | undefined): string { return path ?? ''; }

  private qs(query?: Record<string, string | number | undefined>): string {
    if (!query) return '';
    const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
    return q ? '?' + q : '';
  }
  get<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T> { return this.send<T>('GET', path + this.qs(query)); }
  post<T>(path: string, body: unknown): Promise<T> { return this.send<T>('POST', path, body); }
  /** multipart upload (the browser sets the boundary header) */
  async postForm<T>(path: string, form: FormData): Promise<T> {
    const res = await this.raw('POST', path, form);
    return JSON.parse(await res.text(), idReviver) as T;
  }
  put<T>(path: string, body: unknown): Promise<T> { return this.send<T>('PUT', path, body); }
  del(path: string): Promise<void> { return this.send<void>('DELETE', path); }

  uploadImage(productId: string, file: File): Promise<{ id: string; url: string }> {
    return this.send('POST', `/products/${productId}/images?alt=${encodeURIComponent(file.name.slice(0, 150))}`, file);
  }
  suggest(file: File): Promise<Suggestion> { return this.send('POST', '/ai/suggest-product', file); }

  async downloadCatalogue(query: Record<string, string | undefined>): Promise<void> {
    const res = await this.raw('GET', '/products/export' + this.qs(query));
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = 'catalogue.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  private async raw(method: string, path: string, body?: BodyInit | null, contentType?: string): Promise<Response> {
    const headers: Record<string, string> = {};
    if (contentType) headers['Content-Type'] = contentType;
    const t = this.auth.token(); if (t) headers['Authorization'] = `Bearer ${t}`;
    let res: Response;
    try { res = await fetch('/api/catalog' + path, { method, headers, body }); }
    catch { throw new ApiError(0, 'Cannot reach the server.'); }
    if (!res.ok) {
      const data = await res.clone().json().catch(() => ({}));
      if (res.status === 401) this.auth.logout();
      throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
    }
    return res;
  }

  private async send<T>(method: string, path: string, body?: unknown): Promise<T> {
    const isFile = body instanceof Blob;
    const res = await this.raw(method, path, body === undefined ? undefined : isFile ? body : JSON.stringify(body), isFile ? (body as Blob).type : body !== undefined ? 'application/json' : undefined);
    if (res.status === 204) return undefined as T;
    return JSON.parse(await res.text(), idReviver) as T;
  }
}

export const val = (e: Event): string => (e.target as HTMLInputElement | HTMLSelectElement).value;
export const num = (s: string): number | null => (s.trim() === '' || isNaN(Number(s)) ? null : Number(s));
export const money = (n: number | null | undefined, currency = 'INR'): string => {
  if (n == null) return '—';
  try { return n.toLocaleString(undefined, { style: 'currency', currency }); } catch { return `${currency} ${n}`; }
};
export const shortDate = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
