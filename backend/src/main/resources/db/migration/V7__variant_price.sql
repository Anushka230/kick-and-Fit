-- Optional variant-specific selling price. NULL means "use the product's selling price". Additive.
alter table catalog_variant add column price numeric(14,2) check (price >= 0);
