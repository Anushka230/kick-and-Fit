package com.kicksfits.dashboard.api;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.time.Duration;
import java.util.*;
import java.util.function.Supplier;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Every figure the dashboard shows is calculated here, in SQL, from the closed-invoice views.
 * Definitions (see docs/FINANCIAL_METRICS.md): SALE = closed invoice with sub_total > 0; RETURN = closed invoice with sub_total < 0
 * (the POS has no return flag); open invoices (status O) are unpaid and never counted as sales.
 */
@Service
public class Analytics {

    static final String INV_RANGE = " (cast(:from as date) is null or i.sale_date >= :from) and (cast(:to as date) is null or i.sale_date <= :to) ";
    static final String LINE_RANGE = " (cast(:from as date) is null or l.sale_date >= :from) and (cast(:to as date) is null or l.sale_date <= :to) ";
    static final String PAY_RANGE = " (cast(:from as date) is null or p.pay_date >= :from) and (cast(:to as date) is null or p.pay_date <= :to) ";

    final NamedParameterJdbcTemplate db;
    private final Cache<String, Object> cache = Caffeine.newBuilder().maximumSize(600).expireAfterWrite(Duration.ofMinutes(10)).build();
    private volatile long versionAt;
    private volatile String version = "0";

    public Analytics(NamedParameterJdbcTemplate db) {
        this.db = db;
    }

    @org.springframework.transaction.event.TransactionalEventListener
    void onDataChanged(com.kicksfits.dashboard.ingest.IngestService.DataChanged e) {
        versionAt = 0;
        cache.invalidateAll();
    }

    /** Monotonic counter bumped by every import / connector batch. */
    public String dataVersion() {
        long now = System.currentTimeMillis();
        if (now - versionAt > 1500) {
            version = db.getJdbcTemplate().queryForObject("select value from sync_state where key = 'data_version'", String.class);
            versionAt = now;
        }
        return version;
    }

    @SuppressWarnings("unchecked")
    <T> T cached(String key, Supplier<T> load) {
        // get-then-put (not computeIfAbsent): loaders here call other cached methods, which a recursive compute would forbid
        String k = dataVersion() + "|" + key;
        Object v = cache.getIfPresent(k);
        if (v == null) {
            v = load.get();
            cache.put(k, v);
        }
        return (T) v;
    }

    static MapSqlParameterSource p(Range r) {
        return new MapSqlParameterSource().addValue("from", r.from() == null ? null : java.sql.Date.valueOf(r.from()), java.sql.Types.DATE)
                .addValue("to", r.to() == null ? null : java.sql.Date.valueOf(r.to()), java.sql.Types.DATE);
    }

    List<Map<String, Object>> rows(String sql, MapSqlParameterSource ps) { return db.queryForList(sql, ps); }

    // ------------------------------------------------------------------ KPIs
    public Map<String, Object> kpis(Range r) {
        return cached("kpi|" + r.key(), () -> computeKpis(r));
    }

