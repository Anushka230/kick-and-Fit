package com.kicksfits.dashboard.api;

import java.math.BigDecimal;
import java.util.*;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.stereotype.Service;

/** Orders, catalogue, inventory, payments, returns, customers, capability and integrity queries. */
@Service
public class Operations {

    private final Analytics a;

    public Operations(Analytics a) {
        this.a = a;
    }

    public record Page(List<Map<String, Object>> rows, long total, int page, int size) {}

    private static int clampSize(int s) { return Math.max(1, Math.min(s, 200)); }

    // ------------------------------------------------------------------ Orders
    public record OrderFilter(String q, String status, String kind, String payType, Long customer, BigDecimal min, BigDecimal max,
                              String sort, String dir, int page, int size) {}

    private static final Map<String, String> ORDER_SORT = Map.of("date", "i.started_at", "total", "i.grand_total", "id", "i.invoice_id", "subtotal", "i.sub_total");

    public Page orders(Range r, OrderFilter f) {
        var ps = Analytics.p(r);
        var w = new StringBuilder(" where " + Analytics.INV_RANGE);
        if (f.q() != null && !f.q().isBlank()) {
            String q = f.q().trim().replaceAll("[^0-9]", "");
            if (q.isEmpty()) w.append(" and false ");
            else { w.append(" and i.invoice_id::text like :q "); ps.addValue("q", q + "%"); }
        }
        if ("closed".equals(f.status())) w.append(" and i.status = 'C' ");
        else if ("open".equals(f.status())) w.append(" and i.status = 'O' ");
        if (f.kind() != null && Set.of("SALE", "RETURN", "ZERO").contains(f.kind().toUpperCase())) { w.append(" and i.kind = :kind "); ps.addValue("kind", f.kind().toUpperCase()); }
        if (f.payType() != null && !f.payType().isBlank()) {
            w.append(" and exists (select 1 from payment pp where pp.invoice_id = i.invoice_id and pp.pay_type = :pt) ");
            ps.addValue("pt", f.payType().toUpperCase());
        }
        if (f.customer() != null) { w.append(" and i.customer_id = :cust "); ps.addValue("cust", f.customer()); }
        if (f.min() != null) { w.append(" and i.grand_total >= :min "); ps.addValue("min", f.min()); }
        if (f.max() != null) { w.append(" and i.grand_total <= :max "); ps.addValue("max", f.max()); }
        String sort = ORDER_SORT.getOrDefault(f.sort(), "i.started_at");
        String dir = "asc".equalsIgnoreCase(f.dir()) ? "asc" : "desc";
        int size = clampSize(f.size()), page = Math.max(0, f.page());
        long total = a.db.queryForObject("select count(*) from invoice i" + w, ps, Long.class);
        ps.addValue("lim", size).addValue("off", (long) page * size);
        var rows = a.rows("""
            with pg as (select i.* from invoice i %s order by %s %s, i.invoice_id desc limit :lim offset :off)
            select pg.invoice_id, pg.started_at, pg.status, pg.kind, pg.terminal_id, pg.user_id, pg.customer_id,
                   pg.sub_total, pg.tax_amount, pg.grand_total,
                   (select coalesce(sum(quantity),0) from invoice_line l where l.invoice_id = pg.invoice_id) units,
                   (select coalesce(sum(discount_amt),0) from invoice_line l where l.invoice_id = pg.invoice_id) discount,
                   (select string_agg(distinct pay_type, ' + ' order by pay_type) from payment x where x.invoice_id = pg.invoice_id) pay_methods,
                   (select coalesce(sum(net_amount),0) from payment x where x.invoice_id = pg.invoice_id) paid
            from pg order by %s %s, pg.invoice_id desc""".formatted(w, sort, dir, sort.replace("i.", "pg."), dir), ps);
        return new Page(rows, total, page, size);
    }

