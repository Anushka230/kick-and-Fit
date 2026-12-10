# Product catalogue

A product master that is **separate from the POS data**. Creating a product or variant here never creates a sale and never creates stock.
All routes are under `/api/catalog` and need the owner login (except image bytes, see below).

## Data (migration `V5__catalog.sql`)
`catalog_brand`, `catalog_category` (one level of sub-categories), `catalog_supplier`, `catalog_product`, `catalog_variant`, `catalog_image`, `catalog_audit`.
- Product status: `draft`, `pending_review`, `active`, `archived`. An `active` product needs at least one variant.
- SKU is unique case-insensitively; barcode is unique; colour/size/material/style may appear once per product. Selling price may not exceed MRP.
- Images are stored in PostgreSQL (the Render free tier has no persistent disk), max 5 MB, type decided from the file bytes.
  `GET /api/catalog/images/{uuid}` is public because the id is random and `<img>` tags cannot send a token.

## Endpoints
| Method and path | Purpose |
|---|---|
| `GET/POST /brands`, `/categories`, `/suppliers`; `PUT/DELETE /{kind}/{id}` | reference lists |
| `GET /products` (`search, brandId, categoryId, status, sort, limit, offset`) | list; search matches name, Product ID, SKU, barcode |
| `POST /products` (optionally with `variants`) | create, all-or-nothing |
| `GET/PUT/DELETE /products/{id}` | detail, partial update, archive |
| `GET /products/{id}/history` | audit trail |
| `POST /products/{id}/variants`, `/variants/bulk`; `PUT /variants/{id}` | variants |
| `POST /variants/check` | which SKUs/barcodes already exist |
| `POST /products/bulk` | set status / brand / category or archive many |
| `GET /products/export` | CSV (spreadsheet-formula safe) |
| `GET /stats` | dashboard counts |
| `POST /products/{id}/images`, `DELETE /products/{id}/images/{imageId}` | images |
| `GET /ai/status`, `POST /ai/suggest-product` | AI suggestions from one photo (nothing is saved) |

## AI product creation
Set `ANTHROPIC_API_KEY` (optionally `ANTHROPIC_MODEL`) on the backend, or for a free option `GEMINI_API_KEY` from Google AI Studio (optionally `GEMINI_MODEL`, default `gemini-2.5-flash`). Claude is used when both are set. The model only suggests: sizes are returned only when printed in the photo, prices are never suggested,
and low-confidence fields are flagged for review. The owner edits and saves; saved products start as `pending_review`.

## Import (Excel + invoice PDF) - `V6__catalog_import.sql`
`POST /import/preview` (multipart `excel` .xlsx required, `pdf` optional, 10 MB each) parses and validates and **saves nothing**. `POST /import/validate` re-checks rows the owner edited.
`POST /import/commit` needs `confirmed: true`; it re-validates server side and creates **draft** products in one transaction (all or nothing).
- Columns are matched by title (Name, SKU, Barcode, Brand, Category, Colour, Size, MRP, Selling Price, Cost, Product ID, Gender, Material, Style, Description). Rows sharing a Product ID (or name + brand) become one product with several variants.
- Errors: missing name/SKU/price, selling price above MRP, SKU/barcode/Product ID already in the catalogue or duplicated in the file. Existing products are never merged or overwritten. Unknown brand/category is a warning and is left empty (never auto-created).
- Invoice PDF text is only evidence: each Excel row is marked found / not found on the invoice, and invoice lines not in the sheet are listed but never imported.
- Idempotency: the same files with the same row selection can be committed once (`catalog_import_batch.file_hash`).
- Imports write only `catalog_*` tables.

## Other additions
- `GET /api/audit` (owner only, read-only, paged): the `catalog_audit` trail incl. imports.
- Variants have an optional `price` (`V7__variant_price.sql`), never above the product MRP; null = product price.
- A product can be made `active` (create, update or bulk) only with a category, a selling price above 0 and an active variant.
- Frontend: sidebar groups per the brief (collapsible; choice stored in localStorage), Catalog Mode wizard (`/catalog-mode`, replaces the old AI page), Data Import (`/import`, tabs: catalogue and POS workbook), Audit Log, Settings (read-only), shared toast/confirm/badge kit in `ui/kit.ts`.

## Not built yet
Duplicate-merge tools, catalogue analytics beyond dashboard counts, frontend unit tests, a shared data-table/drawer component for every legacy page (the older POS pages keep their own tables), inventory-movement chart (no reliable stock history in the POS data), a local (offline) OCR engine: scanned invoices are read by the configured AI provider or not at all.
