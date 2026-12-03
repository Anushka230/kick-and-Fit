package com.kicksfits.dashboard.ingest;

import com.kicksfits.dashboard.ingest.Dataset.*;
import java.sql.Timestamp;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Idempotent upsert of a {@link Dataset}. Rows are staged in temp tables, then merged with
 * INSERT .. ON CONFLICT DO UPDATE .. WHERE changed, so re-importing the same data inserts nothing,
 * counts it as "unchanged", and never double-counts sales or payments. Nothing is ever deleted.
 */
@Service
public class IngestService {

    public record Counts(int received, int inserted, int updated, int unchanged) {
        Map<String, Integer> asMap() {
            return Map.of("received", received, "inserted", inserted, "updated", updated, "unchanged", unchanged);
        }
    }

    /** Published inside the ingest transaction; listeners run after it commits. */
    public record DataChanged() {}

    private final JdbcTemplate jdbc;
    private final org.springframework.context.ApplicationEventPublisher events;

    public IngestService(JdbcTemplate jdbc, org.springframework.context.ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.events = events;
    }

    private static Timestamp ts(java.time.LocalDateTime t) { return t == null ? null : Timestamp.valueOf(t); }

    private Counts merge(String sql, int received) {
        Map<String, Object> r = jdbc.queryForMap(sql);
        int ins = ((Number) r.get("ins")).intValue();
        int upd = ((Number) r.get("upd")).intValue();
        return new Counts(received, ins, upd, received - ins - upd);
    }

