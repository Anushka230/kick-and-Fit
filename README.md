# Kicks & Fits Merchant Dashboard

Merchant dashboard with drill-down sales reports, customer loyalty tags and workbook imports.

- `backend/` – SQL-based API (Flyway migrations, PostgreSQL)
- `frontend/` – web dashboard
- `docs/` – API and audit notes
- `render.yaml` – free-tier Render blueprint

See [DEPLOY.md](DEPLOY.md) for deployment and [docs/](docs/) for API details.

## Features
- Drill-down sales reports by product, category and period
- Customer loyalty tags: NEW, REPEAT, LOYAL
- Excel workbook import with duplicate detection
- Merchant dashboard: six KPIs with previous-period comparison, revenue trend (day/week/month), sales vs returns, categories, top products, payment mix
- Shared data table (search, sort, paging, page size, selection, bulk actions, column visibility, CSV export) and drawers on every list page
- Catalog Mode: photos, optional AI suggestions, size x colour matrix, preview, save as Draft / Pending review
- Catalogue import from Excel + invoice PDF with preview, corrections, confirmation and error report
- Audit log of catalogue changes and imports
- Product catalogue: products, size/colour variants, images, status workflow, bulk edit, CSV export, optional AI creation from photos (see [docs/CATALOGUE.md](docs/CATALOGUE.md))

## Local development
Copy `.env.example` to `.env`, fill in the database values, then start the backend and frontend from their folders.

## Tests
- Backend: `cd backend && mvn verify` (needs a PostgreSQL database whose name contains "test", see CI for variables).
- Frontend: `cd frontend && npm test` (Karma + headless Chrome).
- Architecture, business definitions and limits: [docs/PLATFORM.md](docs/PLATFORM.md).