    public Map<String, Object> order(long id) {
        var ps = new MapSqlParameterSource("id", id);
        var head = a.rows("select i.*, (select coalesce(sum(quantity),0) from invoice_line l where l.invoice_id = i.invoice_id) units from invoice i where invoice_id = :id", ps);
        if (head.isEmpty()) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND, "Invoice not found.");
        var lines = a.rows("""
            select l.line_number, l.item_id, coalesce(p.name, 'Unmapped item ' || l.item_id) product_name, p.barcode, d.name department,
                   l.quantity, l.original_price unit_price, l.discount_perc, l.discount_amt discount, l.tax_perc, l.line_amount
            from invoice_line l left join product p on p.item_id = l.product_id left join department d on d.department_id = p.department_id
            where l.invoice_id = :id order by l.line_number""", ps);
        var pays = a.rows("select payment_id, pay_type, pay_amount, amt_change, net_amount, created_at, is_void from payment where invoice_id = :id order by created_at, payment_id", ps);
        var out = new LinkedHashMap<String, Object>();
        out.put("invoice", head.get(0));
        out.put("lines", lines);
        out.put("payments", pays);
        out.put("sizeColourNote", "Size and colour are not recorded on POS invoice lines.");
        return out;
    }

    // ------------------------------------------------------------------ Products
    private static final Map<String, String> PROD_SORT = Map.of("name", "p.name", "price", "p.price", "stock", "p.in_stock_qty", "units", "s.units_sold",
            "revenue", "s.revenue", "lastSold", "s.last_sold", "id", "p.item_id");

    public Page products(String q, Long department, Long category, String status, String stock, String sort, String dir, int page, int size) {
        var ps = new MapSqlParameterSource();
        var w = new StringBuilder(" where true ");
        if (q != null && !q.isBlank()) { w.append(" and (p.name ilike :q or p.item_id ilike :q or p.barcode ilike :q) "); ps.addValue("q", "%" + q.trim().replace("%", "") + "%"); }
        if (department != null) { w.append(" and p.department_id = :dep "); ps.addValue("dep", department); }
        if (category != null) { w.append(" and p.category_gid = :cat "); ps.addValue("cat", category); }
        if ("active".equals(status)) w.append(" and not p.disabled "); else if ("disabled".equals(status)) w.append(" and p.disabled ");
        if (stock != null) switch (stock) {
            case "negative" -> w.append(" and p.in_stock_qty < 0 ");
            case "zero" -> w.append(" and p.in_stock_qty = 0 ");
            case "positive" -> w.append(" and p.in_stock_qty > 0 ");
            case "low" -> w.append(" and p.reorder_level > 0 and p.in_stock_qty <= p.reorder_level ");
            default -> { }
        }
        String base = """
            from product p left join department d on d.department_id = p.department_id left join ref_entity e on e.gid = p.category_gid
            left join (select product_id, sum(quantity) filter (where kind='SALE') units_sold, sum(line_amount) filter (where kind='SALE') revenue,
                              sum(quantity) filter (where kind='RETURN') units_returned, max(started_at) last_sold
                       from v_line group by product_id) s on s.product_id = p.item_id""" + w;
        long total = a.db.queryForObject("select count(*) " + base, ps, Long.class);
        int sz = clampSize(size), pg = Math.max(0, page);
        ps.addValue("lim", sz).addValue("off", (long) pg * sz);
        String order = PROD_SORT.getOrDefault(sort, "p.name") + ("asc".equalsIgnoreCase(dir) ? " asc" : " desc") + " nulls last, p.item_id";
        var rows = a.rows("""
            select p.item_id, p.name, p.barcode, p.price, p.cost, p.in_stock_qty, p.reorder_level, p.reorder_qty, p.vendor_id,
                   p.department_id, d.name department, p.category_gid, e.item_name category, p.size_gid, p.brand_gid,
                   case when p.disabled then 'Disabled' else 'Active' end status,
                   case when p.in_stock_qty < 0 then 'negative' when p.in_stock_qty = 0 then 'out'
                        when p.reorder_level > 0 and p.in_stock_qty <= p.reorder_level then 'low' else 'ok' end stock_status,
                   coalesce(s.units_sold,0) units_sold, coalesce(s.revenue,0) revenue, coalesce(s.units_returned,0) units_returned, s.last_sold
            """ + base + " order by " + order + " limit :lim offset :off", ps);
        return new Page(rows, total, pg, sz);
    }

    public Map<String, Object> productFilters() {
        return a.cached("pfilters", () -> {
            var m = new LinkedHashMap<String, Object>();
            m.put("departments", a.rows("select department_id id, name from department where department_id in (select department_id from product) order by name", new MapSqlParameterSource()));
            m.put("categories", a.rows("""
                select e.gid id, e.item_name || coalesce(' (' || d.name || ')', '') name from ref_entity e left join department d on d.department_id = e.parent_gid
                where e.gid in (select category_gid from product) order by 2""", new MapSqlParameterSource()));
            return m;
        });
    }

    // ------------------------------------------------------------------ Inventory
    public Map<String, Object> inventory() {
        return a.cached("inventory", () -> {
            var ps = new MapSqlParameterSource();
            var s = a.db.queryForMap("""
                select count(*) total_products, count(*) filter (where not disabled) active_products, count(*) filter (where disabled) disabled_products,
                       coalesce(sum(in_stock_qty) filter (where in_stock_qty > 0),0) stock_units_positive,
                       coalesce(sum(in_stock_qty),0) stock_units_net,
                       count(*) filter (where in_stock_qty < 0) negative_stock_products,
                       count(*) filter (where in_stock_qty = 0) zero_stock_products,
                       count(*) filter (where in_stock_qty > 0) positive_stock_products,
                       count(*) filter (where reorder_level > 0) with_reorder_level,
                       count(*) filter (where reorder_level > 0 and in_stock_qty <= reorder_level) low_stock_products,
                       count(*) filter (where cost > 0) with_cost
                from product""", ps);
            var out = new LinkedHashMap<String, Object>(s);
            long total = ((Number) s.get("total_products")).longValue();
            long neg = ((Number) s.get("negative_stock_products")).longValue();
            out.put("stock_reliable", total > 0 && neg * 100 / total < 10);
            out.put("stock_note", neg > 0 ? neg + " of " + total + " products show NEGATIVE stock: the POS sells items without receiving stock in, so quantities are not a trustworthy count of what is on the shelf." : null);
            out.put("reorder_note", ((Number) s.get("with_reorder_level")).longValue() == 0 ? "No product has a reorder level set in the POS, so reorder alerts cannot be produced. Set reorder levels in the POS item master." : null);
            out.put("inventory_value", null);
            out.put("inventory_value_note", "Not calculated: cost is 0 for " + (total - ((Number) s.get("with_cost")).longValue()) + " of " + total + " products and stock is not reliable.");
            out.put("by_department", a.rows("""
                select coalesce(d.name, 'No department') name, count(*) products, coalesce(sum(p.in_stock_qty) filter (where p.in_stock_qty > 0),0) stock_units,
                       count(*) filter (where p.in_stock_qty < 0) negative
                from product p left join department d on d.department_id = p.department_id group by 1 order by 1""", ps));
            out.put("by_category", a.rows("""
                select coalesce(e.item_name, 'Unclassified') name, count(*) products, coalesce(sum(p.in_stock_qty) filter (where p.in_stock_qty > 0),0) stock_units,
                       count(*) filter (where p.in_stock_qty < 0) negative
                from product p left join ref_entity e on e.gid = p.category_gid group by 1 order by 1""", ps));
            out.put("by_size", List.of());
            out.put("by_colour", List.of());
            out.put("size_colour_note", "Stock by size or colour needs size and colour recorded per product variant in the POS; the item master has neither.");
            out.put("reorder", a.rows("""
                select item_id, name, in_stock_qty, reorder_level, reorder_qty from product
                where reorder_level > 0 and in_stock_qty <= reorder_level and not disabled order by in_stock_qty - reorder_level limit 200""", ps));
            return out;
        });
    }

    // ------------------------------------------------------------------ Payments
    public Map<String, Object> paymentSummary(Range r) {
        return a.cached("pay|" + r.key(), () -> {
            var ps = Analytics.p(r);
            var m = new LinkedHashMap<String, Object>();
            String from = " from payment p join invoice i on i.invoice_id = p.invoice_id where i.status = 'C' and not p.is_void and " + Analytics.PAY_RANGE;
            m.put("by_type", a.rows("""
                select p.pay_type, count(*) payments,
                       coalesce(sum(p.net_amount) filter (where p.net_amount > 0),0) received,
                       coalesce(-sum(p.net_amount) filter (where p.net_amount < 0),0) refunded,
                       coalesce(sum(p.net_amount),0) net,
                       coalesce(sum(p.amt_change),0) change_given""" + from + " group by 1 order by net desc", ps));
            m.put("trend", a.rows("select p.pay_date date, p.pay_type, coalesce(sum(p.net_amount),0) net" + from + " group by 1,2 order by 1,2", ps));
            m.put("split_invoices", a.db.queryForObject("""
                select count(*) from (select p.invoice_id""" + from + " group by 1 having count(*) > 1) s", ps, Long.class));
            m.put("voided_payments", a.db.queryForObject("select count(*) from payment p where p.is_void and " + Analytics.PAY_RANGE, ps, Long.class));
            m.put("unlinked_payments", a.rows("select count(*) n, coalesce(sum(net_amount),0) amount from payment p where p.invoice_id is null and " + Analytics.PAY_RANGE, ps).get(0));
            m.put("void_note", "The POS exports no void flag on invoices (all IsVoid values are empty) and no void status, so voided transactions cannot be identified. Zero-value and negative invoices are shown under Returns.");
            m.put("online_note", "Only CASH and CARD payment types exist in the data; there are no online or other payment methods to report.");
            return m;
        });
    }

    public Page payments(Range r, String type, String sort, String dir, int page, int size) {
        var ps = Analytics.p(r);
        var w = new StringBuilder(" where " + Analytics.PAY_RANGE);
        if (type != null && !type.isBlank()) { w.append(" and p.pay_type = :t "); ps.addValue("t", type.toUpperCase()); }
        long total = a.db.queryForObject("select count(*) from payment p" + w, ps, Long.class);
        int sz = clampSize(size), pg = Math.max(0, page);
        ps.addValue("lim", sz).addValue("off", (long) pg * sz);
        String col = Map.of("date", "p.created_at", "amount", "p.net_amount", "id", "p.payment_id").getOrDefault(sort, "p.created_at");
        var rows = a.rows("""
            select p.payment_id, p.invoice_id_raw invoice_id, (p.invoice_id is not null) linked, i.status invoice_status, p.pay_type, p.pay_amount, p.amt_change, p.net_amount, p.created_at, p.is_void
            from payment p left join invoice i on i.invoice_id = p.invoice_id""" + w + " order by " + col + ("asc".equalsIgnoreCase(dir) ? " asc" : " desc") + ", p.payment_id limit :lim offset :off", ps);
        return new Page(rows, total, pg, sz);
    }

    // ------------------------------------------------------------------ Returns
    public Map<String, Object> returns(Range r) {
        return a.cached("ret|" + r.key(), () -> {
            var ps = Analytics.p(r);
            var m = new LinkedHashMap<String, Object>();
            var k = a.kpis(r);
            m.put("return_invoices", k.get("return_invoices"));
            m.put("units_returned", k.get("units_returned"));
            m.put("returned_amount", k.get("returns_pretax"));
            m.put("returned_amount_with_tax", k.get("returns_with_tax"));
            m.put("refunds_paid", k.get("payments_refunded"));
            double sales = ((Number) k.get("sales_pretax")).doubleValue();
            m.put("return_rate_pct", sales == 0 ? null : Analytics.round(100 * ((Number) k.get("returns_pretax")).doubleValue() / sales));
            m.put("trend", a.rows("""
                select date_trunc('month', i.sale_date)::date period, count(*) returns, coalesce(-sum(sub_total),0) amount
                from invoice i where i.status='C' and i.kind='RETURN' and""" + Analytics.INV_RANGE + " group by 1 order by 1", ps));
            m.put("by_product", a.performance(r, "product", "returns", "desc", 15).stream().filter(x -> ((Number) x.get("units_returned")).longValue() > 0).toList());
            m.put("by_department", a.performance(r, "department", "returns", "desc", 15).stream().filter(x -> ((Number) x.get("units_returned")).longValue() > 0).toList());
            m.put("limitations", List.of(
                    "Returns are identified as closed invoices with a negative total: the POS has no return flag or return-reason field.",
                    "Return reasons are not recorded, so reason analysis is unavailable.",
                    "A return is not linked to the original sale, so exchanges cannot be tracked and per-product return rates compare returned and sold units in the same period.",
                    "Returns are never counted as sales; they are subtracted to give net sales."));
            return m;
        });
    }

    // ------------------------------------------------------------------ Customers
    public Map<String, Object> customers(Range r) {
        var ps = Analytics.p(r);
        Long known = a.db.queryForObject("select count(distinct customer_id) from invoice where customer_id > 0", new MapSqlParameterSource(), Long.class);
        Long totalInv = a.db.queryForObject("select count(*) from invoice", new MapSqlParameterSource(), Long.class);
        var m = new LinkedHashMap<String, Object>();
        if (known == null || known == 0) {
            m.put("available", false);
            m.put("reason", "Every one of the " + totalInv + " invoices has CustomerId 0 (walk-in). The workbook contains no customer names, phone numbers, emails or loyalty IDs.");
            m.put("required", List.of("A customer or loyalty ID captured on each invoice at the till", "A customer master export (name, contact) if names are to be shown"));
            return m;
        }
        m.put("available", true);
        m.put("unique_customers", known);
        m.put("top", a.rows("""
            select customer_id, count(*) orders, sum(sub_total) spend, max(started_at) last_order from invoice i
            where i.status='C' and i.kind='SALE' and customer_id > 0 and""" + Analytics.INV_RANGE + " group by 1 order by spend desc limit 20", ps));
        m.put("repeat_customers", a.db.queryForObject("""
            select count(*) from (select customer_id from invoice i where i.status='C' and i.kind='SALE' and customer_id > 0 and""" + Analytics.INV_RANGE + " group by 1 having count(*) > 1) s", ps, Long.class));
        return m;
    }

    // ------------------------------------------------------------------ Variants (size & colour)
    @SuppressWarnings("unchecked")
    public Map<String, Object> variants(Range r) {
        var ps = Analytics.p(r);
        Long sized = a.db.queryForObject("select count(*) from product where size_gid is not null", new MapSqlParameterSource(), Long.class);
        var m = new LinkedHashMap<String, Object>();
        var caps = capabilities();
        m.put("colour", caps.get("colour"));
        m.put("size", caps.get("size"));
        if (sized != null && sized > 0) {
            m.put("by_size", a.rows("""
                select coalesce(e.item_name, 'Size ' || p.size_gid) size, sum(l.quantity) filter (where l.kind='SALE') units, sum(l.line_amount) filter (where l.kind='SALE') revenue
                from v_line l join product p on p.item_id = l.product_id left join ref_entity e on e.gid = p.size_gid
                where p.size_gid is not null and""" + Analytics.LINE_RANGE + " group by 1 order by units desc nulls last", ps));
        } else {
            m.put("by_size", List.of());
        }
        return m;
    }

    // ------------------------------------------------------------------ Capability report
    public Map<String, Object> capabilities() {
        return a.cached("caps", () -> {
            var ps = new MapSqlParameterSource();
            var c = a.db.queryForMap("""
                select (select count(*) from product) products,
                       (select count(*) from product where size_gid is not null) sized_products,
                       (select count(*) from product where brand_gid is not null) branded_products,
                       (select count(*) from product where category_gid is not null) categorised_products,
                       (select count(*) from product where cost > 0) costed_products,
                       (select count(*) from invoice_line) lines,
                       (select count(*) from invoice_line where cost_per_item > 0) costed_lines,
                       (select count(*) from invoice where customer_id > 0) identified_invoices,
                       (select count(*) from product where reorder_level > 0) reorder_levels,
                       (select count(*) from product where in_stock_qty < 0) negative_stock""", ps);
            long lines = ((Number) c.get("lines")).longValue();
            long costedLines = ((Number) c.get("costed_lines")).longValue();
            long sized = ((Number) c.get("sized_products")).longValue();
            var m = new LinkedHashMap<String, Object>();
            m.put("coverage", c);
            m.put("size", cap(sized > 0, sized > 0 ? "Size recorded on " + sized + " products." :
                    "SizeGID is -1 (unset) on every product, and invoice lines carry no size.", List.of("A size (and ideally a variant/SKU per size) on each item sold, e.g. one POS item per product-size")));
            m.put("colour", cap(false, "The workbook has no colour field on products or invoice lines (the PrimaryColor lookup holds a single placeholder).", List.of("A colour attribute per product variant in the POS item master and on invoice lines")));
            m.put("margin", cap(lines > 0 && costedLines * 100 / lines >= 95, "Cost is 0 on " + (lines - costedLines) + " of " + lines + " sale lines and on nearly all products.",
                    List.of("Historical unit cost on each invoice line (CostPerItem) or a cost price history per product")));
            m.put("inventoryValue", cap(false, "Needs reliable cost and stock: cost is missing and stock is negative for " + c.get("negative_stock") + " products.", List.of("Cost price per product", "Stock quantities maintained by purchase receiving")));
            m.put("customers", cap(((Number) c.get("identified_invoices")).longValue() > 0, "Every invoice has CustomerId 0 (walk-in).", List.of("Customer/loyalty ID captured on invoices", "Customer master export")));
            m.put("returnReasons", cap(false, "No return-reason field exists in the workbook.", List.of("A return reason code per returned line")));
            m.put("reorderAlerts", cap(((Number) c.get("reorder_levels")).longValue() > 0, "ReorderLevel is 0 on every product.", List.of("Reorder levels per product in the POS")));
            return m;
        });
    }

    private static Map<String, Object> cap(boolean available, String reason, List<String> required) {
        var m = new LinkedHashMap<String, Object>();
        m.put("available", available);
        m.put("reason", reason);
        m.put("required", available ? List.of() : required);
        return m;
    }

    // ------------------------------------------------------------------ Integrity checks (live)
    private record Check(String id, String title, String severity, String countSql, String sampleSql, String meaning) {}

    public List<Map<String, Object>> integrity() {
        var ps = new MapSqlParameterSource();
        List<Check> checks = List.of(
            new Check("sub_vs_lines", "Invoice sub-total differs from the sum of its lines", "warn",
                "select count(*) from (select i.invoice_id from invoice i join invoice_line l using (invoice_id) group by i.invoice_id, i.sub_total having abs(i.sub_total - sum(l.line_amount)) > 0.011) x",
                "select i.invoice_id, i.sub_total, sum(l.line_amount) lines from invoice i join invoice_line l using (invoice_id) group by i.invoice_id, i.sub_total having abs(i.sub_total - sum(l.line_amount)) > 0.011 limit 20",
                "Invoice header and lines disagree. Reported, not corrected."),
            new Check("grand_vs_sub_tax", "Return invoices whose tax sign is inverted in the POS (grand total != sub-total + tax)", "info",
                "select count(*) from invoice where abs(sub_total + tax_reported - grand_total) > 0.011",
                "select invoice_id, sub_total, tax_reported, grand_total from invoice where abs(sub_total + tax_reported - grand_total) > 0.011 limit 20",
                "The dashboard uses grand_total - sub_total as the tax amount, which is what the customer was actually charged or refunded."),
            new Check("pay_vs_grand", "Closed invoices whose net payments (paid minus change) differ from the grand total", "warn",
                "select count(*) from (select i.invoice_id from invoice i left join payment p on p.invoice_id = i.invoice_id where i.status='C' group by i.invoice_id, i.grand_total having abs(coalesce(sum(p.net_amount),0) - i.grand_total) > 0.011) x",
                "select i.invoice_id, i.started_at, i.grand_total, coalesce(sum(p.net_amount),0) paid from invoice i left join payment p on p.invoice_id = i.invoice_id where i.status='C' group by i.invoice_id, i.started_at, i.grand_total having abs(coalesce(sum(p.net_amount),0) - i.grand_total) > 0.011 order by i.started_at limit 30",
                "Mostly 2018 test sales and small rounding. Payments are shown as recorded and never adjusted."),
            new Check("orphan_payments", "Payments whose invoice is not in the workbook", "warn",
                "select count(*) from payment where invoice_id is null",
                "select payment_id, invoice_id_raw, pay_type, pay_amount, created_at from payment where invoice_id is null limit 20",
                "Kept in the database but excluded from sales and payment KPIs until the invoice arrives."),
            new Check("unmapped_items", "Invoice lines whose item is not in the item master", "warn",
                "select count(*) from invoice_line where product_id is null",
                "select item_id, count(*) lines, sum(line_amount) amount from invoice_line where product_id is null group by 1 order by 2 desc limit 20",
                "Shown as 'Unmapped item <id>'. They are included in sales totals but cannot be assigned to a department or category."),
            new Check("open_invoices", "Open (unpaid) invoices", "info", "select count(*) from invoice where status='O'",
                "select invoice_id, started_at, grand_total from invoice where status='O' order by started_at desc limit 20",
                "Never counted as sales. They have no payments."),
            new Check("zero_invoices", "Closed invoices with a zero sub-total", "info", "select count(*) from invoice where status='C' and kind='ZERO'",
                "select invoice_id, started_at, grand_total from invoice where status='C' and kind='ZERO' order by started_at desc limit 20",
                "Excluded from order counts and average order value."),
            new Check("negative_stock", "Products with negative stock", "warn", "select count(*) from product where in_stock_qty < 0",
                "select item_id, name, in_stock_qty from product where in_stock_qty < 0 order by in_stock_qty limit 20",
                "The POS does not receive stock, so quantities are not reliable."),
            new Check("same_ts_payments", "Payments identical to another on the same invoice and timestamp", "info",
                "select count(*) from (select 1 from payment group by invoice_id_raw, pay_type, pay_amount, created_at having count(*) > 1) x",
                "select invoice_id_raw, pay_type, pay_amount, created_at, count(*) n from payment group by invoice_id_raw, pay_type, pay_amount, created_at having count(*) > 1 limit 20",
                "Distinct PaymentIds, so kept as recorded (they look like equal split payments). Worth a manual look."));
        var out = new ArrayList<Map<String, Object>>();
        for (Check c : checks) {
            var m = new LinkedHashMap<String, Object>();
            m.put("id", c.id()); m.put("title", c.title()); m.put("severity", c.severity()); m.put("meaning", c.meaning());
            m.put("count", a.db.queryForObject(c.countSql(), ps, Long.class));
            m.put("sample", a.rows(c.sampleSql(), ps));
            out.add(m);
        }
        return out;
    }

    public Map<String, Object> dataInfo() {
        var ps = new MapSqlParameterSource();
        var m = new LinkedHashMap<String, Object>(a.db.queryForMap("""
            select (select min(sale_date) from invoice) first_date, (select max(sale_date) from invoice) last_date,
                   (select count(*) from invoice) invoices, (select count(*) from invoice_line) lines, (select count(*) from payment) payments,
                   (select count(*) from product) products""", ps));
        m.put("data_version", a.dataVersion());
        m.put("last_import", a.rows("select id, file_name, status, finished_at from import_run order by id desc limit 1", ps).stream().findFirst().orElse(null));
        m.put("last_sync", a.rows("select at, ok, source, message from sync_log order by id desc limit 1", ps).stream().findFirst().orElse(null));
        return m;
    }
}
