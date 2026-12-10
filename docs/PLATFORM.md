# Platform notes

## Architecture
Angular 20 (standalone components, signals) -> Spring Boot 3.4 / Java 21 -> PostgreSQL (JdbcTemplate, Flyway). Single owner, JWT. No fake or demo data ships in the app: every number comes from the POS import tables or the owner's own catalogue entries.

### Frontend layout
- `pages/shell.ts`: sidebar (groups per the brief, collapsible, overlay on small screens), date range, overlays. Each destination appears once.
- `ui/table.ts` `kf-table`: the only table component for list pages. Client mode (give it all rows) or server mode (give it a page, it emits `query`). Search, sort, paging, page size, selection, bulk actions, column visibility, CSV export (formula-safe).
- `ui/kit.ts`: `Toast`, `Confirm` (promise dialog), `kf-drawer`, `kf-field`, `kf-badge`, `kf-search`, `kf-empty`. `ui/ui.ts`: charts, KPI card, skeleton/empty/error state, pager.
- Detail views: orders and customers open in `kf-drawer`; products open the product page (they have variants, images and history).
- `catalog/`: catalogue list, product form/detail, Catalog Mode, import, brands/categories/suppliers.

### Backend layout
`api/` analytics and POS reports (read-only), `catalog/` product master (`CatalogService`, `CatalogImportService`, `AiService`), `security/`, `ingest/` (POS workbook). `api/Paging` is the shared page type and clamp rules.

## Migrations (additive)
V5 catalogue, V6 import batches, V7 variant price, V8 indexes.

## Business definitions (dashboard)
- Orders / Total orders: closed sale invoices (open invoices are excluded and shown separately).
- Total revenue: gross sales on closed sale invoices before discounts, returns and tax. Net sales: sales minus returns, before tax. Average order value: sales before tax / orders. Units sold: units on sale lines. Returns: closed invoices with a negative sub-total (the POS has no return flag).
- Money uses BigDecimal end to end; KPI figures are reconciled with the invoice table in `ReliabilityTest`.
- Not calculated, on purpose: profit/margin and inventory value (item cost is 0 in the POS data), inventory movement (no reliable stock history), size/colour sales (not in POS items).

## Security
All `/api/**` needs the owner JWT except login, health, the POS connector key route and catalogue image bytes (random UUID, served nosniff with a locked-down CSP). Uploads are validated by content, not extension: images by magic bytes, xlsx/pdf by signature, size limits 5 MB / 10 MB. Exports neutralise spreadsheet formulas.

## Scanned invoices (AI reading)
A text PDF is read directly. A PDF with no text layer is rendered page by page (first 5 pages) and, only when GEMINI_API_KEY or ANTHROPIC_API_KEY is set, sent to that provider to read the product lines. The result is flagged "read by an AI service", is used only to mark which Excel rows appear on the invoice, and never creates or changes a product. Without a key, or if the provider fails, the preview shows a warning and the import still works. The provider call itself is covered by a stubbed test, not by a live call.

## Inventory movement
The dashboard chart shows units sold and returned per period (from `/api/drill/movement`). Stock received and adjustments are not in the POS data, so it is movement through sales, not a stock-level ledger.

## Known limits
- Real-time POS synchronisation is not claimed: data arrives by workbook import or the connector endpoint, and the dashboard polls the data version every 10 s.
- The Render static-site rewrite proxies uploads to the API; very large uploads may be limited by Render, hence the 10 MB cap. Not tested on Render itself.
- The API image was smoke-tested locally (Docker, production-style settings, real HTTP upload). That is not a Render production test.
