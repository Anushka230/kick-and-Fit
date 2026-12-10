package com.kicksfits.dashboard.catalog;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.regex.Pattern;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.dhatim.fastexcel.reader.Cell;
import org.dhatim.fastexcel.reader.CellType;
import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.dhatim.fastexcel.reader.Row;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Catalogue import from an Excel sheet (product records) and an optional invoice PDF (evidence only).
 * Two steps: {@link #preview} parses and validates without saving anything; {@link #commit} re-validates the rows the owner
 * confirmed and creates DRAFT products in one transaction. Nothing is merged or overwritten: a row that collides with an existing
 * SKU, barcode or Product ID is an error, never an update. Imports touch only catalog_* tables (never sales, payments or stock).
 */
@Service
public class CatalogImportService {
    public static final long MAX_BYTES = 10L * 1024 * 1024;
    static final int MAX_ROWS = 2000;
    static final List<String> FIELDS = List.of("name", "productCode", "sku", "barcode", "brand", "category", "size", "color", "material", "style", "gender",
            "mrp", "sellingPrice", "purchasePrice", "description");
    private static final Map<String, List<String>> ALIASES = Map.ofEntries(
            Map.entry("name", List.of("name", "product name", "product", "item name", "title", "description of goods")),
            Map.entry("productCode", List.of("product id", "product code", "style code", "article", "article no", "model", "model no")),
            Map.entry("sku", List.of("sku", "variant sku", "item code", "item sku")),
            Map.entry("barcode", List.of("barcode", "ean", "upc", "gtin", "bar code")),
            Map.entry("brand", List.of("brand", "make")),
            Map.entry("category", List.of("category", "department", "type", "product type")),
            Map.entry("size", List.of("size", "sizes")),
            Map.entry("color", List.of("colour", "color")),
            Map.entry("material", List.of("material", "fabric")),
            Map.entry("style", List.of("style", "fit")),
            Map.entry("gender", List.of("gender", "sex", "for")),
            Map.entry("mrp", List.of("mrp", "list price", "maximum retail price")),
            Map.entry("sellingPrice", List.of("selling price", "price", "sale price", "sp", "rate")),
            Map.entry("purchasePrice", List.of("cost price", "cost", "purchase price", "buy price")),
            Map.entry("description", List.of("description", "details", "notes")));
    private static final Pattern NUM = Pattern.compile("[^0-9.\\-]");
    private static final Pattern INVOICE_LINE = Pattern.compile("^\\s*([A-Za-z0-9][A-Za-z0-9\\-_/.]{3,})\\s+.*\\d+[.,]\\d{2}\\s*$");

    private final NamedParameterJdbcTemplate db;
    private final CatalogService catalog;
    private final ObjectMapper json;
    private final AiService ai;

    public CatalogImportService(NamedParameterJdbcTemplate db, CatalogService catalog, ObjectMapper json, AiService ai) { this.db = db; this.catalog = catalog; this.json = json; this.ai = ai; }

    private static ResponseStatusException bad(String m) { return new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }

    // ------------------------------------------------------------------ files
    public static void checkFile(String kind, String name, byte[] b) {
        if (b == null || b.length == 0) throw bad("The " + kind + " file is empty.");
        if (b.length > MAX_BYTES) throw bad("The " + kind + " file is too large (max 10 MB).");
        String n = name == null ? "" : name.toLowerCase();
        boolean ok = kind.equals("Excel") ? n.endsWith(".xlsx") && b.length > 3 && b[0] == 'P' && b[1] == 'K'
                : n.endsWith(".pdf") && b.length > 4 && new String(b, 0, 5, StandardCharsets.ISO_8859_1).startsWith("%PDF");
        if (!ok) throw bad(kind.equals("Excel") ? "The product sheet must be an .xlsx workbook." : "The invoice must be a PDF file.");
    }

    static String sha(byte[]... parts) {
        try {
            var md = MessageDigest.getInstance("SHA-256");
            for (var p : parts) md.update(p);
            return HexFormat.of().formatHex(md.digest());
        } catch (Exception e) { throw new IllegalStateException(e); }
    }

    // ------------------------------------------------------------------ Excel parsing
    static String key(String header) { return header == null ? "" : header.toLowerCase().replaceAll("[^a-z0-9 ]", " ").replaceAll("\\s+", " ").trim(); }

    static String cellText(Cell c) {
        if (c == null || c.getType() == CellType.EMPTY) return "";
        String t = c.getText();
        if (t == null) return "";
        if (c.getType() == CellType.NUMBER) { try { return new BigDecimal(t).stripTrailingZeros().toPlainString(); } catch (NumberFormatException e) { return t.trim(); } }
        return t.trim();
    }

    /** Returns rows as field maps (blank cells omitted) with their Excel row number, plus headers that were not recognised. */
    List<Map<String, Object>> parseExcel(byte[] data, List<String> unknown, List<String> matched) {
        var out = new ArrayList<Map<String, Object>>();
        try (var wb = new ReadableWorkbook(new ByteArrayInputStream(data))) {
            var sheet = wb.getFirstSheet();
            Map<Integer, String> cols = null;
            int headerRow = 0;
            for (Row r : (Iterable<Row>) sheet.openStream()::iterator) {
                if (cols == null) {
                    if (r.getRowNum() > 15) throw bad("No header row found. The first rows must contain column titles such as Name, SKU, Selling price.");
                    var c = new LinkedHashMap<Integer, String>(); var un = new ArrayList<String>();
                    for (int i = 0; i < r.getCellCount(); i++) {
                        String k = key(cellText(r.getCell(i))); if (k.isEmpty()) continue;
                        String f = ALIASES.entrySet().stream().filter(e -> e.getValue().contains(k)).map(Map.Entry::getKey).findFirst().orElse(null);
                        if (f != null && !c.containsValue(f)) c.put(i, f); else un.add(cellText(r.getCell(i)));
                    }
                    if (c.size() >= 2 && c.containsValue("name")) { cols = c; headerRow = r.getRowNum(); unknown.addAll(un); matched.addAll(c.values()); }
                    continue;
                }
                var f = new LinkedHashMap<String, String>();
                for (var e : cols.entrySet()) { String v = cellText(r.getCell(e.getKey())); if (!v.isEmpty()) f.put(e.getValue(), v); }
                if (f.isEmpty()) continue;
                if (out.size() >= MAX_ROWS) throw bad("Too many rows (max " + MAX_ROWS + " per import). Split the file.");
                var row = new LinkedHashMap<String, Object>(); row.put("row", r.getRowNum()); row.put("fields", f); out.add(row);
            }
            if (cols == null) throw bad("No header row found. The first rows must contain a Name column and at least one more recognised column (SKU, Barcode, Selling price...).");
        } catch (IOException | RuntimeException e) {
            if (e instanceof ResponseStatusException r) throw r;
            throw bad("That Excel file could not be read. Save it as a normal .xlsx workbook and try again.");
        }
        return out;
    }

    // ------------------------------------------------------------------ PDF evidence (extracted text is never treated as confirmed)
    private static String str(Object o) { return o == null ? "" : o.toString(); }

    /** Renders the first pages of a PDF to PNG so a vision model can read a scan. */
    static List<byte[]> renderPages(byte[] data, int max) {
        try (PDDocument d = Loader.loadPDF(data)) {
            var r = new org.apache.pdfbox.rendering.PDFRenderer(d); var out = new ArrayList<byte[]>();
            for (int i = 0; i < Math.min(max, d.getNumberOfPages()); i++) {
                var img = r.renderImageWithDPI(i, 130);
                var bo = new java.io.ByteArrayOutputStream(); javax.imageio.ImageIO.write(img, "png", bo); out.add(bo.toByteArray());
            }
            return out;
        } catch (IOException | RuntimeException e) { throw new IllegalStateException("the pages could not be rendered."); }
    }

    String pdfText(byte[] data) {
        try (PDDocument d = Loader.loadPDF(data)) {
            if (d.getNumberOfPages() > 50) throw bad("The invoice has too many pages (max 50).");
            return new PDFTextStripper().getText(d);
        } catch (IOException e) { throw bad("That PDF could not be read. It may be encrypted or damaged."); }
    }

    // ------------------------------------------------------------------ validation (shared by preview and commit)
    static BigDecimal parseMoney(String s) {
        if (s == null || s.isBlank()) return null;
        try { return new BigDecimal(NUM.matcher(s).replaceAll("")); } catch (NumberFormatException e) { return null; }
    }

    private Map<String, Long> names(String table) {
        var m = new HashMap<String, Long>();
        db.getJdbcOperations().query("select id, lower(name) from " + table, rs -> { m.putIfAbsent(rs.getString(2), rs.getLong(1)); });
        return m;
    }

    /** Annotates each row with errors / warnings (field -> message). Does not change the fields. */
    @SuppressWarnings("unchecked")
    List<Map<String, Object>> validate(List<Map<String, Object>> rows) {
        var brands = names("catalog_brand"); var cats = names("catalog_category");
        var skus = new HashSet<String>(); var codes = new HashSet<String>(); var prodCodes = new HashSet<String>();
        db.getJdbcOperations().query("select lower(sku), barcode from catalog_variant", rs -> { skus.add(rs.getString(1)); if (rs.getString(2) != null) codes.add(rs.getString(2)); });
        db.getJdbcOperations().query("select lower(product_code) from catalog_product where product_code is not null", rs -> { prodCodes.add(rs.getString(1)); });
        var seenSku = new HashMap<String, Integer>(); var seenBar = new HashMap<String, Integer>(); var seenCombo = new HashMap<String, Integer>();
        var out = new ArrayList<Map<String, Object>>();
        for (var r : rows) {
            var f = (Map<String, String>) r.get("fields");
            var err = new LinkedHashMap<String, String>(); var warn = new LinkedHashMap<String, String>();
            int n = ((Number) r.get("row")).intValue();
            String name = trim(f.get("name")), sku = trim(f.get("sku")), bc = trim(f.get("barcode"));
            if (name == null) err.put("name", "Product name is required."); else if (name.length() > 200) err.put("name", "Name is too long (max 200).");
            if (sku == null) err.put("sku", "SKU is required.");
            else if (sku.length() > 80) err.put("sku", "SKU is too long (max 80).");
            else if (skus.contains(sku.toLowerCase())) err.put("sku", "This SKU already exists in the catalogue. Imports never overwrite existing products.");
            else if (seenSku.putIfAbsent(sku.toLowerCase(), n) != null) err.put("sku", "Duplicate SKU in this file (also on row " + seenSku.get(sku.toLowerCase()) + ").");
            if (bc != null) {
                if (codes.contains(bc)) err.put("barcode", "This barcode already exists in the catalogue.");
                else if (seenBar.putIfAbsent(bc, n) != null) err.put("barcode", "Duplicate barcode in this file (also on row " + seenBar.get(bc) + ").");
            } else warn.put("barcode", "No barcode.");
            String pc = trim(f.get("productCode"));
            if (pc != null && prodCodes.contains(pc.toLowerCase())) err.put("productCode", "This Product ID already exists. Imports never merge into existing products.");
            var sp = parseMoney(f.get("sellingPrice")); var mrp = parseMoney(f.get("mrp")); var cost = parseMoney(f.get("purchasePrice"));
            if (f.get("sellingPrice") == null) err.put("sellingPrice", "Selling price is required. Prices are never guessed.");
            else if (sp == null || sp.signum() < 0) err.put("sellingPrice", "Selling price must be a number of 0 or more.");
            if (f.get("mrp") != null && (mrp == null || mrp.signum() < 0)) err.put("mrp", "MRP must be a number of 0 or more.");
            if (sp != null && mrp != null && sp.compareTo(mrp) > 0) err.put("sellingPrice", "Selling price is above MRP.");
            if (f.get("purchasePrice") != null && (cost == null || cost.signum() < 0)) err.put("purchasePrice", "Cost price must be a number of 0 or more.");
            else if (cost != null && sp != null && cost.compareTo(sp) > 0) warn.put("purchasePrice", "Cost is above the selling price.");
            String g = trim(f.get("gender"));
            if (g != null && !CatalogService.GENDERS.contains(g.toLowerCase())) err.put("gender", "Gender must be men, women, unisex or kids.");
            String brand = trim(f.get("brand")), cat = trim(f.get("category"));
            if (brand != null && !brands.containsKey(brand.toLowerCase())) warn.put("brand", "Brand \"" + brand + "\" is not set up. It will be left empty. Add it under Brands first to keep it.");
            if (cat != null && !cats.containsKey(cat.toLowerCase())) warn.put("category", "Category \"" + cat + "\" is not set up. It will be left empty.");
            if (brand == null) warn.put("brand", "No brand.");
            if (cat == null) warn.put("category", "No category.");
            if (name != null) {
                String combo = groupKey(f) + "|" + low(f.get("color")) + "|" + low(f.get("size")) + "|" + low(f.get("material")) + "|" + low(f.get("style"));
                if (seenCombo.putIfAbsent(combo, n) != null) err.put("size", "Same colour/size already on row " + seenCombo.get(combo) + " for this product.");
            }
            var o = new LinkedHashMap<String, Object>(r); o.put("errors", err); o.put("warnings", warn); out.add(o);
        }
        return out;
    }

    private static String trim(String s) { return s == null || s.isBlank() ? null : s.trim(); }
    private static String low(String s) { return s == null ? "" : s.trim().toLowerCase(); }
    static String groupKey(Map<String, String> f) {
        String pc = trim(f.get("productCode"));
        return pc != null ? "code:" + pc.toLowerCase() : "name:" + low(f.get("name")) + "|" + low(f.get("brand"));
    }

    // ------------------------------------------------------------------ preview
    @SuppressWarnings("unchecked")
    public Map<String, Object> preview(String excelName, byte[] excel, String pdfName, byte[] pdf) {
        checkFile("Excel", excelName, excel);
        if (pdf != null && pdf.length > 0) checkFile("PDF", pdfName, pdf); else pdf = null;
        var unknown = new ArrayList<String>(); var matched = new ArrayList<String>();
        var rows = validate(parseExcel(excel, unknown, matched));
        if (rows.isEmpty()) throw bad("The sheet has a header row but no product rows.");
        var res = new LinkedHashMap<String, Object>();
        res.put("fileHash", sha(excel, pdf == null ? new byte[0] : pdf));
        res.put("excelName", excelName); res.put("pdfName", pdf == null ? null : pdfName);
        res.put("matchedColumns", matched); res.put("ignoredColumns", unknown);
        if (pdf != null) {
            String text = pdfText(pdf);
            String lt = text.toLowerCase();
            List<String> ocrLines = null;
            if (text.isBlank()) {
                if (!ai.canReadInvoices()) {
                    // a scanned/photographed invoice has no text layer and no AI key is set: say so instead of reporting every row as "not found"
                    res.put("invoiceWarning", "This PDF has no readable text (it looks scanned) and AI reading is not configured (set GEMINI_API_KEY or ANTHROPIC_API_KEY). Rows cannot be cross-checked against it.");
                    res.put("rows", rows); res.put("summary", summary(rows)); return res;
                }
                var lines = new ArrayList<String>();
                try {
                    for (byte[] png : renderPages(pdf, 5)) for (var l : ai.readInvoicePage(png))
                        lines.add(String.join(" ", Arrays.asList(str(l.get("code")), str(l.get("description")), l.get("quantity") == null ? "" : "x" + l.get("quantity"), l.get("unitPrice") == null ? "" : String.valueOf(l.get("unitPrice")))).replaceAll("\\s+", " ").trim());
                } catch (RuntimeException e) {
                    res.put("invoiceWarning", "The scanned invoice could not be read: " + e.getMessage() + " Rows cannot be cross-checked against it.");
                    res.put("rows", rows); res.put("summary", summary(rows)); return res;
                }
                text = String.join("\n", lines); lt = text.toLowerCase(); ocrLines = lines;
                res.put("invoiceSource", "ai_ocr");
                res.put("invoiceWarning", "This invoice is a scan. Its text was read by an AI service (the page images were sent to it), so it can contain mistakes. Treat \"found\" as a hint only.");
            }
            for (var r : rows) {
                var f = (Map<String, String>) r.get("fields");
                String sku = trim(f.get("sku")), bc = trim(f.get("barcode"));
                boolean hit = (sku != null && lt.contains(sku.toLowerCase())) || (bc != null && lt.contains(bc));
                r.put("invoice", hit ? "found" : "not_found");
            }
            var known = new HashSet<String>();
            for (var r : rows) { var f = (Map<String, String>) r.get("fields"); if (f.get("sku") != null) known.add(f.get("sku").toLowerCase()); if (f.get("barcode") != null) known.add(f.get("barcode")); }
            var extra = new ArrayList<String>();
            for (String line : ocrLines != null ? ocrLines : Arrays.asList(text.split("\\R"))) {
                if (extra.size() >= 100) break;
                String code;
                if (ocrLines != null) { code = line.isBlank() ? "" : line.split(" ")[0]; if (code.isEmpty()) continue; }
                else { var m = INVOICE_LINE.matcher(line); if (!m.matches()) continue; code = m.group(1); }
                if (!known.contains(code.toLowerCase()) && !known.contains(code)) extra.add(line.trim());
            }
            res.put("invoiceLinesNotInExcel", extra);
            res.put("invoiceNote", "Invoice data is extracted text and is NOT confirmed. It is only used to check which of your Excel rows appear on the invoice.");
        }
        res.put("rows", rows);
        res.put("summary", summary(rows));
        return res;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> summary(List<Map<String, Object>> rows) {
        int bad = 0, warn = 0;
        for (var r : rows) { if (!((Map<?, ?>) r.get("errors")).isEmpty()) bad++; else if (!((Map<?, ?>) r.get("warnings")).isEmpty()) warn++; }
        return Map.of("rows", rows.size(), "withErrors", bad, "withWarningsOnly", warn, "ready", rows.size() - bad);
    }

    /** Keeps only known fields and trims values: the client is never trusted to send clean rows. */
    static List<Map<String, Object>> sanitize(List<Map<String, Object>> raw) {
        if (raw.size() > MAX_ROWS) throw bad("Too many rows.");
        var rows = new ArrayList<Map<String, Object>>();
        for (var r : raw) {
            if (!(r.get("fields") instanceof Map<?, ?> fm) || !(r.get("row") instanceof Number)) throw bad("Invalid row.");
            var f = new LinkedHashMap<String, String>();
            fm.forEach((k, v) -> { if (FIELDS.contains(String.valueOf(k)) && v != null && !v.toString().isBlank()) f.put(k.toString(), v.toString().trim()); });
            var row = new LinkedHashMap<String, Object>(); row.put("row", r.get("row")); row.put("fields", f); rows.add(row);
        }
        return rows;
    }

    /** Re-checks rows after the owner edited them in the preview. Saves nothing. */
    @SuppressWarnings("unchecked")
    public Map<String, Object> revalidate(Map<String, Object> in) {
        var rows = validate(sanitize((List<Map<String, Object>>) in.getOrDefault("rows", List.of())));
        return Map.of("rows", rows, "summary", summary(rows));
    }

    // ------------------------------------------------------------------ commit
    /** Creates DRAFT products from the rows the owner confirmed. All or nothing. */
    @Transactional
    @SuppressWarnings("unchecked")
    public Map<String, Object> commit(Map<String, Object> in, String user) {
        if (!Boolean.TRUE.equals(in.get("confirmed"))) throw bad("Confirm the import before saving.");
        var raw = (List<Map<String, Object>>) in.getOrDefault("rows", List.of());
        if (raw.isEmpty()) throw bad("No rows selected.");
        if (raw.size() > MAX_ROWS) throw bad("Too many rows.");
        var rows = sanitize(raw);
        var checked = validate(rows);
        var failing = checked.stream().filter(r -> !((Map<?, ?>) r.get("errors")).isEmpty()).toList();
        if (!failing.isEmpty()) {
            var ex = new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, failing.size() + " selected row(s) still have errors (rows " + failing.stream().limit(10).map(r -> String.valueOf(r.get("row"))).collect(java.util.stream.Collectors.joining(", ")) + "). Fix or deselect them.");
            throw ex;
        }
        var brands = names("catalog_brand"); var cats = names("catalog_category");
        var groups = new LinkedHashMap<String, List<Map<String, String>>>();
        for (var r : checked) { var f = (Map<String, String>) r.get("fields"); groups.computeIfAbsent(groupKey(f), k -> new ArrayList<>()).add(f); }
        int variants = 0;
        String hash = sha(String.valueOf(in.get("fileHash")).getBytes(StandardCharsets.UTF_8),
                checked.stream().map(r -> String.valueOf(r.get("row"))).sorted().reduce("", String::concat).getBytes(StandardCharsets.UTF_8));
        try {
            db.update("insert into catalog_import_batch(file_hash, excel_name, pdf_name, username) values (:h,:e,:p,:u)",
                    new MapSqlParameterSource("h", hash).addValue("e", str(in.get("excelName"), 200)).addValue("p", str(in.get("pdfName"), 200)).addValue("u", user));
        } catch (DuplicateKeyException e) { throw new ResponseStatusException(HttpStatus.CONFLICT, "These files with this selection of rows were already imported."); }
        var created = new ArrayList<Long>();
        for (var g : groups.values()) {
            var first = g.get(0);
            var p = new LinkedHashMap<String, Object>();
            p.put("name", first.get("name")); p.put("description", first.get("description")); p.put("productCode", first.get("productCode"));
            p.put("gender", first.get("gender") == null ? null : first.get("gender").toLowerCase());
            if (first.get("brand") != null) p.put("brandId", brands.get(first.get("brand").toLowerCase()));
            if (first.get("category") != null) p.put("categoryId", cats.get(first.get("category").toLowerCase()));
            var sp = g.stream().map(f -> parseMoney(f.get("sellingPrice"))).min(BigDecimal::compareTo).orElseThrow();
            p.put("sellingPrice", sp);
            var mrp = g.stream().map(f -> parseMoney(f.get("mrp"))).filter(Objects::nonNull).max(BigDecimal::compareTo).orElse(null);
            if (mrp != null) p.put("mrp", mrp);
            var cost = g.stream().map(f -> parseMoney(f.get("purchasePrice"))).filter(Objects::nonNull).max(BigDecimal::compareTo).orElse(null);
            if (cost != null) p.put("purchasePrice", cost);
            p.put("status", "draft");
            var vs = new ArrayList<Map<String, Object>>();
            for (var f : g) {
                var v = new LinkedHashMap<String, Object>();
                v.put("sku", f.get("sku")); v.put("barcode", f.get("barcode")); v.put("color", f.get("color")); v.put("size", f.get("size")); v.put("material", f.get("material")); v.put("style", f.get("style"));
                var vp = parseMoney(f.get("sellingPrice"));
                if (vp.compareTo(sp) != 0) v.put("price", vp);   // only when this variant differs from the product price
                vs.add(v);
            }
            p.put("variants", vs); variants += vs.size();
            // product-level price must not exceed MRP when variants differ: use lowest selling price and highest MRP (validated per row above)
            var made = catalog.createProduct(p, user);
            created.add(((Number) made.get("id")).longValue());
        }
        db.update("update catalog_import_batch set products = :p, variants = :v where file_hash = :h", new MapSqlParameterSource("p", created.size()).addValue("v", variants).addValue("h", hash));
        catalog.audit(user, "import", null, "catalog_import", Map.of("products", created.size(), "variants", variants, "excel", String.valueOf(in.get("excelName")), "productIds", created));
        return Map.of("products", created.size(), "variants", variants, "productIds", created, "status", "draft");
    }

    private static String str(Object o, int max) { if (o == null) return null; String s = o.toString(); return s.length() > max ? s.substring(0, max) : s; }
}
