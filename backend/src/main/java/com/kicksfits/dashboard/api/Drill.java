package com.kicksfits.dashboard.api;

import java.util.*;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.stereotype.Service;

/**
 * Drill-down reports. Everything is aggregated in SQL from v_line (closed invoices only), the same view the rest of the
 * dashboard uses, so totals reconcile with the KPI cards.
 *
 * Definitions (see docs/DRILLDOWN_API.md):
 *  revenue  = sum(line_amount) on SALE invoices (quantity x original price - line discount, before tax)
 *  returns  = -sum(line_amount) on RETURN invoices (the POS has no return flag; a negative invoice is a return)
 *  net      = revenue - returns
 *  profit   = only for lines whose own historical cost_per_item is > 0; reported with the % of revenue it covers.
 * Hierarchy actually present in the data: Department > Category > Product (the POS item id is the SKU) > Transaction line.
 */
@Service
public class Drill {
    private final Analytics a;

    public Drill(Analytics a) { this.a = a; }

    public record Scope(Range range, String department, String category, String product) {}
    public record Page(List<Map<String, Object>> rows, long total, int page, int size, Map<String, Object> totals) {}

    private static final String DK = "coalesce(p.department_id::text, 'none')";
    private static final String CK = "coalesce(p.category_gid::text, 'none')";

    /** Base CTE: every closed line in scope with its department / category / product labels. Parameters are all named. */
    private static String base(Scope s, MapSqlParameterSource ps) {
        var w = new StringBuilder(Analytics.LINE_RANGE);
        if (s.department() != null && !s.department().isBlank()) { w.append(" and ").append(DK).append(" = :dep "); ps.addValue("dep", s.department()); }
        if (s.category() != null && !s.category().isBlank()) { w.append(" and ").append(CK).append(" = :cat "); ps.addValue("cat", s.category()); }
        if (s.product() != null && !s.product().isBlank()) { w.append(" and l.item_id = :prod "); ps.addValue("prod", s.product()); }
        return """
            select l.invoice_id, l.line_number, l.item_id, l.quantity, l.original_price, l.discount_amt, l.line_amount, l.cost_per_item,
                   l.kind, l.started_at, l.sale_date,
                   %s dk, coalesce(d.name, 'No department') dl, %s ck, coalesce(nullif(r.title, 'UNK'), 'Uncategorised') cl,
                   coalesce(p.name, 'Unmapped item ' || l.item_id) pl, p.barcode
            from v_line l
            left join product p on p.item_id = l.item_id
            left join department d on d.department_id = p.department_id
            left join ref_entity r on r.gid = p.category_gid
            where %s""".formatted(DK, CK, w);
    }

    private static MapSqlParameterSource params(Scope s) { return Analytics.p(s.range()); }

    private static final String AGG = """
        coalesce(sum(line_amount) filter (where kind = 'SALE'), 0) revenue,
        coalesce(-sum(line_amount) filter (where kind = 'RETURN'), 0) returns,
        coalesce(sum(line_amount) filter (where kind = 'SALE'), 0) + coalesce(sum(line_amount) filter (where kind = 'RETURN'), 0) net,
        coalesce(sum(quantity) filter (where kind = 'SALE'), 0) units_sold,
        coalesce(sum(quantity) filter (where kind = 'RETURN'), 0) units_returned,
        count(distinct invoice_id) filter (where kind = 'SALE') orders,
        coalesce(sum(discount_amt) filter (where kind = 'SALE'), 0) discounts,
        coalesce(sum(line_amount - quantity * cost_per_item) filter (where kind = 'SALE' and cost_per_item > 0), 0) profit,
        coalesce(sum(line_amount) filter (where kind = 'SALE' and cost_per_item > 0), 0) profit_revenue""";

