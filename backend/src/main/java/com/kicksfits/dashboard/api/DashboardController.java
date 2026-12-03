package com.kicksfits.dashboard.api;

import com.kicksfits.dashboard.config.AppProps;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.*;

/** Read-only dashboard API. Every endpoint takes the same range parameters. */
@RestController
@RequestMapping("/api")
public class DashboardController {
    private final Analytics analytics;
    private final Operations ops;
    private final ZoneId zone;
    private final AppProps props;
    private final org.springframework.jdbc.core.JdbcTemplate jdbc;

    public DashboardController(Analytics analytics, Operations ops, AppProps props, org.springframework.jdbc.core.JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        this.analytics = analytics;
        this.ops = ops;
        this.props = props;
        this.zone = ZoneId.of(props.timezone());
    }

    private Range range(String range, LocalDate from, LocalDate to) { return Range.resolve(range, from, to, zone); }

    @GetMapping("/meta")
    public Map<String, Object> meta() {
        var m = new java.util.LinkedHashMap<String, Object>(ops.dataInfo());
        m.put("timezone", props.timezone());
        m.put("currency", props.currency());
        m.put("today", LocalDate.now(zone).toString());
        return m;
    }

    @GetMapping("/meta/version")
    public Map<String, Object> version() { return Map.of("version", analytics.dataVersion()); }

    @GetMapping("/meta/capabilities")
    public Map<String, Object> capabilities() { return ops.capabilities(); }

    @GetMapping("/kpis")
    public Map<String, Object> kpis(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                    @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return analytics.kpisWithPrevious(range(range, from, to));
    }

    @GetMapping("/sales/series")
    public List<Map<String, Object>> series(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to, @RequestParam(defaultValue = "day") String granularity) {
        return analytics.series(range(range, from, to), granularity);
    }

    @GetMapping("/sales/breakdown")
    public List<Map<String, Object>> breakdown(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                               @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to, @RequestParam String by) {
        return analytics.breakdown(range(range, from, to), by);
    }

    @GetMapping("/sales/by")
    public List<Map<String, Object>> salesBy(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                             @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                             @RequestParam(defaultValue = "product") String group, @RequestParam(defaultValue = "revenue") String sort,
                                             @RequestParam(defaultValue = "desc") String dir, @RequestParam(defaultValue = "20") int limit) {
        return analytics.performance(range(range, from, to), group, sort, dir, limit);
    }

    @GetMapping("/products/{id}/trend")
    public List<Map<String, Object>> trend(@PathVariable String id, @RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                           @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to, @RequestParam(defaultValue = "month") String granularity) {
        return analytics.productTrend(id, range(range == null ? "all" : range, from, to), granularity);
    }

    @GetMapping("/orders")
    public Operations.Page orders(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                  @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                  @RequestParam(required = false) String q, @RequestParam(required = false) String status, @RequestParam(required = false) String kind,
                                  @RequestParam(required = false) String payType, @RequestParam(required = false) Long customer,
                                  @RequestParam(required = false) BigDecimal min, @RequestParam(required = false) BigDecimal max,
                                  @RequestParam(defaultValue = "date") String sort, @RequestParam(defaultValue = "desc") String dir,
                                  @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "25") int size) {
        return ops.orders(range(range, from, to), new Operations.OrderFilter(q, status, kind, payType, customer, min, max, sort, dir, page, size));
    }

    @GetMapping("/orders/{id}")
    public Map<String, Object> order(@PathVariable long id) { return ops.order(id); }

    @GetMapping("/products")
    public Operations.Page products(@RequestParam(required = false) String q, @RequestParam(required = false) Long department, @RequestParam(required = false) Long category,
                                    @RequestParam(required = false) String status, @RequestParam(required = false) String stock,
                                    @RequestParam(defaultValue = "revenue") String sort, @RequestParam(defaultValue = "desc") String dir,
                                    @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "25") int size) {
        return ops.products(q, department, category, status, stock, sort, dir, page, size);
    }

    @GetMapping("/products/filters")
    public Map<String, Object> productFilters() { return ops.productFilters(); }

    @GetMapping("/inventory")
    public Map<String, Object> inventory() { return ops.inventory(); }

    @GetMapping("/variants")
    public Map<String, Object> variants(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ops.variants(range(range, from, to));
    }

    @GetMapping("/payments/summary")
    public Map<String, Object> paymentSummary(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                              @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ops.paymentSummary(range(range, from, to));
    }

    @GetMapping("/payments")
    public Operations.Page payments(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                    @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                    @RequestParam(required = false) String type, @RequestParam(defaultValue = "date") String sort, @RequestParam(defaultValue = "desc") String dir,
                                    @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "25") int size) {
        return ops.payments(range(range, from, to), type, sort, dir, page, size);
    }

    @GetMapping("/returns")
    public Map<String, Object> returns(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                       @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ops.returns(range(range, from, to));
    }

    @GetMapping("/customers")
    public Map<String, Object> customers(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                         @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ops.customers(range(range, from, to));
    }

    @GetMapping("/sync/logs")
    public List<Map<String, Object>> syncLogs() {
        return jdbc.queryForList("select id, at, source, ok, invoices, lines, payments, products, message from sync_log order by id desc limit 100");
    }

    @GetMapping("/data/integrity")
    public List<Map<String, Object>> integrity() { return ops.integrity(); }
}
