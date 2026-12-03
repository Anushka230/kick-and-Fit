# Kicks & Fits: Phase 1 audit (no code changed)

Scope: repository `KicksAndFits-Dashboard` at commit 946782e plus local changes. Everything below was checked in the code or the live database, not assumed.

## 1. What the product is today
A **read-only analytics dashboard** over POS data. Data enters only through (a) Excel workbook import and (b) an unfinished connector endpoint. There is **no way to create or edit a product, order, customer, purchase or payment inside the app**. The brief describes a retail *management* product; the gap between the two is the main finding.

Stack as documented: Angular 20 (standalone components, signals), Spring Boot 3.4.5 / Java 21, PostgreSQL via JdbcTemplate (no JPA), Flyway (V1 schema, V2 indexes), Caffeine cache, Cloudflare R2 archive (optional), Render deploy files. About 2,290 lines of Java, 1,440 lines of TypeScript, 17 backend tests, 0 frontend tests.

## 2. Feature inventory (verified)
| Area | Status | Notes |
|---|---|---|
| Owner login (JWT HS256, bcrypt cost 12) | Works | Single owner created from env vars at first start only |
| Overview, Sales, Orders, Payments, Returns, Customers, Performance pages | Read-only, work | Customers: every invoice is walk-in (CustomerId 0), so the page has no real data |
| Products / Variants / Inventory pages | Read-only | "Variants" are not real variants (see 3.2) |
| Drill-down reports (dept > category > product > line) | Works, tested | Subcategory, variant, size, colour not in source data |
| Excel import (6 POS sheets) | Works, tested | One fixed workbook layout; no column mapping or preview step |
| Business assistant | Works, deterministic | Keyword intents only, no LLM (the brief assumes one) |
| POS connector endpoint `/api/connector/batch` | Server side only | `connector/` folder is **empty**: no Windows connector exists. Shared static key, no signature, no per-event idempotency key |
| R2 archive of uploads | Implemented, untested against real R2 | Write-only: nothing reads files back |
| Create/edit products, variants, stock, purchases, suppliers, barcodes, sales, returns, refunds | **Missing** | No write APIs at all |
| Inventory ledger | **Missing** | Only the POS snapshot `product.in_stock_qty` |
| Exports | Partial | Transactions CSV only; no PDF, no other reports |
| Frontend tests, E2E tests, CI | **Missing** | `package.json` has a `test` script but no test framework installed, so `ng test` cannot run |

## 3. Findings

### 3.1 Data reality (affects every plan item)
- 33 products; **all** have cost 0 and price 0.001; size/brand/subcategory = -1 on all; no colour anywhere.
- 28 of 33 products have **negative or zero stock** snapshots (28 negative). The snapshot is unreliable as an opening balance.
- Only 15 of 11,049 sale lines carry a historical cost, so profit and margin cannot be reported honestly (currently shown as 0.08% coverage).
- 270 open (unpaid) invoices and 3 payments whose invoice is not in the data: excluded/unlinked by design.
- Returns exist only as negative invoices (53 invoices); no reasons, no link to the original sale.
- Consequence: purchases, supplier data, true stock history and margins **cannot be backfilled from this workbook**. They must start from go-live.

### 3.2 Architecture and code quality
1. **No write model.** All services are read/aggregate (`Analytics`, `Operations`, `Drill`, `Assistant`) plus one ingest path. Adding inventory, purchases and sales means a new domain layer, not a refactor.
2. **Controllers contain logic.** `DashboardController` and `DrillController` resolve ranges, validate and format; `ConnectorController` and `ImportController` run SQL directly via JdbcTemplate (violates thin controllers / repository separation).
3. **Duplicated SQL.** The department/category/product label joins (`left join department`, `left join ref_entity`, `nullif(title,'UNK')`) appear in `Operations` (6), `Drill` (5), `Analytics` (2). Revenue definitions are repeated in `Analytics` (invoice sub-totals) and `Drill` (line amounts); they differ by 0.38 over all history. One shared "sales line" view or SQL fragment would remove this.
4. **Three overlapping reporting classes** (`Analytics` 213, `Operations` 379, `Drill` 274 lines) with no clear boundary; `Operations` mixes orders, products, inventory, variants, customers.
5. **Monetary math uses `double`** in `Analytics.computeKpis` and `Drill` (SQL is `numeric`, Java converts to double for share/margin/rounding). Cents can drift. Use `BigDecimal` in Java.
6. **Cache invalidation** relies on a `data_version` counter read at most every 1.5 s and a 10-minute Caffeine TTL; fine for one owner, but the frontend polls `/meta` every 10 s, which also **wakes a sleeping free-tier instance** and prevents it from sleeping at all.
7. **Frontend:** page components fetch and format in the same file; money/percent formatting is centralised in `core/fmt.ts` (good), but chart/table/drawer markup is repeated across pages (orders drawer duplicated in drill-down). `drilldown.ts` is 289 lines with 3 views in one component. No shared table or filter component. Unused: `Unavailable` states fine; `login.ts` retained.
8. Unused or removable: `WorkbookReader` is hardwired to six sheet names; `R2Storage` is write-only; `kf-donut` component usage unverified.