    // ------------------------------------------------------------------ summary
    public Map<String, Object> summary(Scope s, String grain) {
        String g = switch (grain == null ? "day" : grain) {
            case "day", "week", "month", "year" -> grain == null ? "day" : grain;
            default -> throw new ApiExceptionHandler.BadRequest("grain must be day, week, month or year.");
        };
        return a.cached("drill-sum|" + s + "|" + g, () -> {
            var ps = params(s);
            var kpi = new LinkedHashMap<>(a.db.queryForMap("with s as (" + base(s, ps) + ") select " + AGG + " from s", ps));
            double rev = ((Number) kpi.get("revenue")).doubleValue();
            long orders = ((Number) kpi.get("orders")).longValue();
            double cov = ((Number) kpi.get("profit_revenue")).doubleValue();
            kpi.put("avg_order_value", orders == 0 ? 0 : Analytics.round(rev / orders));
            kpi.put("profit_coverage_pct", rev == 0 ? 0 : Analytics.round(cov / rev * 100));
            kpi.put("profit_margin_pct", cov == 0 ? null : Analytics.round(((Number) kpi.get("profit")).doubleValue() / cov * 100));
            if (cov == 0) kpi.put("profit", null);
            kpi.put("profit_note", cov == 0 ? "Not available: no sale line in this selection carries a historical cost."
                    : "Gross profit is calculated only from sale lines that have a historical cost (" + kpi.get("profit_coverage_pct") + "% of revenue here). Product cost is 0 in the item master.");
            var ps2 = params(s);
            var series = a.db.queryForList("with s as (" + base(s, ps2) + ") select to_char(date_trunc('" + g + "', sale_date), 'YYYY-MM-DD') bucket, " + AGG
                    + " from s group by 1 order by 1", ps2);
            var out = new LinkedHashMap<String, Object>();
            out.put("kpis", kpi);
            out.put("series", series);
            out.put("grain", g);
            out.put("capabilities", capabilities());
            return out;
        });
    }

    /** Which drill levels / attributes the imported data really supports (computed, not assumed). */
    Map<String, Object> capabilities() {
        var c = a.db.getJdbcTemplate().queryForMap("""
            select count(*) products, count(department_id) with_department, count(category_gid) with_category,
                   count(size_gid) with_size, count(brand_gid) with_brand, count(*) filter (where cost > 0) with_cost,
                   count(*) filter (where reorder_level > 0) with_reorder from product""");
        var m = new LinkedHashMap<String, Object>(c);
        var missing = new LinkedHashMap<String, String>();
        missing.put("subcategory", "The item master has no subcategory value on any product (SubTypeGID is -1 for every item).");
        missing.put("variant", "Products are not split into variants: each POS item id is one sellable unit (it is used as the SKU).");
        if (((Number) c.get("with_size")).longValue() == 0) missing.put("size", "No product has a size value (SizeGID is -1 for every item) and invoice lines carry no size.");
        missing.put("colour", "No colour attribute exists in the workbook.");
        if (((Number) c.get("with_brand")).longValue() == 0) missing.put("brand", "No product has a brand value (BrandGID is -1 for every item).");
        missing.put("stockMovements", "Stock received, adjustments and opening stock are not in the workbook; only sold and returned units can be traced.");
        m.put("unavailable", missing);
        m.put("levels", List.of("department", "category", "product", "transaction"));
        return m;
    }

    // ------------------------------------------------------------------ breakdown
    private static final Map<String, String> SORTS = Map.of("revenue", "revenue", "net", "net", "units", "units_sold", "orders", "orders", "name", "label", "returns", "returns", "profit", "profit");

