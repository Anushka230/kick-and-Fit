package com.kicksfits.dashboard.api;

import java.math.BigDecimal;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Customers recorded in this app and their loyalty tag.
 * Tag (lifetime, from closed SALE invoices attached to the customer; returns, zero-value and open invoices never count):
 *   NONE   no sales attached yet
 *   NEW    fewer orders than repeat-min-orders
 *   REPEAT repeat-min-orders or more
 *   LOYAL  loyal-min-orders or more, or total spend of loyal-min-spend or more when that is above 0
 * The thresholds come from configuration (LOYALTY_* environment variables).
 */
@Service
public class CustomerService {
    private final NamedParameterJdbcTemplate db;
    private final int repeatMin, loyalMin;
    private final BigDecimal loyalSpend;

    public CustomerService(NamedParameterJdbcTemplate db, @Value("${loyalty.repeat-min-orders:2}") int repeatMin,
                           @Value("${loyalty.loyal-min-orders:5}") int loyalMin, @Value("${loyalty.loyal-min-spend:0}") BigDecimal loyalSpend) {
        this.db = db;
        this.repeatMin = Math.max(2, repeatMin);
        this.loyalMin = Math.max(this.repeatMin, loyalMin);
        this.loyalSpend = loyalSpend == null ? BigDecimal.ZERO : loyalSpend;
    }

    public record Page(List<Map<String, Object>> rows, long total, int page, int size) {}
    public record Input(String name, String phone, String email, String notes) {}

    /** customers joined to their lifetime stats and tag; reused by the list, the detail and the order drawer. */
    private static final String STATS = """
        select c.id, c.name, c.phone, c.email, c.notes, c.created_at,
               coalesce(s.orders, 0) orders, coalesce(s.spend, 0) spend, s.first_order, s.last_order,
               case when coalesce(s.orders, 0) = 0 then 'NONE'
                    when s.orders >= :loyalMin or (:loyalSpend > 0 and s.spend >= :loyalSpend) then 'LOYAL'
                    when s.orders >= :repeatMin then 'REPEAT' else 'NEW' end tag
        from customer c
        left join (select customer_ref, count(*) orders, sum(sub_total) spend, min(started_at) first_order, max(started_at) last_order
                   from invoice where status = 'C' and kind = 'SALE' and customer_ref is not null group by customer_ref) s on s.customer_ref = c.id""";

    private MapSqlParameterSource base() {
        return new MapSqlParameterSource().addValue("loyalMin", loyalMin).addValue("repeatMin", repeatMin).addValue("loyalSpend", loyalSpend);
    }

    private static final Map<String, String> SORT = Map.of("name", "t.name", "orders", "t.orders", "spend", "t.spend", "last", "t.last_order", "created", "t.created_at");
    private static final Set<String> TAGS = Set.of("NONE", "NEW", "REPEAT", "LOYAL");

    public Map<String, Object> rules() {
        return Map.of("repeatMinOrders", repeatMin, "loyalMinOrders", loyalMin, "loyalMinSpend", loyalSpend,
                "text", "NEW = 1 order; REPEAT = " + repeatMin + "+ orders; LOYAL = " + loyalMin + "+ orders" + (loyalSpend.signum() > 0 ? " or spend of " + loyalSpend + "+" : "")
                        + ". Only closed sales attached to a customer count; returns and unpaid invoices do not.");
    }

    public Page list(String q, String tag, String sort, String dir, int page, int size) {
        var ps = base();
        var w = new StringBuilder(" where true ");
        if (q != null && !q.isBlank()) { w.append(" and (t.name ilike :q or t.phone like :qp or t.email ilike :q) "); ps.addValue("q", "%" + q.trim().replace("%", "") + "%").addValue("qp", "%" + digits(q) + "%"); }
        if (tag != null && !tag.isBlank()) {
            if (!TAGS.contains(tag.toUpperCase())) throw new ApiExceptionHandler.BadRequest("tag must be NONE, NEW, REPEAT or LOYAL.");
            w.append(" and t.tag = :tag "); ps.addValue("tag", tag.toUpperCase());
        }
        String col = SORT.getOrDefault(sort == null ? "last" : sort, "t.last_order");
        String d = "asc".equalsIgnoreCase(dir) ? "asc" : "desc";
        int sz = Math.min(Math.max(size, 1), 100), pg = Math.max(page, 0);
        long total = db.queryForObject("with t as (" + STATS + ") select count(*) from t" + w, ps, Long.class);
        ps.addValue("lim", sz).addValue("off", (long) pg * sz);
        var rows = db.queryForList("with t as (" + STATS + ") select * from t" + w + " order by " + col + " " + d + " nulls last, t.id limit :lim offset :off", ps);
        return new Page(rows, total, pg, sz);
    }

    public Map<String, Object> summary() {
        var ps = base();
        var m = new LinkedHashMap<String, Object>(db.queryForMap("""
            with t as (""" + STATS + """
            ) select count(*) customers, count(*) filter (where tag = 'NEW') new_customers, count(*) filter (where tag = 'REPEAT') repeat_customers,
                     count(*) filter (where tag = 'LOYAL') loyal_customers, count(*) filter (where tag = 'NONE') no_orders_yet from t""", ps));
        m.putAll(db.queryForMap("""
            select count(*) filter (where customer_ref is not null) identified_sales, count(*) sales,
                   coalesce(sum(sub_total) filter (where customer_ref is not null), 0) identified_revenue, coalesce(sum(sub_total), 0) revenue
            from invoice where status = 'C' and kind = 'SALE'""", new MapSqlParameterSource()));
        long sales = ((Number) m.get("sales")).longValue(), ident = ((Number) m.get("identified_sales")).longValue();
        m.put("identified_share_pct", Money.pct(BigDecimal.valueOf(ident), BigDecimal.valueOf(sales)));
        m.put("rules", rules());
        return m;
    }

