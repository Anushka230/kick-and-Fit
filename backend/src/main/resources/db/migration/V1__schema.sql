-- Kicks and Fits merchant dashboard: schema. Source identifiers are preserved as-is.

create table import_run (
  id            bigserial primary key,
  source        text        not null,            -- 'excel' | 'connector'
  file_name     text,
  file_sha256   text,
  status        text        not null,            -- RUNNING | SUCCEEDED | FAILED
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  summary       jsonb,
  error         text
);
create index ix_import_run_file on import_run(file_sha256) where status = 'SUCCEEDED';

create table import_reject (
  id      bigserial primary key,
  run_id  bigint not null references import_run(id) on delete cascade,
  sheet   text   not null,
  row_num int,
  reason  text   not null,
  raw     jsonb
);
create index ix_import_reject_run on import_reject(run_id);

create table ref_entity (            -- tblEntity: POS lookup values (categories, brands, sizes ...)
  gid           bigint primary key,
  item_name     text,
  title         text,
  description   text,
  display_order int,
  item_type     text not null,
  parent_gid    bigint
);
create index ix_ref_entity_type on ref_entity(item_type);

create table department (            -- tblDepartment
  department_id bigint primary key,
  store_id      int,
  name          text not null,
  description   text,
  display_order int
);

create table product (               -- tblItemMaster
  item_id        text primary key,
  name           text not null,
  cost           numeric(14,4),
  price          numeric(14,4),
  in_stock_qty   int,
  reorder_level  int,
  reorder_qty    int,
  department_id  bigint references department(department_id),
  category_gid   bigint,             -- TypeGID, null when the POS holds -1 (unclassified)
  size_gid       bigint,             -- SizeGID, null when -1
  brand_gid      bigint,             -- BrandGID, null when -1
  vendor_id      bigint,
  disabled       boolean not null default false,
  barcode        text,
  last_updated   timestamp,
  updated_at     timestamptz not null default now()
);
create index ix_product_department on product(department_id);
create index ix_product_category on product(category_gid);

create table invoice (               -- InvoiceMaster
  invoice_id      bigint primary key,
  store_id        int,
  terminal_id     int,
  user_id         int,
  customer_id     bigint,
  started_at      timestamp not null,            -- store local time, as exported by the POS
  status          char(1)   not null,            -- C = closed, O = open (unpaid)
  sub_total       numeric(14,2) not null,
  tax_reported    numeric(14,2) not null default 0,
  grand_total     numeric(14,2) not null,
  amt_tendered    numeric(14,2),
  amt_change      numeric(14,2),
  balance_amount  numeric(14,2),
  discount_amount numeric(14,2),
  order_type      text,
  source          text not null default 'excel',
  updated_at      timestamptz not null default now(),
  sale_date       date generated always as (started_at::date) stored,
  tax_amount      numeric(14,2) generated always as (grand_total - sub_total) stored,
  kind            text generated always as (case when sub_total > 0 then 'SALE' when sub_total < 0 then 'RETURN' else 'ZERO' end) stored
);
create index ix_invoice_started on invoice(started_at);
create index ix_invoice_status_date on invoice(status, sale_date);
create index ix_invoice_kind_date on invoice(kind, sale_date);

create table invoice_line (          -- InvoiceItems
  invoice_id     bigint not null references invoice(invoice_id) on delete cascade,
  line_number    int    not null,
  item_id        text   not null,                       -- original POS identifier
  product_id     text references product(item_id),      -- null when the POS item is not in the item master
  quantity       int    not null,
  cost_per_item  numeric(14,4),
  price_per_item numeric(14,4),
  original_price numeric(14,4) not null,
  discount_perc  numeric(8,2),
  discount_amt   numeric(14,4) not null default 0,
  tax_perc       numeric(8,2),
  line_amount    numeric(16,4) generated always as (quantity * original_price - discount_amt) stored,
  primary key (invoice_id, line_number)
);
create index ix_line_product on invoice_line(product_id);
create index ix_line_item on invoice_line(item_id);

create table payment (               -- InvoicePayment
  payment_id     bigint primary key,
  invoice_id     bigint references invoice(invoice_id), -- null = payment whose invoice is not in the data
  invoice_id_raw bigint not null,
  pay_type       text   not null,
  pay_amount     numeric(14,2) not null,
  amt_change     numeric(14,2) not null default 0,
  created_at     timestamp not null,
  is_void        boolean not null default false,
  source         text not null default 'excel',
  net_amount     numeric(14,2) generated always as (pay_amount - amt_change) stored,
  pay_date       date generated always as (created_at::date) stored
);
create index ix_payment_invoice on payment(invoice_id);
create index ix_payment_date on payment(pay_date, pay_type);

-- Closed invoices only; every sales metric is built from these two views so definitions cannot drift.
create view v_invoice as
  select * from invoice where status = 'C';

create view v_line as
  select l.*, i.started_at, i.sale_date, i.kind, i.terminal_id, i.user_id
  from invoice_line l join invoice i using (invoice_id)
  where i.status = 'C';

create table sync_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  source      text not null,
  ok          boolean not null,
  invoices    int not null default 0,
  lines       int not null default 0,
  payments    int not null default 0,
  products    int not null default 0,
  message     text
);

create table sync_state (key text primary key, value text not null, updated_at timestamptz not null default now());
insert into sync_state(key, value) values ('data_version', '0');

create table app_user (
  id            bigserial primary key,
  username      text not null unique,
  password_hash text not null,
  role          text not null default 'OWNER',
  created_at    timestamptz not null default now()
);