    private Map<String, Object> computeKpis(Range r) {
        var ps = p(r);
        Map<String, Object> inv = db.queryForMap("""
            select count(*) filter (where kind='SALE') orders,
                   count(*) filter (where kind='RETURN') return_invoices,
                   count(*) filter (where kind='ZERO') zero_invoices,
                   coalesce(sum(sub_total)   filter (where kind='SALE'),0)   sales_pretax,
                   coalesce(sum(tax_amount)  filter (where kind='SALE'),0)   sales_tax,
                   coalesce(sum(grand_total) filter (where kind='SALE'),0)   sales_with_tax,
                   coalesce(-sum(sub_total)   filter (where kind='RETURN'),0) returns_pretax,
                   coalesce(-sum(tax_amount)  filter (where kind='RETURN'),0) returns_tax,
                   coalesce(-sum(grand_total) filter (where kind='RETURN'),0) returns_with_tax
            from invoice i where i.status = 'C' and""" + INV_RANGE, ps);
        Map<String, Object> ln = db.queryForMap("""
            select coalesce(sum(quantity) filter (where kind='SALE'),0) units_sold,
                   coalesce(sum(quantity) filter (where kind='RETURN'),0) units_returned,
                   coalesce(sum(discount_amt) filter (where kind='SALE'),0) discounts
            from v_line l where""" + LINE_RANGE, ps);
        Map<String, Object> pay = db.queryForMap("""
            select coalesce(sum(net_amount) filter (where net_amount > 0),0) received,
                   coalesce(-sum(net_amount) filter (where net_amount < 0),0) refunded,
                   count(*) payments
            from payment p join invoice i on i.invoice_id = p.invoice_id
            where i.status = 'C' and not p.is_void and""" + PAY_RANGE, ps);
        Map<String, Object> open = db.queryForMap("select count(*) n, coalesce(sum(grand_total),0) amount from invoice i where i.status = 'O' and" + INV_RANGE, ps);

        var out = new LinkedHashMap<String, Object>(inv);
        out.putAll(ln);
        double salesPre = ((Number) inv.get("sales_pretax")).doubleValue();
        double disc = ((Number) ln.get("discounts")).doubleValue();
        double retPre = ((Number) inv.get("returns_pretax")).doubleValue();
        long orders = ((Number) inv.get("orders")).longValue();
        out.put("gross_sales", round(salesPre + disc));
        out.put("net_sales", round(salesPre - retPre));
        out.put("net_tax", round(((Number) inv.get("sales_tax")).doubleValue() - ((Number) inv.get("returns_tax")).doubleValue()));
        out.put("avg_order_value", orders == 0 ? 0 : round(salesPre / orders));
        out.put("payments_received", pay.get("received"));
        out.put("payments_refunded", pay.get("refunded"));
        out.put("payments_net", round(((Number) pay.get("received")).doubleValue() - ((Number) pay.get("refunded")).doubleValue()));
        out.put("open_invoices", open.get("n"));
        out.put("open_invoices_amount", open.get("amount"));
        out.put("inventory_value", null);
        out.put("inventory_value_note", "Not available: product cost is 0 in the item master and on all but a handful of sale lines, and stock quantities are not maintained.");
        return out;
    }

    static double round(double v) { return Math.round(v * 100.0) / 100.0; }

    public Map<String, Object> kpisWithPrevious(Range r) {
        var cur = kpis(r);
        var prev = r.previous();
        var m = new LinkedHashMap<String, Object>();
        m.put("range", Map.of("name", r.name(), "from", String.valueOf(r.from()), "to", String.valueOf(r.to())));
        m.put("current", cur);
        m.put("previous", prev == null ? null : kpis(prev));
        if (prev != null) m.put("previousRange", Map.of("from", prev.from().toString(), "to", prev.to().toString()));
        return m;
    }

    // ------------------------------------------------------------------ Sales series & breakdowns
    private static final Set<String> GRAN = Set.of("day", "week", "month", "year");

    public List<Map<String, Object>> series(Range r, String g) {
        if (!GRAN.contains(g)) throw new ApiExceptionHandler.BadRequest("granularity must be day, week, month or year");
        return cached("series|" + g + "|" + r.key(), () -> rows("""
            with inv as (
              select date_trunc('%1$s', i.sale_date)::date period,
                     count(*) filter (where kind='SALE') orders,
                     coalesce(sum(sub_total) filter (where kind='SALE'),0) sales,
                     coalesce(sum(grand_total) filter (where kind='SALE'),0) sales_with_tax,
                     count(*) filter (where kind='RETURN') returns_count,
                     coalesce(-sum(sub_total) filter (where kind='RETURN'),0) returns
              from invoice i where i.status='C' and %2$s group by 1),
            ln as (
              select date_trunc('%1$s', l.sale_date)::date period,
                     coalesce(sum(discount_amt) filter (where kind='SALE'),0) discounts,
                     coalesce(sum(quantity) filter (where kind='SALE'),0) units
              from v_line l where %3$s group by 1)
            select inv.period, inv.orders, inv.sales, inv.sales_with_tax, inv.returns_count, inv.returns,
                   inv.sales - inv.returns net_sales, case when inv.orders = 0 then 0 else round(inv.sales / inv.orders, 2) end avg_order_value,
                   coalesce(ln.discounts,0) discounts, coalesce(ln.units,0) units
            from inv left join ln using (period) order by period""".formatted(g, INV_RANGE, LINE_RANGE), p(r)));
    }

