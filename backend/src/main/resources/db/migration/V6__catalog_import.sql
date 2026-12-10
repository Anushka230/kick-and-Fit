-- Catalogue import batches (Excel + invoice PDF). Additive only. A committed file pair can be imported once (idempotency).
create table catalog_import_batch (
  id          bigserial primary key,
  file_hash   text not null,
  excel_name  text,
  pdf_name    text,
  username    text,
  products    int not null default 0,
  variants    int not null default 0,
  created_at  timestamptz not null default now()
);
create unique index uq_catalog_import_hash on catalog_import_batch(file_hash);
create index ix_catalog_audit_at on catalog_audit(at desc);