### 3.3 Security
| Risk | Severity | Detail |
|---|---|---|
| **Owner password lifecycle** | High | Account created only if `OWNER_PASSWORD` is >= 10 chars at the *first* start; later changes are ignored; there is **no change-password or reset flow**. This already caused a live sign-in failure on Render. |
| Login rate limit in memory | Medium | Per IP+username, 5 failures/15 min, lost on restart/sleep, and shared proxy IPs can lock the owner out (this happened during testing). Needs a DB-backed counter or per-user (not per-IP) policy with a reset path. |
| JWT in `sessionStorage`, 8 h, no refresh/revocation | Medium | Acceptable for single owner, but no logout-everywhere. |
| Connector key = one static shared secret | Medium | No HMAC signature, no replay protection, no key rotation, no per-device identity. |
| CORS set from env; frontend proxies `/api` same-origin | Low | OK. |
| File upload | Low | PK-magic check and 40 MB limit; no zip-bomb / sheet-size ceiling beyond that. |
| Error handling | Low | Generic messages; stack traces off. |
| Secrets | OK | None in repo (verified); Render marks them `sync:false`. **But** a Neon DB password was pasted in chat screenshots and should be rotated. |
| Open API variant | Resolved | `permitAll` was reverted; `/api/**` requires OWNER again. |

### 3.4 Database
- Schema is clean for analytics (PKs, FKs, generated columns, views `v_invoice`/`v_line`, numeric money types). No float columns.
- Gaps for the target product: no tables for variants, SKUs, suppliers, purchase orders, stock ledger, customers (only `customer_id` int on invoice), returns (separate from invoices), payments status, audit log, users beyond one owner.
- Invoice `kind` is derived from the sign of `sub_total`: returns/cancellations are inferred, not modelled. Cancelled orders have no representation.
- Indexes added in V2 cover the drill-down; other reporting queries (`Operations`) were not examined with `EXPLAIN ANALYZE` yet.
- Flyway warns PostgreSQL 18.7 (Neon) is newer than the Flyway version's tested range (17): upgrade Flyway.
- Migrations are additive and safe so far.

### 3.5 Performance
- Current data (8.4k invoices, 11k lines) is tiny; queries return in milliseconds locally. The real bottleneck on the free tier is **JVM startup (75 s) on 0.1 CPU** and 512 MB RAM, not SQL.
- Import is a single transaction with temp tables: safe, but a 100k-row file on the free tier may exceed memory/time. Needs chunking and a progress status (the brief asks for this).
- `/meta` polling every 10 s per open tab.

### 3.6 Deployment
- Render blueprint works (backend live, frontend live) but: free web service sleeps, no backups, Render free filesystem is ephemeral, Neon free has no PITR beyond a short window.
- **Sign-in on production is currently unresolved:** account exists, password unknown. A fix (set a bcrypt hash in Neon) was typed into the Neon editor but never executed.
- The workbook has not been imported into the production database yet.
- No staging environment, no CI, no backup/restore documentation or restore test.

### 3.7 Testing
- 17 backend integration tests (10 import/reconciliation, 7 drill-down); they need `KF_WORKBOOK` and a test database and are **skipped silently** otherwise, so a clean clone shows green without testing. No unit tests; no frontend, E2E or CI.

## 4. Prioritised plan (proposed, nothing started)
**Decision needed first**, because it sets the scope of everything after: the current app is an analytics view over imported POS data. Turning it into a system where the owner records purchases, adjusts stock and creates sales **makes it the source of truth** and means a POS connector and manual entry would both write to the same ledger. I recommend this ordering:

**P0 (days): make production usable and safe**
1. Fix owner password lifecycle: change-password endpoint and a safe reset path; DB-backed, per-user login throttle.
2. Import the workbook into production; rotate the exposed Neon password.
3. `BigDecimal` for money in `Analytics`/`Drill`; unify revenue definition in one SQL view; upgrade Flyway.
4. CI (build + backend tests against a Postgres service) so tests cannot be silently skipped; install a frontend test runner.

**P1: core product (the write model)**: Flyway V3+
5. Products and variants tables (SKU, barcode unique), prices/costs with history, soft delete.
6. Inventory movement ledger (type, qty, before/after, reference, user), opening stock, adjustments, negative-stock policy (recommend: block, with owner override flag). Backfill opening stock from the snapshot only after the owner confirms counts.
7. Suppliers, purchase orders, goods receipt (idempotent) writing ledger rows.
8. Sales/orders create + cancel + return/refund as separate state machines (order, payment, refund status), idempotency keys, historical price snapshots.
9. Customers table with purchase history.
10. Barcode: keyboard-wedge scanner input and barcode lookup endpoint first; label generation later.

**P2: analytics and reports on the new model:** profitability (needs cost history), stock ageing/dead stock, report exports (Excel/PDF) reconciled to the dashboard, comparison with previous period, audit log.

**P3: integration and AI:** real Windows connector (only after the owner names the POS and a sample export/API exists), HMAC-signed events and replay protection; optional LLM layer on top of the deterministic assistant (intent parsing and wording only).

**P4: UX:** shared table/filter/dialog components, responsive pass, forms with validation, import preview/mapping workflow.

## 5. Open questions for the owner
1. Which POS does the shop use, and is there an API or export? (Needed for any honest "automatic sync" claim.)
2. Should the app become the system of record for stock and purchases, or stay a read-only view of the POS? (Drives P1.)
3. Negative stock: block sales or allow with warning?
4. Currency, tax rules (inclusive or exclusive), and payment methods (UPI?) to configure.
5. Is paid hosting acceptable? Recommended minimum for a paying customer: Render Starter (no sleep) + Neon paid (or Render Postgres paid) with daily backups, ~USD 20 to 30 per month.

## 6. What has not been audited yet
Frontend accessibility, bundle size, `EXPLAIN ANALYZE` on every `Operations` query, dependency vulnerability scan (`mvn dependency-check`, `npm audit`), and load behaviour under large imports.

## 7. Progress log
**P0 done (tested locally, 24 backend tests pass: 7 auth lifecycle, 7 drill-down, 10 import/reconciliation):**
- DB-backed login throttle (V3 migration `login_throttle`), per IP+user (5) and per user (20), 15 min, survives restarts.
- Change-password endpoint `POST /api/auth/password` + Account page; tokens issued before a password change are rejected (`password_changed_at`).
- Recovery switch `OWNER_PASSWORD_RESET=true` (one deploy) replaces the owner password and clears locks.
- Money arithmetic in `Analytics`/`Drill`/`Operations` moved from `double` to `BigDecimal` (`Money` helper); drill-down reconciliation tests still pass.
- GitHub Actions CI (backend build + tests against Postgres, frontend production build).
**Not done from P0:** frontend test runner (needs Karma/Chrome or Jest decision), single shared revenue SQL view (Analytics vs Drill still differ by 0.38 over all history), Flyway upgrade (Neon runs PostgreSQL 18; Flyway warns it is untested above 17), production workbook import, Neon password rotation.

**Customers and loyalty tags (added after P0; 32 backend tests pass):**
- V4 migration: `customer` table and `invoice.customer_ref` (separate from the POS `customer_id`, so re-imports never overwrite links).
- `/api/customers` (list, search, tag filter, sort, paging), `/summary`, `/{id}` with purchase history, create/update/delete, `POST /attach` (attach or detach a customer on an invoice).
- Tags are computed from closed sales only: NEW (1 order), REPEAT (`LOYALTY_REPEAT_MIN_ORDERS`, default 2), LOYAL (`LOYALTY_LOYAL_MIN_ORDERS`, default 5, or `LOYALTY_LOYAL_MIN_SPEND` if above 0). Returns and unpaid invoices do not count.
- UI: Customers page (KPIs, tag filter, add/edit/delete, history) and an attach-customer panel in the Orders drawer.
- Tags appear only for sales the owner attaches to a customer, because the POS exports every sale as walk-in.
