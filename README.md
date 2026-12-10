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
- Product catalogue: products, size/colour variants, images, status workflow, bulk edit, CSV export, optional AI creation from photos (see [docs/CATALOGUE.md](docs/CATALOGUE.md))

## Local development
Copy `.env.example` to `.env`, fill in the database values, then start the backend and frontend from their folders.
