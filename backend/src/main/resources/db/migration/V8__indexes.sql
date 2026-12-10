-- Indexes for the catalogue list (sort by name / updated) and the import history. Additive only.
create index if not exists ix_catalog_product_updated on catalog_product (updated_at desc, id desc);
create index if not exists ix_catalog_product_name on catalog_product (lower(name), id);
create index if not exists ix_catalog_variant_product on catalog_variant (product_id);
create index if not exists ix_catalog_import_created on catalog_import_batch (created_at desc);