    public Map<String, Object> breakdown(Scope s, String level, String q, String sort, String dir) {
        String key, label, next;
        switch (level) {
            case "department" -> { key = "dk"; label = "dl"; next = "category"; }
            case "category" -> { key = "ck"; label = "cl"; next = "product"; }
            case "product" -> { key = "item_id"; label = "pl"; next = "transaction"; }
            default -> throw new ApiExceptionHandler.BadRequest("level must be department, category or product.");
        }
        String col = SORTS.get(sort == null ? "revenue" : sort);
        if (col == null) throw new ApiExceptionHandler.BadRequest("Unknown sort.");
        String d = "asc".equalsIgnoreCase(dir) ? "asc" : "desc";
        var ps = params(s);
        String having = "";
        if (q != null && !q.isBlank()) { having = " having max(" + label + ") ilike :q or " + key + "::text ilike :q "; ps.addValue("q", "%" + q.trim().replace("%", "") + "%"); }
        var rows = a.db.queryForList("with s as (" + base(s, ps) + ") select " + key + "::text as key, max(" + label + ") as label, " + AGG + ", max(started_at) last_sold from s group by " + key + having
                + " order by " + col + " " + d + ", label limit 500", ps);
        double totalRev = rows.stream().mapToDouble(r -> ((Number) r.get("revenue")).doubleValue()).sum();
        for (var r : rows) {
            double rev = ((Number) r.get("revenue")).doubleValue();
            double cov = ((Number) r.get("profit_revenue")).doubleValue();
            r.put("share_pct", totalRev == 0 ? 0 : Analytics.round(rev / totalRev * 100));
            r.put("profit_coverage_pct", rev == 0 ? 0 : Analytics.round(cov / rev * 100));
            if (cov == 0) r.put("profit", null);
            r.put("profit_margin_pct", cov == 0 ? null : Analytics.round(((Number) r.getOrDefault("profit", 0)).doubleValue() / cov * 100));
        }
        return Map.of("level", level, "next", next, "rows", rows, "totalRevenue", Analytics.round(totalRev));
    }

    // ------------------------------------------------------------------ transactions
    private static final Map<String, String> TSORT = Map.of("date", "started_at", "amount", "line_amount", "qty", "quantity", "product", "pl", "invoice", "invoice_id");

    private static String txFrom(Scope s, MapSqlParameterSource ps, String q, String kind) {
        var w = new StringBuilder();
        if (q != null && !q.isBlank()) {
            w.append(" where (pl ilike :q or cast(invoice_id as text) like :q or item_id ilike :q) ");
            ps.addValue("q", "%" + q.trim().replace("%", "") + "%");
        }
        if (kind != null && !kind.isBlank()) {
            if (!Set.of("SALE", "RETURN", "ZERO").contains(kind)) throw new ApiExceptionHandler.BadRequest("kind must be SALE, RETURN or ZERO.");
            w.append(w.length() == 0 ? " where " : " and ").append(" kind = :kind ");
            ps.addValue("kind", kind);
        }
        return "with s as (" + base(s, ps) + ") select * from s" + w;
    }

    private static final String TX_COLS = """
        select t.invoice_id, t.line_number, t.started_at, t.item_id as sku, t.pl as product, t.dl as department, t.cl as category, t.barcode,
               t.quantity, t.original_price as unit_price, t.discount_amt as discount, t.line_amount as amount, t.kind,
               (select string_agg(distinct pm.pay_type, ', ' order by pm.pay_type) from payment pm where pm.invoice_id = t.invoice_id and not pm.is_void) as payment_methods
        from t""";

    public Page transactions(Scope s, String q, String kind, String sort, String dir, int page, int size) {
        String col = TSORT.get(sort == null ? "date" : sort);
        if (col == null) throw new ApiExceptionHandler.BadRequest("Unknown sort.");
        String d = "asc".equalsIgnoreCase(dir) ? "asc" : "desc";
        int sz = Math.min(Math.max(size, 1), 200), pg = Math.max(page, 0);
        var ps = params(s);
        String from = txFrom(s, ps, q, kind);
        var totals = a.db.queryForMap("with t as (" + from + ") select count(*) n, coalesce(sum(line_amount),0) amount, coalesce(sum(quantity) filter (where kind = 'SALE'),0) units, "
                + "coalesce(sum(line_amount) filter (where kind = 'SALE'),0) sales, coalesce(sum(line_amount) filter (where kind = 'RETURN'),0) returns from t", ps);
        ps.addValue("lim", sz).addValue("off", (long) pg * sz);
        var rows = a.db.queryForList("with t as (" + from + ") " + TX_COLS + " order by " + (col.equals("pl") ? "t.pl" : "t." + col) + " " + d + ", t.invoice_id desc, t.line_number limit :lim offset :off", ps);
        return new Page(rows, ((Number) totals.get("n")).longValue(), pg, sz, totals);
    }

