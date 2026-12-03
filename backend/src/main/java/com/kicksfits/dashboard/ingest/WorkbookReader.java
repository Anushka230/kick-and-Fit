package com.kicksfits.dashboard.ingest;

import com.kicksfits.dashboard.ingest.Dataset.*;
import java.io.InputStream;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;
import org.dhatim.fastexcel.reader.Cell;
import org.dhatim.fastexcel.reader.CellType;
import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.dhatim.fastexcel.reader.Row;
import org.dhatim.fastexcel.reader.Sheet;

/** Reads the POS workbook by worksheet and column NAME (never by position) and validates required columns. */
public class WorkbookReader {

    public static class WorkbookException extends RuntimeException {
        public WorkbookException(String m) { super(m); }
    }

    static final Map<String, List<String>> REQUIRED = Map.of(
            "InvoiceMaster", List.of("InvoiceId", "StartDateTime", "InvoiceStatus", "SubTotal", "GrandTotal"),
            "InvoiceItems", List.of("InvoiceId", "LineNumber", "ItemId", "Quantity", "OriginalPrice"),
            "InvoicePayment", List.of("PaymentId", "InvoiceId", "PayType", "PayAmount", "CreateDate"),
            "tblItemMaster", List.of("ItemId", "ItemNameLine1"),
            "tblDepartment", List.of("DepartmentId", "DeptName"),
            "tblEntity", List.of("GID", "ItemType"));
    static final Set<String> MANDATORY_SHEETS = Set.of("InvoiceMaster", "InvoiceItems", "InvoicePayment");

    private static final DateTimeFormatter[] DATE_FORMATS = {
        DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss.SSS"), DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"),
        DateTimeFormatter.ofPattern("M/d/yyyy H:mm:ss"), DateTimeFormatter.ofPattern("M/d/yyyy H:mm"), DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss")};

    /** A row addressed by header name. */
    private static class Rec {
        final Row row; final Map<String, Integer> idx;
        Rec(Row row, Map<String, Integer> idx) { this.row = row; this.idx = idx; }

        Cell cell(String col) {
            Integer i = idx.get(col);
            if (i == null || i >= row.getCellCount()) return null;
            Cell c = row.getCell(i);
            if (c == null || c.getType() == CellType.EMPTY) return null;
            // the POS export writes missing values as the text NULL
            if (c.getType() == CellType.STRING && "NULL".equalsIgnoreCase(c.getText().trim())) return null;
            return c;
        }
        String str(String col) {
            Cell c = cell(col);
            if (c == null) return null;
            if (c.getType() == CellType.NUMBER) return new BigDecimal(c.getText()).stripTrailingZeros().toPlainString();
            String s = c.getText();
            return s == null || s.isBlank() ? null : s.trim();
        }
        BigDecimal num(String col) {
            Cell c = cell(col);
            if (c == null) return null;
            try { return new BigDecimal(c.getText().trim()); } catch (NumberFormatException e) { throw new IllegalArgumentException(col + " is not a number: '" + c.getText() + "'"); }
        }
        /** Money at 2 decimals: the xlsx holds binary doubles (e.g. 0.39999999999999997), so round to the cent. */
        BigDecimal money(String col) { BigDecimal n = num(col); return n == null ? null : n.setScale(2, java.math.RoundingMode.HALF_UP); }
        BigDecimal money4(String col) { BigDecimal n = num(col); return n == null ? null : n.setScale(4, java.math.RoundingMode.HALF_UP); }
        BigDecimal numOr0(String col) { BigDecimal n = num(col); return n == null ? BigDecimal.ZERO : n; }
        Integer intg(String col) { BigDecimal n = num(col); return n == null ? null : n.intValueExact(); }
        Long lng(String col) { BigDecimal n = num(col); return n == null ? null : n.longValueExact(); }
        LocalDateTime date(String col) {
            Cell c = cell(col);
            if (c == null) return null;
            if (c.getType() == CellType.NUMBER) return row.getCellAsDate(idx.get(col)).orElseThrow();
            String s = c.getText().trim();
            for (DateTimeFormatter f : DATE_FORMATS) {
                try { LocalDateTime t = LocalDateTime.parse(s, f); return t.getYear() < 1950 ? null : t; } catch (Exception ignored) { }
            }
            throw new IllegalArgumentException(col + " is not a date: '" + s + "'");
        }
        String raw(List<String> cols) {
            return cols.stream().map(k -> "\"" + k + "\":" + (cell(k) == null ? "null" : "\"" + cell(k).getText().replace("\\", "\\\\").replace("\"", "'") + "\"")).collect(Collectors.joining(",", "{", "}"));
        }
    }

    public record Result(Dataset data, Map<String, Integer> sheetRows, List<String> sheets) {}

