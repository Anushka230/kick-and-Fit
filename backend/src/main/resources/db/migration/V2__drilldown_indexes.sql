-- Supports the drill-down reports: filtering lines by product within a date range, and payment lookups per invoice.
create index if not exists ix_line_product_invoice on invoice_line(product_id, invoice_id);
create index if not exists ix_line_item_invoice on invoice_line(item_id, invoice_id);
create index if not exists ix_payment_invoice_type on payment(invoice_id, pay_type) where not is_void;
