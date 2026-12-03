-- Customers captured in this application (the POS exports every invoice as walk-in, CustomerId 0).
-- invoice.customer_ref is separate from the POS's own invoice.customer_id, so re-importing the workbook or connector batches never overwrites it.
create table customer (
  id         bigserial primary key,
  name       text not null,
  phone      text not null,                       -- normalised: optional leading +, then digits only
  email      text,
  notes      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_customer_phone unique (phone)
);
alter table invoice add column customer_ref bigint references customer(id) on delete set null;
create index ix_invoice_customer_ref on invoice(customer_ref, status, kind) where customer_ref is not null;
