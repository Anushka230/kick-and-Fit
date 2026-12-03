package com.kicksfits.dashboard.api;

import com.kicksfits.dashboard.config.AppProps;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Interactive drill-down reporting. Owner-only (see SecurityConfig: /api/** requires the OWNER role). Single-store application. */
@RestController
@RequestMapping("/api/drill")
public class DrillController {
    private final Drill drill;
    private final ZoneId zone;

    public DrillController(Drill drill, AppProps props) {
        this.drill = drill;
        this.zone = ZoneId.of(props.timezone());
    }

    private Drill.Scope scope(String range, LocalDate from, LocalDate to, String department, String category, String product) {
        return new Drill.Scope(Range.resolve(range, from, to, zone), clean(department), clean(category), clean(product));
    }

    private static String clean(String v) {
        if (v == null || v.isBlank()) return null;
        if (v.length() > 64) throw new ApiExceptionHandler.BadRequest("Filter value too long.");
        return v.trim();
    }

    @GetMapping("/summary")
    public Map<String, Object> summary(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                       @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                       @RequestParam(required = false) String department, @RequestParam(required = false) String category, @RequestParam(required = false) String product,
                                       @RequestParam(defaultValue = "day") String grain) {
        return drill.summary(scope(range, from, to, department, category, product), grain);
    }

    @GetMapping("/breakdown")
    public Map<String, Object> breakdown(@RequestParam String level, @RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                         @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                         @RequestParam(required = false) String department, @RequestParam(required = false) String category, @RequestParam(required = false) String product,
                                         @RequestParam(required = false) String q, @RequestParam(defaultValue = "revenue") String sort, @RequestParam(defaultValue = "desc") String dir) {
        return drill.breakdown(scope(range, from, to, department, category, product), level, q, sort, dir);
    }

    @GetMapping("/transactions")
    public Drill.Page transactions(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                   @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                   @RequestParam(required = false) String department, @RequestParam(required = false) String category, @RequestParam(required = false) String product,
                                   @RequestParam(required = false) String q, @RequestParam(required = false) String kind,
                                   @RequestParam(defaultValue = "date") String sort, @RequestParam(defaultValue = "desc") String dir,
                                   @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "25") int size) {
        return drill.transactions(scope(range, from, to, department, category, product), q, kind, sort, dir, page, size);
    }

    /** CSV (opens in Excel). Capped at Drill.EXPORT_MAX rows; spreadsheet formulas in text are neutralised. */
    @GetMapping("/transactions/export")
    public ResponseEntity<byte[]> export(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                         @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                         @RequestParam(required = false) String department, @RequestParam(required = false) String category, @RequestParam(required = false) String product,
                                         @RequestParam(required = false) String q, @RequestParam(required = false) String kind) {
        List<Map<String, Object>> rows = drill.exportTransactions(scope(range, from, to, department, category, product), q, kind);
        String[] cols = {"invoice_id", "line_number", "started_at", "sku", "product", "department", "category", "quantity", "unit_price", "discount", "amount", "kind", "payment_methods"};
        var sb = new StringBuilder("﻿").append(String.join(",", cols)).append("\r\n");
        for (var r : rows) {
            for (int i = 0; i < cols.length; i++) { if (i > 0) sb.append(','); sb.append(csv(r.get(cols[i]))); }
            sb.append("\r\n");
        }
        return ResponseEntity.ok().contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"kicks-and-fits-transactions.csv\"")
                .header("X-Row-Limit", String.valueOf(Drill.EXPORT_MAX)).body(sb.toString().getBytes(StandardCharsets.UTF_8));
    }

    public static String csv(Object v) {
        if (v == null) return "";
        String s = String.valueOf(v);
        if (!(v instanceof Number) && !s.isEmpty() && "=+-@\t\r".indexOf(s.charAt(0)) >= 0) s = "'" + s;
        return '"' + s.replace("\"", "\"\"") + '"';
    }

    @GetMapping("/inventory")
    public Map<String, Object> inventory(@RequestParam(defaultValue = "department") String level, @RequestParam(required = false) String department,
                                         @RequestParam(required = false) String category, @RequestParam(required = false) String product) {
        return drill.inventory(new Drill.Scope(Range.resolve("all", null, null, zone), clean(department), clean(category), clean(product)), level);
    }

    @GetMapping("/movement")
    public Map<String, Object> movement(@RequestParam(required = false) String range, @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                        @RequestParam(required = false) String department, @RequestParam(required = false) String category, @RequestParam(required = false) String product,
                                        @RequestParam(defaultValue = "month") String grain) {
        return drill.movement(scope(range, from, to, department, category, product), grain);
    }
}