    public Map<String, Object> get(long id, int page, int size) {
        var rows = db.queryForList("with t as (" + STATS + ") select * from t where t.id = :id", base().addValue("id", id));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Customer not found.");
        int sz = Math.min(Math.max(size, 1), 100), pg = Math.max(page, 0);
        var ps = new MapSqlParameterSource("id", id).addValue("lim", sz).addValue("off", (long) pg * sz);
        long total = db.queryForObject("select count(*) from invoice where customer_ref = :id", ps, Long.class);
        var orders = db.queryForList("""
            select i.invoice_id, i.started_at, i.status, i.kind, i.sub_total, i.grand_total,
                   (select coalesce(sum(quantity), 0) from invoice_line l where l.invoice_id = i.invoice_id) units,
                   (select string_agg(distinct pay_type, ' + ' order by pay_type) from payment x where x.invoice_id = i.invoice_id) pay_methods
            from invoice i where i.customer_ref = :id order by i.started_at desc, i.invoice_id desc limit :lim offset :off""", ps);
        var out = new LinkedHashMap<String, Object>(rows.get(0));
        out.put("purchases", new Page(orders, total, pg, sz));
        return out;
    }

    /** The customer attached to an invoice, with their tag; null when none. */
    public Map<String, Object> forInvoice(long invoiceId) {
        var rows = db.queryForList("with t as (" + STATS + ") select t.* from t join invoice i on i.customer_ref = t.id where i.invoice_id = :inv", base().addValue("inv", invoiceId));
        return rows.isEmpty() ? null : rows.get(0);
    }

    static String digits(String s) { return s == null ? "" : s.replaceAll("[^0-9]", ""); }

    /** Optional leading +, then 7 to 15 digits; spaces, dashes, dots and brackets are ignored. */
    static String normalisePhone(String raw) {
        if (raw == null) throw new ApiExceptionHandler.BadRequest("A phone number is required.");
        String s = raw.trim();
        if (!s.matches("\\+?[0-9 ().\\-]+")) throw new ApiExceptionHandler.BadRequest("Phone number may contain digits, spaces, dashes, dots, brackets and a leading +.");
        String d = digits(s);
        if (d.length() < 7 || d.length() > 15) throw new ApiExceptionHandler.BadRequest("Phone number must have 7 to 15 digits.");
        return (s.startsWith("+") ? "+" : "") + d;
    }

    private static String clean(String v, int max, String field, boolean required) {
        String s = v == null ? "" : v.trim();
        if (s.isEmpty()) { if (required) throw new ApiExceptionHandler.BadRequest(field + " is required."); return null; }
        if (s.length() > max) throw new ApiExceptionHandler.BadRequest(field + " is too long (max " + max + " characters).");
        return s;
    }

    private MapSqlParameterSource fields(Input in) {
        String email = clean(in.email(), 120, "Email", false);
        if (email != null && !email.matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+")) throw new ApiExceptionHandler.BadRequest("Email address is not valid.");
        return new MapSqlParameterSource().addValue("name", clean(in.name(), 100, "Name", true)).addValue("phone", normalisePhone(in.phone()))
                .addValue("email", email).addValue("notes", clean(in.notes(), 500, "Notes", false));
    }

    @Transactional
    public Map<String, Object> create(Input in) {
        var ps = fields(in);
        try {
            long id = db.queryForObject("insert into customer(name, phone, email, notes) values (:name, :phone, :email, :notes) returning id", ps, Long.class);
            return get(id, 0, 10);
        } catch (DuplicateKeyException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "A customer with this phone number already exists.");
        }
    }

    @Transactional
    public Map<String, Object> update(long id, Input in) {
        var ps = fields(in).addValue("id", id);
        try {
            int n = db.update("update customer set name = :name, phone = :phone, email = :email, notes = :notes, updated_at = now() where id = :id", ps);
            if (n == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Customer not found.");
        } catch (DuplicateKeyException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Another customer already uses this phone number.");
        }
        bump();
        return get(id, 0, 10);
    }

    /** Removes the customer record; their invoices stay (they become walk-in sales again). */
    @Transactional
    public void delete(long id) {
        if (db.update("delete from customer where id = :id", new MapSqlParameterSource("id", id)) == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Customer not found.");
        bump();
    }

    /** Attach (or, with customerId null, detach) a customer to an invoice. Never touches the POS's own customer_id. */
    @Transactional
    public Map<String, Object> attach(long invoiceId, Long customerId) {
        if (customerId != null && db.queryForObject("select count(*) from customer where id = :c", new MapSqlParameterSource("c", customerId), Integer.class) == 0)
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Customer not found.");
        int n = db.update("update invoice set customer_ref = :c where invoice_id = :i", new MapSqlParameterSource("c", customerId).addValue("i", invoiceId));
        if (n == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Invoice not found.");
        bump();
        var c = forInvoice(invoiceId);
        var out = new LinkedHashMap<String, Object>();
        out.put("invoiceId", invoiceId);
        out.put("customer", c);
        return out;
    }

    /** Lets cached analytics and open dashboards notice the change. */
    private void bump() {
        db.update("update sync_state set value = (value::bigint + 1)::text, updated_at = now() where key = 'data_version'", new MapSqlParameterSource());
    }
}
