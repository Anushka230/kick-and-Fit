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

## Not built yet
Excel bulk import for the catalogue, invoice PDF extraction, duplicate-merge tools and catalogue analytics beyond the dashboard counts.
