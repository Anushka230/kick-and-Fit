package com.kicksfits.dashboard.ingest;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kicksfits.dashboard.ingest.Dataset.*;
import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.security.MessageDigest;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Runs a workbook import: validate, dedupe by file hash, upsert, record history and a source-vs-database reconciliation. */
@Service
public class ImportService {

    public record Outcome(long runId, String status, boolean duplicate, Map<String, Object> summary) {}

    private final JdbcTemplate jdbc;
    private final IngestService ingest;
    private final ObjectMapper json;

    public ImportService(JdbcTemplate jdbc, IngestService ingest, ObjectMapper json) {
        this.jdbc = jdbc;
        this.ingest = ingest;
        this.json = json;
    }

    private static String sha256(byte[] b) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));
    }

    public Outcome importWorkbook(String fileName, byte[] bytes, boolean force) throws Exception {
        String hash = sha256(bytes);
        if (!force) {
            List<Map<String, Object>> prev = jdbc.queryForList("select id, summary::text as s from import_run where file_sha256 = ? and status = 'SUCCEEDED' and source = 'excel'", hash);
            if (!prev.isEmpty()) {
                return new Outcome(((Number) prev.get(0).get("id")).longValue(), "SKIPPED", true,
                        Map.of("message", "This exact file was already imported (run " + prev.get(0).get("id") + "). Nothing was changed."));
            }
        }
        long runId = jdbc.queryForObject("insert into import_run(source, file_name, file_sha256, status) values ('excel', ?, ?, 'RUNNING') returning id", Long.class, fileName, hash);
        try {
            WorkbookReader.Result res = WorkbookReader.read(new ByteArrayInputStream(bytes));
            Dataset d = res.data();
            Map<String, Object> merged = ingest.ingest(d, "excel");
            Map<String, Object> summary = new LinkedHashMap<>();
            summary.put("sheetsFound", res.sheets());
            summary.put("sheetRowCounts", res.sheetRows());
            summary.put("merge", merged);
            summary.put("rejected", d.rejects.size());
            summary.put("reconciliation", reconcile(d));
            for (Reject r : d.rejects.stream().limit(500).toList()) {
                jdbc.update("insert into import_reject(run_id, sheet, row_num, reason, raw) values (?,?,?,?, cast(? as jsonb))", runId, r.sheet(), r.rowNum(), r.reason(), r.rawJson());
            }
            jdbc.update("update import_run set status='SUCCEEDED', finished_at=now(), summary=cast(? as jsonb) where id=?", json.writeValueAsString(summary), runId);
            return new Outcome(runId, "SUCCEEDED", false, summary);
        } catch (Exception e) {
            // the data transaction rolled back as a whole; only the history row remains
            jdbc.update("update import_run set status='FAILED', finished_at=now(), error=? where id=?", truncate(e.getMessage()), runId);
            throw e;
        }
    }

    private static String truncate(String s) { return s == null ? "failed" : s.length() > 500 ? s.substring(0, 500) : s; }

    /** Totals computed from the parsed workbook in Java, compared with the same rows read back from PostgreSQL. */
    Map<String, Object> reconcile(Dataset d) {
        Long[] invIds = d.invoices.stream().map(Invoice::invoiceId).toArray(Long[]::new);
        Long[] payIds = d.payments.stream().map(Payment::paymentId).toArray(Long[]::new);
        BigDecimal srcSub = d.invoices.stream().map(Invoice::subTotal).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal srcGrand = d.invoices.stream().map(Invoice::grandTotal).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal srcQty = BigDecimal.valueOf(d.lines.stream().filter(l -> invIds.length > 0).mapToLong(Line::quantity).sum());
        BigDecimal srcLine = d.lines.stream().map(l -> l.originalPrice().multiply(BigDecimal.valueOf(l.quantity())).subtract(l.discountAmt())).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal srcPay = d.payments.stream().map(Payment::payAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal srcChange = d.payments.stream().map(Payment::amtChange).reduce(BigDecimal.ZERO, BigDecimal::add);

        Map<String, Object> db = jdbc.queryForMap("select coalesce(sum(sub_total),0) sub, coalesce(sum(grand_total),0) grand, count(*) n from invoice where invoice_id = any(?)", (Object) invIds);
        Map<String, Object> dbl = jdbc.queryForMap("select coalesce(sum(quantity),0) qty, coalesce(sum(line_amount),0) amt, count(*) n from invoice_line where invoice_id = any(?)", (Object) invIds);
        Map<String, Object> dbp = jdbc.queryForMap("select coalesce(sum(pay_amount),0) amt, coalesce(sum(amt_change),0) chg, count(*) n from payment where payment_id = any(?)", (Object) payIds);

        List<Map<String, Object>> checks = new ArrayList<>();
        checks.add(check("Invoices", BigDecimal.valueOf(d.invoices.size()), dec(db.get("n"))));
        checks.add(check("Invoice sub-total sum", srcSub, dec(db.get("sub"))));
        checks.add(check("Invoice grand-total sum", srcGrand, dec(db.get("grand"))));
        long linesAccepted = d.lines.size() - d.rejects.stream().filter(r -> r.sheet().equals("InvoiceItems") && r.rowNum() == null).count();
        checks.add(check("Invoice lines", BigDecimal.valueOf(linesAccepted), dec(dbl.get("n"))));
        checks.add(check("Line quantity sum", srcQty, dec(dbl.get("qty"))));
        if (linesAccepted == d.lines.size()) checks.add(check("Line amount sum (qty x original price - discount)", srcLine, dec(dbl.get("amt"))));
        checks.add(check("Payments", BigDecimal.valueOf(d.payments.size()), dec(dbp.get("n"))));
        checks.add(check("Payment amount sum", srcPay, dec(dbp.get("amt"))));
        checks.add(check("Payment change sum", srcChange, dec(dbp.get("chg"))));
        boolean allOk = checks.stream().allMatch(c -> (Boolean) c.get("match"));
        return Map.of("allMatch", allOk, "checks", checks);
    }

    private static BigDecimal dec(Object o) { return new BigDecimal(String.valueOf(o)); }

    private static Map<String, Object> check(String name, BigDecimal source, BigDecimal database) {
        return Map.of("name", name, "source", source, "database", database, "match", source.compareTo(database) == 0);
    }
}