    public static final int EXPORT_MAX = 50_000;

    public List<Map<String, Object>> exportTransactions(Scope s, String q, String kind) {
        var ps = params(s);
        ps.addValue("lim", EXPORT_MAX);
        return a.db.queryForList("with t as (" + txFrom(s, ps, q, kind) + ") " + TX_COLS + " order by t.started_at desc, t.invoice_id desc, t.line_number limit :lim", ps);
    }

    // ------------------------------------------------------------------ inventory
    public Map<String, Object> inventory(Scope s, String level) {
        String key, label;
        switch (level == null ? "department" : level) {
            case "department" -> { key = DK; label = "coalesce(d.name, 'No department')"; }
            case "category" -> { key = CK; label = "coalesce(nullif(r.title, 'UNK'), 'Uncategorised')"; }
            case "product" -> { key = "p.item_id"; label = "p.name"; }
            default -> throw new ApiExceptionHandler.BadRequest("level must be department, category or product.");
        }
        return a.cached("drill-inv|" + s + "|" + level, () -> {
            var ps = params(s);
            var w = new StringBuilder(" where true ");
            if (s.department() != null && !s.department().isBlank()) { w.append(" and ").append(DK).append(" = :dep "); ps.addValue("dep", s.department()); }
            if (s.category() != null && !s.category().isBlank()) { w.append(" and ").append(CK).append(" = :cat "); ps.addValue("cat", s.category()); }
            if (s.product() != null && !s.product().isBlank()) { w.append(" and p.item_id = :prod "); ps.addValue("prod", s.product()); }
            // as_of is the latest sale in the data, so "days since last sale" does not depend on today's date
            var asOf = a.db.getJdbcTemplate().queryForObject("select max(sale_date) from v_invoice", java.sql.Date.class);
            ps.addValue("asof", asOf, java.sql.Types.DATE);
            String sql = """
                with sold as (select item_id, max(sale_date) last_sold,
                                     coalesce(sum(quantity) filter (where kind = 'SALE' and sale_date > cast(:asof as date) - 90), 0) sold90,
                                     coalesce(sum(quantity) filter (where kind = 'SALE'), 0) sold_all
                              from v_line group by item_id)
                select %s::text as key, %s as label, count(*) products, count(*) filter (where not p.disabled) active,
                       coalesce(sum(p.in_stock_qty) filter (where p.in_stock_qty > 0), 0) stock_units,
                       count(*) filter (where p.in_stock_qty < 0) negative_products, count(*) filter (where p.in_stock_qty = 0) zero_products,
                       coalesce(sum(p.in_stock_qty), 0) net_stock_units,
                       coalesce(sum(so.sold90), 0) sold_last_90d, coalesce(sum(so.sold_all), 0) sold_all_time, max(so.last_sold) last_sold,
                       count(*) filter (where so.last_sold is null) never_sold,
                       count(*) filter (where so.last_sold is not null and so.last_sold <= cast(:asof as date) - 90) slow_moving,
                       count(*) filter (where p.reorder_level > 0 and p.in_stock_qty <= p.reorder_level) below_reorder
                from product p
                left join department d on d.department_id = p.department_id
                left join ref_entity r on r.gid = p.category_gid
                left join sold so on so.item_id = p.item_id
                %s group by 1, 2 order by stock_units desc, label""".formatted(key, label, w);
            var rows = a.db.queryForList(sql, ps);
            var aging = a.db.queryForList("""
                select bucket, count(*) products, coalesce(sum(p.in_stock_qty) filter (where p.in_stock_qty > 0), 0) stock_units from (
                  select p.*, case when so.last_sold is null then '6 never sold' when cast(:asof as date) - so.last_sold <= 30 then '1 0-30 days'
                       when cast(:asof as date) - so.last_sold <= 90 then '2 31-90 days' when cast(:asof as date) - so.last_sold <= 180 then '3 91-180 days'
                       when cast(:asof as date) - so.last_sold <= 365 then '4 181-365 days' else '5 over 365 days' end bucket
                  from product p left join (select item_id, max(sale_date) last_sold from v_line group by item_id) so on so.item_id = p.item_id
                  left join department d on d.department_id = p.department_id left join ref_entity r on r.gid = p.category_gid
                  %s) p group by bucket order by bucket""".formatted(w), ps);
            for (var b : aging) b.put("bucket", ((String) b.get("bucket")).substring(2));
            var out = new LinkedHashMap<String, Object>();
            out.put("level", level == null ? "department" : level);
            out.put("asOf", String.valueOf(asOf));
            out.put("rows", rows);
            out.put("ageing", aging);
            out.put("notes", List.of(
                    "Stock quantities are the POS item-master snapshot; many are negative, meaning more was sold than was ever received into the POS.",
                    "Stock ageing is measured as days since the last sale (receipt dates are not in the data). Slow-moving = no sale in the 90 days before " + asOf + ".",
                    "Stock valuation is not available: product cost is 0 for every item.",
                    "Low-stock alerts are not available: no reorder level is set on any product."));
            return out;
        });
    }