    @Transactional
    public Map<String, Object> ingest(Dataset d, String source) {
        if (!"excel".equals(source) && !"connector".equals(source)) throw new IllegalArgumentException("unknown source");
        Map<String, Object> out = new LinkedHashMap<>();

        // ---- reference data -------------------------------------------------------------
        jdbc.execute("create temp table stg_entity (like ref_entity) on commit drop");
        jdbc.batchUpdate("insert into stg_entity(gid,item_name,title,description,display_order,item_type,parent_gid) values (?,?,?,?,?,?,?)",
                d.entities, 1000, (ps, e) -> {
                    ps.setLong(1, e.gid()); ps.setString(2, e.itemName()); ps.setString(3, e.title()); ps.setString(4, e.description());
                    ps.setObject(5, e.displayOrder()); ps.setString(6, e.itemType()); ps.setObject(7, e.parentGid());
                });
        out.put("tblEntity", merge("""
            with up as (insert into ref_entity select * from stg_entity
              on conflict (gid) do update set item_name=excluded.item_name, title=excluded.title, description=excluded.description,
                display_order=excluded.display_order, item_type=excluded.item_type, parent_gid=excluded.parent_gid
              where (ref_entity.item_name, ref_entity.title, ref_entity.description, ref_entity.display_order, ref_entity.item_type, ref_entity.parent_gid)
                is distinct from (excluded.item_name, excluded.title, excluded.description, excluded.display_order, excluded.item_type, excluded.parent_gid)
              returning (xmax = 0) as ins)
            select count(*) filter (where ins) ins, count(*) filter (where not ins) upd from up""", d.entities.size()).asMap());

        jdbc.execute("create temp table stg_department (like department) on commit drop");
        jdbc.batchUpdate("insert into stg_department values (?,?,?,?,?)", d.departments, 1000, (ps, x) -> {
            ps.setLong(1, x.departmentId()); ps.setObject(2, x.storeId()); ps.setString(3, x.name()); ps.setString(4, x.description()); ps.setObject(5, x.displayOrder());
        });
        out.put("tblDepartment", merge("""
            with up as (insert into department select * from stg_department
              on conflict (department_id) do update set store_id=excluded.store_id, name=excluded.name, description=excluded.description, display_order=excluded.display_order
              where (department.store_id, department.name, department.description, department.display_order)
                is distinct from (excluded.store_id, excluded.name, excluded.description, excluded.display_order)
              returning (xmax = 0) as ins)
            select count(*) filter (where ins) ins, count(*) filter (where not ins) upd from up""", d.departments.size()).asMap());

        jdbc.execute("create temp table stg_product on commit drop as select item_id,name,cost,price,in_stock_qty,reorder_level,reorder_qty,department_id,category_gid,size_gid,brand_gid,vendor_id,disabled,barcode,last_updated from product with no data");
        jdbc.batchUpdate("insert into stg_product values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", d.products, 500, (ps, p) -> {
            ps.setString(1, p.itemId()); ps.setString(2, p.name()); ps.setBigDecimal(3, p.cost()); ps.setBigDecimal(4, p.price());
            ps.setObject(5, p.inStockQty()); ps.setObject(6, p.reorderLevel()); ps.setObject(7, p.reorderQty());
            ps.setObject(8, p.departmentId()); ps.setObject(9, p.categoryGid()); ps.setObject(10, p.sizeGid()); ps.setObject(11, p.brandGid());
            ps.setObject(12, p.vendorId()); ps.setBoolean(13, p.disabled()); ps.setString(14, p.barcode()); ps.setTimestamp(15, ts(p.lastUpdated()));
        });
        // Department rows referenced by products but missing from the department sheet are not invented; the FK is nulled.
        jdbc.update("update stg_product s set department_id = null where department_id is not null and not exists (select 1 from department x where x.department_id = s.department_id)");
        out.put("tblItemMaster", merge("""
            with up as (insert into product(item_id,name,cost,price,in_stock_qty,reorder_level,reorder_qty,department_id,category_gid,size_gid,brand_gid,vendor_id,disabled,barcode,last_updated)
              select * from stg_product
              on conflict (item_id) do update set name=excluded.name, cost=excluded.cost, price=excluded.price, in_stock_qty=excluded.in_stock_qty,
                reorder_level=excluded.reorder_level, reorder_qty=excluded.reorder_qty, department_id=excluded.department_id, category_gid=excluded.category_gid,
                size_gid=excluded.size_gid, brand_gid=excluded.brand_gid, vendor_id=excluded.vendor_id, disabled=excluded.disabled, barcode=excluded.barcode,
                last_updated=excluded.last_updated, updated_at=now()
              where (product.name, product.cost, product.price, product.in_stock_qty, product.reorder_level, product.reorder_qty, product.department_id, product.category_gid,
                     product.size_gid, product.brand_gid, product.vendor_id, product.disabled, product.barcode, product.last_updated)
                is distinct from (excluded.name, excluded.cost, excluded.price, excluded.in_stock_qty, excluded.reorder_level, excluded.reorder_qty, excluded.department_id,
                     excluded.category_gid, excluded.size_gid, excluded.brand_gid, excluded.vendor_id, excluded.disabled, excluded.barcode, excluded.last_updated)
              returning (xmax = 0) as ins)
            select count(*) filter (where ins) ins, count(*) filter (where not ins) upd from up""", d.products.size()).asMap());

        // ---- invoices -------------------------------------------------------------------
        jdbc.execute("create temp table stg_invoice on commit drop as select invoice_id,store_id,terminal_id,user_id,customer_id,started_at,status,sub_total,tax_reported,grand_total,amt_tendered,amt_change,balance_amount,discount_amount,order_type from invoice with no data");
        jdbc.batchUpdate("insert into stg_invoice values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", d.invoices, 1000, (ps, i) -> {
            ps.setLong(1, i.invoiceId()); ps.setObject(2, i.storeId()); ps.setObject(3, i.terminalId()); ps.setObject(4, i.userId()); ps.setObject(5, i.customerId());
            ps.setTimestamp(6, ts(i.startedAt())); ps.setString(7, i.status()); ps.setBigDecimal(8, i.subTotal()); ps.setBigDecimal(9, i.taxReported());
            ps.setBigDecimal(10, i.grandTotal()); ps.setBigDecimal(11, i.amtTendered()); ps.setBigDecimal(12, i.amtChange()); ps.setBigDecimal(13, i.balanceAmount());
            ps.setBigDecimal(14, i.discountAmount()); ps.setString(15, i.orderType());
        });
        out.put("InvoiceMaster", merge("""
            with up as (insert into invoice(invoice_id,store_id,terminal_id,user_id,customer_id,started_at,status,sub_total,tax_reported,grand_total,amt_tendered,amt_change,balance_amount,discount_amount,order_type,source)
              select s.*, :src from stg_invoice s
              on conflict (invoice_id) do update set store_id=excluded.store_id, terminal_id=excluded.terminal_id, user_id=excluded.user_id, customer_id=excluded.customer_id,
                started_at=excluded.started_at, status=excluded.status, sub_total=excluded.sub_total, tax_reported=excluded.tax_reported, grand_total=excluded.grand_total,
                amt_tendered=excluded.amt_tendered, amt_change=excluded.amt_change, balance_amount=excluded.balance_amount, discount_amount=excluded.discount_amount,
                order_type=excluded.order_type, updated_at=now()
              where (invoice.store_id, invoice.terminal_id, invoice.user_id, invoice.customer_id, invoice.started_at, invoice.status, invoice.sub_total, invoice.tax_reported,
                     invoice.grand_total, invoice.amt_tendered, invoice.amt_change, invoice.balance_amount, invoice.discount_amount, invoice.order_type)
                is distinct from (excluded.store_id, excluded.terminal_id, excluded.user_id, excluded.customer_id, excluded.started_at, excluded.status, excluded.sub_total,
                     excluded.tax_reported, excluded.grand_total, excluded.amt_tendered, excluded.amt_change, excluded.balance_amount, excluded.discount_amount, excluded.order_type)
              returning (xmax = 0) as ins)
            select count(*) filter (where ins) ins, count(*) filter (where not ins) upd from up""".replace(":src", "'" + source + "'"), d.invoices.size()).asMap());

        // ---- lines (need their invoice; lines whose invoice is unknown are rejected, never guessed) -------
        jdbc.execute("create temp table stg_line (invoice_id bigint, line_number int, item_id text, quantity int, cost_per_item numeric, price_per_item numeric, original_price numeric, discount_perc numeric, discount_amt numeric, tax_perc numeric) on commit drop");
        jdbc.batchUpdate("insert into stg_line values (?,?,?,?,?,?,?,?,?,?)", d.lines, 2000, (ps, l) -> {
            ps.setLong(1, l.invoiceId()); ps.setInt(2, l.lineNumber()); ps.setString(3, l.itemId()); ps.setInt(4, l.quantity());
            ps.setBigDecimal(5, l.costPerItem()); ps.setBigDecimal(6, l.pricePerItem()); ps.setBigDecimal(7, l.originalPrice());
            ps.setBigDecimal(8, l.discountPerc()); ps.setBigDecimal(9, l.discountAmt()); ps.setBigDecimal(10, l.taxPerc());
        });
        int orphanLines = jdbc.queryForObject("select count(*) from stg_line s where not exists (select 1 from invoice i where i.invoice_id = s.invoice_id)", Integer.class);
        if (orphanLines > 0) {
            jdbc.query("select invoice_id, line_number from stg_line s where not exists (select 1 from invoice i where i.invoice_id = s.invoice_id)",
                    rs -> { d.rejects.add(new Reject("InvoiceItems", null, "Invoice " + rs.getLong(1) + " (line " + rs.getInt(2) + ") does not exist in InvoiceMaster", null)); });
            jdbc.update("delete from stg_line s where not exists (select 1 from invoice i where i.invoice_id = s.invoice_id)");
        }
        out.put("InvoiceItems", merge("""
            with up as (insert into invoice_line(invoice_id,line_number,item_id,product_id,quantity,cost_per_item,price_per_item,original_price,discount_perc,discount_amt,tax_perc)
              select s.invoice_id, s.line_number, s.item_id, p.item_id, s.quantity, s.cost_per_item, s.price_per_item, s.original_price, s.discount_perc, s.discount_amt, s.tax_perc
              from stg_line s left join product p on p.item_id = s.item_id
              on conflict (invoice_id, line_number) do update set item_id=excluded.item_id, product_id=excluded.product_id, quantity=excluded.quantity,
                cost_per_item=excluded.cost_per_item, price_per_item=excluded.price_per_item, original_price=excluded.original_price,
                discount_perc=excluded.discount_perc, discount_amt=excluded.discount_amt, tax_perc=excluded.tax_perc
              where (invoice_line.item_id, invoice_line.product_id, invoice_line.quantity, invoice_line.cost_per_item, invoice_line.price_per_item, invoice_line.original_price,
                     invoice_line.discount_perc, invoice_line.discount_amt, invoice_line.tax_perc)
                is distinct from (excluded.item_id, excluded.product_id, excluded.quantity, excluded.cost_per_item, excluded.price_per_item, excluded.original_price,
                     excluded.discount_perc, excluded.discount_amt, excluded.tax_perc)
              returning (xmax = 0) as ins)
            select count(*) filter (where ins) ins, count(*) filter (where not ins) upd from up""", d.lines.size() - orphanLines).asMap());
        // a product that arrives after its lines still gets linked
        jdbc.update("update invoice_line l set product_id = l.item_id where l.product_id is null and exists (select 1 from product p where p.item_id = l.item_id)");

        // ---- payments (a payment whose invoice is not in the data is kept, unlinked, and reported) ------
        jdbc.execute("create temp table stg_payment (payment_id bigint, invoice_id_raw bigint, pay_type text, pay_amount numeric, amt_change numeric, created_at timestamp, is_void boolean) on commit drop");
        jdbc.batchUpdate("insert into stg_payment values (?,?,?,?,?,?,?)", d.payments, 2000, (ps, p) -> {
            ps.setLong(1, p.paymentId()); ps.setLong(2, p.invoiceId()); ps.setString(3, p.payType()); ps.setBigDecimal(4, p.payAmount());
            ps.setBigDecimal(5, p.amtChange()); ps.setTimestamp(6, ts(p.createdAt())); ps.setBoolean(7, p.isVoid());
        });
        out.put("InvoicePayment", merge("""
            with up as (insert into payment(payment_id,invoice_id,invoice_id_raw,pay_type,pay_amount,amt_change,created_at,is_void,source)
              select s.payment_id, i.invoice_id, s.invoice_id_raw, s.pay_type, s.pay_amount, s.amt_change, s.created_at, s.is_void, :src
              from stg_payment s left join invoice i on i.invoice_id = s.invoice_id_raw
              on conflict (payment_id) do update set invoice_id=coalesce(excluded.invoice_id, payment.invoice_id), invoice_id_raw=excluded.invoice_id_raw, pay_type=excluded.pay_type,
                pay_amount=excluded.pay_amount, amt_change=excluded.amt_change, created_at=excluded.created_at, is_void=excluded.is_void
              where (payment.invoice_id, payment.invoice_id_raw, payment.pay_type, payment.pay_amount, payment.amt_change, payment.created_at, payment.is_void)
                is distinct from (coalesce(excluded.invoice_id, payment.invoice_id), excluded.invoice_id_raw, excluded.pay_type, excluded.pay_amount, excluded.amt_change, excluded.created_at, excluded.is_void)
              returning (xmax = 0) as ins)
            select count(*) filter (where ins) ins, count(*) filter (where not ins) upd from up""".replace(":src", "'" + source + "'"), d.payments.size()).asMap());
        // late-arriving invoice: link payments that were stored unlinked
        jdbc.update("update payment p set invoice_id = p.invoice_id_raw where p.invoice_id is null and exists (select 1 from invoice i where i.invoice_id = p.invoice_id_raw)");

        jdbc.update("update sync_state set value = (value::bigint + 1)::text, updated_at = now() where key = 'data_version'");
        events.publishEvent(new DataChanged());
        return out;
    }
}