    public static Result read(InputStream in) throws Exception {
        Dataset d = new Dataset();
        Map<String, Integer> rowCounts = new LinkedHashMap<>();
        try (ReadableWorkbook wb = new ReadableWorkbook(in)) {
            List<Sheet> sheets = wb.getSheets().toList();
            List<String> names = sheets.stream().map(Sheet::getName).toList();
            for (String m : MANDATORY_SHEETS) {
                if (!names.contains(m)) throw new WorkbookException("Worksheet '" + m + "' is missing. Found: " + names);
            }
            for (Sheet sh : sheets) {
                List<String> req = REQUIRED.get(sh.getName());
                if (req == null) continue;       // unknown worksheet: ignored, reported in the sheet list
                int[] n = {0};
                try (var rows = sh.openStream()) {
                    Map<String, Integer>[] header = new Map[1];
                    List<String> hdrNames = new ArrayList<>();
                    for (Iterator<Row> it = rows.iterator(); it.hasNext(); ) {
                        Row row = it.next();
                        if (header[0] == null) {
                            header[0] = new HashMap<>();
                            for (int i = 0; i < row.getCellCount(); i++) {
                                String h = row.getCellText(i);
                                if (h != null && !h.isBlank()) { header[0].put(h.trim(), i); hdrNames.add(h.trim()); }
                            }
                            List<String> missing = req.stream().filter(c -> !header[0].containsKey(c)).toList();
                            if (!missing.isEmpty()) throw new WorkbookException("Worksheet '" + sh.getName() + "' is missing column(s): " + missing);
                            continue;
                        }
                        n[0]++;
                        Rec r = new Rec(row, header[0]);
                        try {
                            switch (sh.getName()) {
                                case "InvoiceMaster" -> d.invoices.add(invoice(r));
                                case "InvoiceItems" -> d.lines.add(line(r));
                                case "InvoicePayment" -> d.payments.add(payment(r));
                                case "tblItemMaster" -> d.products.add(product(r));
                                case "tblDepartment" -> d.departments.add(new Department(r.lng("DepartmentId"), r.intg("StoreId"), r.str("DeptName"), r.str("DeptDesc"), r.intg("DisplayOrder")));
                                case "tblEntity" -> d.entities.add(new Entity(r.lng("GID"), r.str("ItemName"), r.str("Title"), r.str("Description"), r.intg("DisplayOrder"), r.str("ItemType"), r.lng("ParentGID")));
                                default -> { }
                            }
                        } catch (RuntimeException e) {
                            d.rejects.add(new Reject(sh.getName(), row.getRowNum(), e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage(), r.raw(hdrNames.stream().limit(8).toList())));
                        }
                    }
                }
                rowCounts.put(sh.getName(), n[0]);
            }
            return new Result(d, rowCounts, names);
        }
    }

    private static <T> T need(T v, String col) {
        if (v == null) throw new IllegalArgumentException(col + " is empty");
        return v;
    }

    private static Invoice invoice(Rec r) {
        String status = need(r.str("InvoiceStatus"), "InvoiceStatus").trim().toUpperCase();
        if (!status.equals("C") && !status.equals("O")) throw new IllegalArgumentException("Unknown InvoiceStatus '" + status + "'");
        BigDecimal tax = BigDecimal.ZERO;
        for (String t : List.of("Tax1", "Tax2", "Tax3", "Tax4", "CountyTax", "CityTax", "CityTax2", "CountyTax2")) tax = tax.add(r.numOr0(t));
        tax = tax.setScale(2, java.math.RoundingMode.HALF_UP);
        return new Invoice(need(r.lng("InvoiceId"), "InvoiceId"), r.intg("StoreId"), r.intg("TerminalId"), r.intg("UserId"), r.lng("CustomerId"),
                need(r.date("StartDateTime"), "StartDateTime"), status, need(r.money("SubTotal"), "SubTotal"), tax, need(r.money("GrandTotal"), "GrandTotal"),
                r.money("AmtTendered"), r.money("AmtChange"), r.money("BalanceAmount"), r.money("DiscountAmount"), r.str("OrderType"));
    }

    private static Line line(Rec r) {
        return new Line(need(r.lng("InvoiceId"), "InvoiceId"), need(r.intg("LineNumber"), "LineNumber"), need(r.str("ItemId"), "ItemId"),
                need(r.intg("Quantity"), "Quantity"), r.money4("CostPerItem"), r.money4("PricePerItem"), need(r.money4("OriginalPrice"), "OriginalPrice"),
                r.money("DiscountPerc"), r.money4("DisocuntAmt") == null ? BigDecimal.ZERO.setScale(4) : r.money4("DisocuntAmt"), r.money("TaxPerc1"));
    }

    private static Payment payment(Rec r) {
        String t = need(r.str("PayType"), "PayType").trim().toUpperCase();
        BigDecimal v = r.num("IsVoid");
        return new Payment(need(r.lng("PaymentId"), "PaymentId"), need(r.lng("InvoiceId"), "InvoiceId"), t, need(r.money("PayAmount"), "PayAmount"),
                r.money("AmtChange") == null ? BigDecimal.ZERO.setScale(2) : r.money("AmtChange"), need(r.date("CreateDate"), "CreateDate"), v != null && v.signum() != 0);
    }

    private static Long gid(Long v) { return v == null || v < 0 ? null : v; }

    private static Product product(Rec r) {
        BigDecimal disabled = r.num("Disabled");
        return new Product(need(r.str("ItemId"), "ItemId"), need(r.str("ItemNameLine1"), "ItemNameLine1"), r.money4("Cost"), r.money4("Price"),
                r.intg("InStockQty"), r.intg("ReorderLevel"), r.intg("ReorderQty"), r.lng("DepartmentId"), gid(r.lng("TypeGID")), gid(r.lng("SizeGID")),
                gid(r.lng("BrandGID")), r.lng("VendorId"), disabled != null && disabled.signum() != 0,
                r.str("BarCodeID"), r.date("LastUpdatedDate"));
    }
}