    /** Units sold / returned per period for the selection, next to the current stock snapshot. */
    public Map<String, Object> movement(Scope s, String grain) {
        String g = switch (grain == null ? "month" : grain) {
            case "day", "week", "month", "year" -> grain == null ? "month" : grain;
            default -> throw new ApiExceptionHandler.BadRequest("grain must be day, week, month or year.");
        };
        var ps = params(s);
        var periods = a.db.queryForList("with s as (" + base(s, ps) + ") select to_char(date_trunc('" + g + "', sale_date), 'YYYY-MM-DD') period, "
                + "coalesce(sum(quantity) filter (where kind = 'SALE'), 0) units_sold, coalesce(sum(quantity) filter (where kind = 'RETURN'), 0) units_returned from s group by 1 order by 1", ps);
        var ps2 = new MapSqlParameterSource();
        var w = new StringBuilder(" where true ");
        if (s.department() != null && !s.department().isBlank()) { w.append(" and ").append(DK).append(" = :dep "); ps2.addValue("dep", s.department()); }
        if (s.category() != null && !s.category().isBlank()) { w.append(" and ").append(CK).append(" = :cat "); ps2.addValue("cat", s.category()); }
        if (s.product() != null && !s.product().isBlank()) { w.append(" and p.item_id = :prod "); ps2.addValue("prod", s.product()); }
        var stock = a.db.queryForMap("select coalesce(sum(p.in_stock_qty), 0) closing_stock_snapshot, count(*) products from product p " + w, ps2);
        long cum = 0;
        for (var r : periods) {
            cum += ((Number) r.get("units_sold")).longValue() - ((Number) r.get("units_returned")).longValue();
            r.put("net_units_out", ((Number) r.get("units_sold")).longValue() - ((Number) r.get("units_returned")).longValue());
            r.put("cumulative_net_units_out", cum);
        }
        var out = new LinkedHashMap<String, Object>();
        out.put("grain", g);
        out.put("periods", periods);
        out.put("stock", stock);
        out.put("unavailable", "Opening stock, stock received and adjustments are not recorded in the workbook, so a true opening-to-closing stock ledger cannot be produced. Shown: units sold and returned per period and the current stock snapshot.");
        return out;
    }
}
