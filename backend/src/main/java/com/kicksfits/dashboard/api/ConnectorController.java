package com.kicksfits.dashboard.api;

import com.kicksfits.dashboard.config.AppProps;
import com.kicksfits.dashboard.ingest.Dataset;
import com.kicksfits.dashboard.ingest.IngestService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Endpoint for a local POS connector. Authenticated with a shared key (X-Connector-Key), disabled when CONNECTOR_KEY is empty.
 * Batches are idempotent upserts keyed on the POS identifiers, so a connector can safely retry or resend.
 */
@RestController
@RequestMapping("/api/connector")
public class ConnectorController {
    public record Batch(List<Dataset.Product> products, List<Dataset.Invoice> invoices, List<Dataset.Line> lines, List<Dataset.Payment> payments) {}

    private static final int MAX = 5000;
    private final AppProps props;
    private final IngestService ingest;
    private final JdbcTemplate jdbc;

    public ConnectorController(AppProps props, IngestService ingest, JdbcTemplate jdbc) {
        this.props = props;
        this.ingest = ingest;
        this.jdbc = jdbc;
    }

    private void auth(String key) {
        String expected = props.connectorKey();
        if (expected == null || expected.length() < 24) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "The POS connector is not enabled on this server.");
        boolean ok = key != null && MessageDigest.isEqual(key.getBytes(StandardCharsets.UTF_8), expected.getBytes(StandardCharsets.UTF_8));
        if (!ok) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid connector key.");
    }

    private static <T> List<T> nn(List<T> l) { return l == null ? List.of() : l; }

    @PostMapping("/batch")
    public Map<String, Object> batch(@RequestHeader(value = "X-Connector-Key", required = false) String key, @RequestBody Batch b) {
        auth(key);
        var d = new Dataset();
        d.products.addAll(nn(b.products())); d.invoices.addAll(nn(b.invoices())); d.lines.addAll(nn(b.lines())); d.payments.addAll(nn(b.payments()));
        if (d.products.size() > MAX || d.invoices.size() > MAX || d.lines.size() > MAX * 4 || d.payments.size() > MAX * 2)
            throw new ApiExceptionHandler.BadRequest("Batch too large: send at most " + MAX + " invoices per call.");
        for (var i : d.invoices) if (!"C".equals(i.status()) && !"O".equals(i.status())) throw new ApiExceptionHandler.BadRequest("Invoice " + i.invoiceId() + ": status must be C or O.");
        try {
            var res = ingest.ingest(d, "connector");
            jdbc.update("insert into sync_log(source, ok, invoices, lines, payments, products, message) values ('connector', true, ?, ?, ?, ?, ?)",
                    d.invoices.size(), d.lines.size(), d.payments.size(), d.products.size(), "ok");
            return Map.of("ok", true, "result", res);
        } catch (RuntimeException e) {
            jdbc.update("insert into sync_log(source, ok, invoices, lines, payments, products, message) values ('connector', false, ?, ?, ?, ?, ?)",
                    d.invoices.size(), d.lines.size(), d.payments.size(), d.products.size(), "rejected: " + (e.getMessage() == null ? "error" : e.getMessage().substring(0, Math.min(200, e.getMessage().length()))));
            throw new ApiExceptionHandler.BadRequest("Batch rejected and rolled back; resend after fixing the data.");
        }
    }

    /** Where the connector should resume from. */
    @GetMapping("/watermark")
    public Map<String, Object> watermark(@RequestHeader(value = "X-Connector-Key", required = false) String key) {
        auth(key);
        return jdbc.queryForMap("select (select max(invoice_id) from invoice) max_invoice_id, (select max(started_at) from invoice) max_started_at, (select max(payment_id) from payment) max_payment_id");
    }
}
