package com.kicksfits.dashboard.api;

import com.kicksfits.dashboard.config.AppProps;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.web.bind.annotation.*;

/**
 * Deterministic business assistant: it matches the question to a fixed set of intents and answers from SQL.
 * There is no language model. If a question matches no intent, it says so and lists what it can answer.
 */
@RestController
@RequestMapping("/api/assistant")
public class Assistant {

    public record Question(@NotBlank @Size(max = 300) String question) {}

    private final Analytics a;
    private final Operations ops;
    private final ZoneId zone;

    public Assistant(Analytics a, Operations ops, AppProps props) {
        this.a = a;
        this.ops = ops;
        this.zone = ZoneId.of(props.timezone());
    }

    private static final List<String> EXAMPLES = List.of(
            "What were today's sales?", "How many orders did we receive today?", "Which products sold the most this month?",
            "Which department generated the highest revenue?", "Which sizes are selling fastest?", "Which colours are most popular?",
            "Which products are running low on stock?", "What is our average order value?", "How much revenue came from shoes?",
            "Which products have the highest return rates?", "What were our total refunds this month?", "Show the last 20 transactions",
            "How much was paid by cash and card this year?");

    @GetMapping("/examples")
    public List<String> examples() { return EXAMPLES; }

    private Range period(String q) {
        if (q.contains("yesterday")) return Range.resolve("yesterday", null, null, zone);
        if (q.contains("today") || q.contains("today's")) return Range.resolve("today", null, null, zone);
        if (q.contains("last month")) {
            LocalDate first = LocalDate.now(zone).withDayOfMonth(1).minusMonths(1);
            return new Range("lastMonth", first, first.withDayOfMonth(first.lengthOfMonth()));
        }
        if (q.contains("this month")) return Range.resolve("thisMonth", null, null, zone);
        if (q.contains("this week") || q.contains("last 7")) return Range.resolve("last7", null, null, zone);
        if (q.contains("last 30") || q.contains("past month")) return Range.resolve("last30", null, null, zone);
        if (q.contains("last 90")) return Range.resolve("last90", null, null, zone);
        if (q.contains("this year")) return Range.resolve("thisYear", null, null, zone);
        return Range.resolve("all", null, null, zone);
    }

    private static String describe(Range r) {
        return r.from() == null ? "all time" : r.from().equals(r.to()) ? r.from().toString() : r.from() + " to " + r.to();
    }

    private Map<String, Object> reply(String intent, String answer, Range r, String basis, List<String> columns, List<Map<String, Object>> rows) {
        var m = new LinkedHashMap<String, Object>();
        m.put("intent", intent);
        m.put("answer", answer);
        m.put("period", describe(r));
        m.put("basis", basis);
        m.put("columns", columns == null ? List.of() : columns);
        m.put("rows", rows == null ? List.of() : rows);
        return m;
    }

    private static String money(Object o) { return String.format("$%,.2f", ((Number) o).doubleValue()); }

