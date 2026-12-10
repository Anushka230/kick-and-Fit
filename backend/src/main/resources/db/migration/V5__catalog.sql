-- Catalogue (product master). Separate from the POS tables (product, invoice...): creating a product or variant
-- here never creates a sale and never creates stock.

create table catalog_brand (
  id bigserial primary key, name text not null, created_at timestamptz not null default now());
create unique index uq_catalog_brand_name on catalog_brand (lower(name));

create table catalog_category (
  id bigserial primary key, name text not null, parent_id bigint references catalog_category(id) on delete cascade,
  created_at timestamptz not null default now());
create unique index uq_catalog_category_name on catalog_category (coalesce(parent_id, 0), lower(name));

create table catalog_supplier (
  id bigserial primary key, name text not null, contact text, email text, phone text, created_at timestamptz not null default now());
create unique index uq_catalog_supplier_name on catalog_supplier (lower(name));

create table catalog_product (
  id               bigserial primary key,
  name             text not null,
  description      text,
  brand_id         bigint references catalog_brand(id) on delete set null,
  category_id      bigint references catalog_category(id) on delete set null,
  supplier_id      bigint references catalog_supplier(id) on delete set null,
  product_type     text,
  gender           text check (gender in ('men','women','unisex','kids')),
  product_code     text,
  manufacturer     text,
  purchase_price   numeric(14,2) check (purchase_price >= 0),
  selling_price    numeric(14,2) not null check (selling_price >= 0),
  mrp              numeric(14,2) check (mrp >= 0),
  discount_percent numeric(5,2) check (discount_percent between 0 and 100),
  tax_percent      numeric(5,2) check (tax_percent between 0 and 100),
  currency         char(3) not null default 'INR',
  attributes       jsonb not null default '{}',
  status           text not null default 'draft' check (status in ('draft','pending_review','active','archived')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint catalog_price_le_mrp check (mrp is null or selling_price <= mrp)
);
create unique index uq_catalog_product_code on catalog_product (lower(product_code)) where product_code is not null;
create index ix_catalog_product_status on catalog_product(status);
create index ix_catalog_product_brand on catalog_product(brand_id);
create index ix_catalog_product_category on catalog_product(category_id);

create table catalog_variant (
  id          bigserial primary key,
  product_id  bigint not null references catalog_product(id) on delete cascade,
  sku         text not null,
  barcode     text,
  color       text, size text, material text, style text,
  status      text not null default 'active' check (status in ('active','inactive')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index uq_catalog_variant_sku on catalog_variant (lower(sku));
create unique index uq_catalog_variant_barcode on catalog_variant (barcode) where barcode is not null;
create unique index uq_catalog_variant_combo on catalog_variant (product_id, lower(coalesce(color,'')), lower(coalesce(size,'')), lower(coalesce(material,'')), lower(coalesce(style,'')));

-- Images live in the database: the Render free tier has no persistent disk. Served by an unguessable random id.
create table catalog_image (
  id          uuid primary key default gen_random_uuid(),
  product_id  bigint not null references catalog_product(id) on delete cascade,
  mime        text not null,
  data        bytea not null,
  alt         text,
  position    int not null default 0,
  created_at  timestamptz not null default now()
);
create index ix_catalog_image_product on catalog_image(product_id, position);

create table catalog_audit (
  id bigserial primary key, at timestamptz not null default now(), username text,
  entity text not null, entity_id bigint, action text not null, changes jsonb not null default '{}');
create index ix_catalog_audit_entity on catalog_audit(entity, entity_id, at desc);