    public List<Map<String, Object>> breakdown(Range r, String by) {
        String expr = switch (by) {
            case "hour" -> "extract(hour from i.started_at)::int";
            case "dow" -> "extract(isodow from i.started_at)::int";
            case "terminal" -> "i.terminal_id";
            case "cashier" -> "i.user_id";
            default -> throw new ApiExceptionHandler.BadRequest("by must be hour, dow, terminal or cashier");
        };
        return cached("bd|" + by + "|" + r.key(), () -> rows("""
            select %s as bucket, count(*) filter (where kind='SALE') orders,
                   coalesce(sum(sub_total) filter (where kind='SALE'),0) sales,
                   case when count(*) filter (where kind='SALE') = 0 then 0 else round(sum(sub_total) filter (where kind='SALE') / count(*) filter (where kind='SALE'),2) end avg_order_value
            from invoice i where i.status='C' and %s group by 1 order by 1""".formatted(expr, INV_RANGE), p(r)));
    }

    // ------------------------------------------------------------------ Product / department / category performance
    private static final Map<String, String[]> GROUPS = Map.of(
            "product", new String[]{"coalesce(p.item_id, l.item_id)", "coalesce(p.name, 'Unmapped item ' || l.item_id)"},
            "department", new String[]{"coalesce(d.department_id::text, 'none')", "coalesce(d.name, 'Unmapped / no department')"},
            "category", new String[]{"coalesce(p.category_gid::text, 'none')", "coalesce(e.item_name, 'Unclassified')"});

    private static final Map<String, String> PERF_SORT = Map.of("revenue", "revenue", "units", "units_sold", "returns", "units_returned",
            "returnRate", "return_rate", "name", "name");

    public List<Map<String, Object>> performance(Range r, String group, String sort, String dir, int limit) {
        String[] g = GROUPS.get(group);
        String col = PERF_SORT.get(sort);
        if (g == null || col == null) throw new ApiExceptionHandler.BadRequest("Unsupported group or sort.");
        String direction = "asc".equalsIgnoreCase(dir) ? "asc" : "desc";
        int lim = Math.max(1, Math.min(limit, 500));
        return cached("perf|%s|%s|%s|%d|%s".formatted(group, col, direction, lim, r.key()), () -> rows("""
            select * from (
              select %1$s as id, %2$s as name,
                coalesce(sum(l.quantity)    filter (where l.kind='SALE'),0)   units_sold,
                coalesce(sum(l.line_amount) filter (where l.kind='SALE'),0)   revenue,
                coalesce(sum(l.quantity)    filter (where l.kind='RETURN'),0) units_returned,
                coalesce(-sum(l.line_amount) filter (where l.kind='RETURN'),0) returned_amount,
                count(distinct l.invoice_id) filter (where l.kind='SALE') orders,
                case when sum(l.quantity) filter (where l.kind='SALE') > 0
                     then round(100.0 * coalesce(sum(l.quantity) filter (where l.kind='RETURN'),0) / sum(l.quantity) filter (where l.kind='SALE'), 2) end return_rate
              from v_line l left join product p on p.item_id = l.product_id
                   left join department d on d.department_id = p.department_id
                   left join ref_entity e on e.gid = p.category_gid
              where %3$s group by 1, 2) x
            order by %4$s %5$s nulls last, name limit %6$d""".formatted(g[0], g[1], LINE_RANGE, col, direction, lim), p(r)));
    }

    public List<Map<String, Object>> productTrend(String itemId, Range r, String g) {
        if (!GRAN.contains(g)) throw new ApiExceptionHandler.BadRequest("granularity must be day, week, month or year");
        return rows("""
            select date_trunc('%s', l.sale_date)::date period,
                   coalesce(sum(quantity) filter (where kind='SALE'),0) units,
                   coalesce(sum(line_amount) filter (where kind='SALE'),0) revenue,
                   coalesce(sum(quantity) filter (where kind='RETURN'),0) units_returned
            from v_line l where l.item_id = :id and %s group by 1 order by 1""".formatted(g, LINE_RANGE), p(r).addValue("id", itemId));
    }
}