    @PostMapping
    public Map<String, Object> ask(@Valid @RequestBody Question body) {
        String q = body.question().toLowerCase().replace('\u2019', '\'').trim();
        Range r = period(q);

        Matcher last = Pattern.compile("(?:last|latest|recent)\\s*(\\d{1,3})?\\s*(?:transactions|orders|invoices|sales)").matcher(q);
        if (last.find() && !q.contains("last 7") && !q.contains("last 30") && !q.contains("last 90")) {
            int n = last.group(1) == null ? 20 : Math.min(Integer.parseInt(last.group(1)), 100);
            var page = ops.orders(Range.resolve("all", null, null, zone), new Operations.OrderFilter(null, "closed", null, null, null, null, null, "date", "desc", 0, n));
            return reply("last_transactions", "Here are the last " + page.rows().size() + " closed transactions.", Range.resolve("all", null, null, zone),
                    "Closed invoices ordered by start time, newest first.", List.of("invoice_id", "started_at", "kind", "units", "sub_total", "grand_total", "pay_methods"), page.rows());
        }
        if (q.contains("size")) return unavailable("sizes", "Size", r);
        if (q.contains("colour") || q.contains("color")) return unavailable("colours", "Colour", r);

        if (q.contains("low") && q.contains("stock") || q.contains("running out") || q.contains("reorder") || q.contains("out of stock")) {
            var inv = ops.inventory();
            long lowN = ((Number) inv.get("low_stock_products")).longValue();
            var rows = a.rows("select item_id, name, in_stock_qty from product where not disabled order by in_stock_qty limit 10", new MapSqlParameterSource());
            String ans = ((Number) inv.get("with_reorder_level")).longValue() == 0
                    ? "I cannot tell which products are low: no product has a reorder level in the POS. The stock quantities that exist are not reliable either (" + inv.get("negative_stock_products") + " of " + inv.get("total_products") + " products are negative). Lowest recorded quantities are listed for reference."
                    : lowN + " products are at or below their reorder level.";
            return reply("low_stock", ans, r, "product.in_stock_qty vs product.reorder_level", List.of("item_id", "name", "in_stock_qty"), rows);
        }

        if (q.contains("return rate") || (q.contains("return") && q.contains("highest")) || q.contains("returned most") || q.contains("most returned")) {
            var rows = a.performance(r, "product", "returnRate", "desc", 10).stream().filter(x -> ((Number) x.get("units_returned")).longValue() > 0).toList();
            return reply("return_rate", rows.isEmpty() ? "No returns in " + describe(r) + "." : "Highest return rates (returned units / sold units) for " + describe(r) + ".", r,
                    "Returns = closed invoices with negative totals. Return rate = returned units / sold units of the same product in the period; returns are not linked to the original sale.",
                    List.of("name", "units_sold", "units_returned", "return_rate"), rows);
        }
        if (q.contains("refund") || q.contains("return")) {
            var k = a.kpis(r);
            return reply("refunds", "Returns/refunds for " + describe(r) + ": " + k.get("return_invoices") + " return invoices, " + k.get("units_returned") + " units, "
                    + money(k.get("returns_pretax")) + " before tax (" + money(k.get("returns_with_tax")) + " including tax). Refund payments recorded: " + money(k.get("payments_refunded")) + ".", r,
                    "Closed invoices with a negative total; refund payments = negative net payment rows.", null, null);
        }
        if ((q.contains("cash") || q.contains("card")) && (q.contains("paid") || q.contains("payment") || q.contains("how much"))) {
            var s = ops.paymentSummary(r);
            @SuppressWarnings("unchecked") var rows = (List<Map<String, Object>>) s.get("by_type");
            return reply("payments", "Net payments by method for " + describe(r) + " (paid minus change given, minus refunds).", r,
                    "payment.net_amount on closed invoices, by payment date.", List.of("pay_type", "payments", "received", "refunded", "net"), rows);
        }
        Matcher from = Pattern.compile("(?:from|on|for|of)\\s+([a-z'][a-z' &/-]{2,30}?)(?:\\s+(?:today|yesterday|this|last|in|so far)\\b|[?.!]*$)").matcher(q);
        if ((q.contains("revenue") || q.contains("sales") || q.contains("sold")) && from.find() && !Set.of("sales", "revenue", "the store", "us", "all").contains(from.group(1).trim())
                && !q.contains("highest") && !q.contains("most")) {
            String term = from.group(1).trim().replaceAll("(?:ies)$", "y").replaceAll("(?<=[a-z])s$", "");
            var rows = a.rows("""
                select coalesce(sum(l.line_amount) filter (where l.kind='SALE'),0) revenue, coalesce(sum(l.quantity) filter (where l.kind='SALE'),0) units
                from v_line l left join product p on p.item_id = l.product_id
                where p.name ilike :t and""" + Analytics.LINE_RANGE, Analytics.p(r).addValue("t", "%" + term.replace("%", "") + "%"));
            var row = rows.get(0);
            return reply("revenue_by_term", "Products whose name contains '" + term + "' sold " + row.get("units") + " units for " + money(row.get("revenue")) + " (before tax) in " + describe(r) + ".", r,
                    "Matched on the POS product name (not an inferred category). Sale lines only; returns excluded.", List.of("revenue", "units"), rows);
        }
        if ((q.contains("department") || q.contains("category") || q.contains("clothing")) && (q.contains("revenue") || q.contains("highest") || q.contains("most") || q.contains("best"))) {
            boolean cat = q.contains("category");
            var rows = a.performance(r, cat ? "category" : "department", "revenue", "desc", 8);
            var top = rows.isEmpty() ? null : rows.get(0);
            return reply("top_group", top == null ? "No sales in " + describe(r) + "." : "Highest " + (cat ? "category" : "department") + " by revenue in " + describe(r) + ": " + top.get("name") + " with " + money(top.get("revenue")) + " (before tax).", r,
                    "Sale-line revenue grouped by the POS " + (cat ? "TypeGID category" : "department") + "; items missing from the item master are grouped as unmapped.", List.of("name", "units_sold", "revenue"), rows);
        }
        if (q.contains("lowest") || q.contains("worst") || q.contains("least")) {
            var rows = a.performance(r, "product", "units", "asc", 300).stream().filter(x -> ((Number) x.get("units_sold")).longValue() > 0).limit(10).toList();
            return reply("lowest_products", "Lowest-selling products (with at least one sale) in " + describe(r) + ".", r, "Sale-line units; products with no sales in the period are not listed.", List.of("name", "units_sold", "revenue"), rows);
        }
        if ((q.contains("product") || q.contains("item")) && (q.contains("most") || q.contains("best") || q.contains("top") || q.contains("sold"))) {
            var rows = a.performance(r, "product", "units", "desc", 10);
            return reply("top_products", "Best-selling products by units in " + describe(r) + ".", r, "Sale-line units and revenue (returns excluded).", List.of("name", "units_sold", "revenue"), rows);
        }
        if (q.contains("average order") || q.contains("aov") || q.contains("average sale") || q.contains("average basket")) {
            var k = a.kpis(r);
            return reply("aov", "Average order value for " + describe(r) + " is " + money(k.get("avg_order_value")) + " (before tax), over " + k.get("orders") + " orders.", r, "Sum of closed sale sub-totals / count of closed sale invoices.", null, null);
        }
        if (q.contains("how many") && (q.contains("order") || q.contains("transaction") || q.contains("invoice") || q.contains("customer"))) {
            var k = a.kpis(r);
            return reply("orders", k.get("orders") + " orders in " + describe(r) + " (closed sale invoices). " + k.get("return_invoices") + " return invoices are counted separately.", r, "Closed invoices with a positive sub-total.", null, null);
        }
        if (q.contains("sales") || q.contains("revenue") || q.contains("sold") || q.contains("earn") || q.contains("made")) {
            var k = a.kpis(r);
            return reply("sales", "For " + describe(r) + ": gross sales " + money(k.get("gross_sales")) + ", discounts " + money(k.get("discounts")) + ", returns " + money(k.get("returns_pretax"))
                    + ", net sales " + money(k.get("net_sales")) + " before tax; tax " + money(k.get("net_tax")) + "; " + k.get("orders") + " orders; payments collected (net) " + money(k.get("payments_net")) + ".", r,
                    "Closed invoices only. Net sales = sales - returns, before tax.", null, null);
        }
        var m = reply("unknown", "I can only answer questions I can calculate exactly from the stored data, and I did not recognise that one. Try one of the examples.", r, "No figures were produced.", null, null);
        m.put("examples", EXAMPLES);
        return m;
    }

    private Map<String, Object> unavailable(String intent, String what, Range r) {
        var cap = ops.capabilities().get(what.toLowerCase());
        @SuppressWarnings("unchecked") var c = (Map<String, Object>) cap;
        if (Boolean.TRUE.equals(c.get("available"))) {
            @SuppressWarnings("unchecked") var rows = (List<Map<String, Object>>) ops.variants(r).get("by_size");
            return reply(intent, "Units sold by size in " + describe(r) + ".", r, "Product SizeGID", List.of("size", "units", "revenue"), rows);
        }
        return reply(intent, what + " data is not available: " + c.get("reason") + " Required: " + String.join("; ", (List<String>) c.get("required")), r, "No figures were produced.", null, null);
    }
}
