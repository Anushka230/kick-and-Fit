# Drill-down reporting API

All endpoints are GET, owner-only (`/api/**` needs the OWNER JWT) and read-only. Single-store application: there is no tenant filter.
Common filters: `range` (today, yesterday, last7, last30, last90, thisYear, all, custom + `from`/`to` as YYYY-MM-DD),
`department`, `category`, `product` (department/category = id or `none`; product = POS item id, which is the SKU).
Only closed invoices count; open (unpaid) invoices are never included.

## Hierarchy that exists in the data
Overall > Department > Category > Product (SKU) > Transaction line. Subcategory, variant, size, colour and brand are
**not in the workbook** (every SubTypeGID/SizeGID/BrandGID is -1); `capabilities.unavailable` in `/summary` says so and the UI shows it.

## Definitions
| Term | Meaning |
|---|---|
| revenue | sum of `quantity x original_price - line discount` on closed SALE invoices (before tax) |
| returns | minus the same sum on closed RETURN invoices (negative invoices; the POS has no return flag) |
| net | revenue - returns |
| orders | distinct closed SALE invoices |
| gross profit | only from sale lines whose own historical `cost_per_item` > 0, returned with `profit_coverage_pct` (share of revenue covered). `null` when no line has a cost. Current item cost is never used (it is 0 for every item) |
| share_pct | row revenue / total revenue of the breakdown |
Line-level revenue differs from invoice sub-totals by cents of POS rounding (0.38 over the whole history).

## Endpoints
- `GET /api/drill/summary?...&grain=day|week|month|year` -> `{kpis, series[], grain, capabilities}`. KPIs: revenue, returns, net, units_sold, units_returned, orders, discounts, avg_order_value, profit, profit_margin_pct, profit_coverage_pct.
- `GET /api/drill/breakdown?level=department|category|product&q=&sort=revenue|net|units|orders|returns|profit|name&dir=asc|desc` -> `{level, next, rows[], totalRevenue}`; each row has key, label, revenue, returns, net, units_sold, units_returned, orders, share_pct, profit, last_sold. `dir=asc` gives lowest sellers.
- `GET /api/drill/transactions?...&q=&kind=SALE|RETURN&sort=date|amount|qty|product|invoice&dir=&page=&size=` (size max 200) -> `{rows[], total, page, size, totals{n,amount,sales,returns,units}}`. Row: invoice_id, line_number, started_at, sku, product, department, category, quantity, unit_price, discount, amount, kind, payment_methods.
- `GET /api/drill/transactions/export?...` -> CSV (UTF-8, opens in Excel), max 50,000 rows, cells starting with `= + - @` are prefixed with `'`.
- `GET /api/drill/inventory?level=department|category|product&department=&category=&product=` -> POS stock snapshot per group (stock_units = positive quantities, negative_products, sold_last_90d, last_sold, slow_moving, never_sold) + `ageing` buckets + `notes`. "As of" is the latest sale date in the data. Ageing is **days since last sale**, because receipt dates do not exist.
- `GET /api/drill/movement?...&grain=` -> units sold / returned / net out per period and the current stock snapshot. **Opening stock, stock received, adjustments and closing stock are not in the workbook**, so a true ledger is not produced.
- Transaction detail: existing `GET /api/orders/{invoiceId}`.

## Not available (and what is needed)
Inventory valuation and margin by product (purchase cost), low-stock alerts (reorder level), size/colour/variant/subcategory/brand analytics
(those attributes on items), stock ledger (receipts and adjustments). Nothing is estimated or invented.

## Tests
`DrillDownIntegrationTest` (backend): totals tie out across all levels, to independent SQL on the raw tables, and to the older KPI API; pagination; date filter; open invoices excluded; CSV export; input validation; auth.
Run with `KF_WORKBOOK`, `KF_TEST_DB_URL` (database name must contain "test"), `DB_USERNAME`, `DB_PASSWORD`, then `mvn test`.
