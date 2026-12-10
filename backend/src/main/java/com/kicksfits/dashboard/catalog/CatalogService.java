package com.kicksfits.dashboard.catalog;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.util.*;
import java.util.regex.Pattern;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Product catalogue (product master). It is separate from the POS tables: nothing here creates a sale or stock.
 * JSON uses camelCase keys; every list is paged or bounded.
 */
@Service
public class CatalogService {
    private final NamedParameterJdbcTemplate db;
    private final ObjectMapper json;

    public CatalogService(NamedParameterJdbcTemplate db, ObjectMapper json) { this.db = db; this.json = json; }

    static ResponseStatusException bad(String m) { return new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
    static ResponseStatusException conflict(String m) { return new ResponseStatusException(HttpStatus.CONFLICT, m); }
    static ResponseStatusException notFound(String m) { return new ResponseStatusException(HttpStatus.NOT_FOUND, m); }

    public static final Set<String> STATUSES = Set.of("draft", "pending_review", "active", "archived");
    static final Set<String> GENDERS = Set.of("men", "women", "unisex", "kids");
    static final Pattern CURRENCY = Pattern.compile("^[A-Za-z]{3}$");

    // ------------------------------------------------------------------ audit
    void audit(String user, String entity, Long id, String action, Map<String, ?> changes) {
        try {
            db.update("insert into catalog_audit(username, entity, entity_id, action, changes) values (:u, :e, :i, :a, cast(:c as jsonb))",
                    new MapSqlParameterSource("u", user).addValue("e", entity).addValue("i", id).addValue("a", action).addValue("c", json.writeValueAsString(changes)));
        } catch (JsonProcessingException e) { throw new IllegalStateException(e); }
    }

    // ------------------------------------------------------------------ reference data
    private static final Map<String, String> REF = Map.of("brands", "catalog_brand", "categories", "catalog_category", "suppliers", "catalog_supplier");

    public List<Map<String, Object>> refList(String kind) {
        return switch (kind) {
            case "brands" -> db.queryForList("select id, name from catalog_brand order by lower(name)", Map.of());
            case "categories" -> db.queryForList("select id, name, parent_id as \"parentId\" from catalog_category order by lower(name)", Map.of());
            case "suppliers" -> db.queryForList("select id, name, contact, email, phone from catalog_supplier order by lower(name)", Map.of());
            default -> throw notFound("Unknown list.");
        };
    }

    @Transactional
    public Map<String, Object> refCreate(String kind, Map<String, Object> in, String user) {
        String name = text(in, "name", 160, true);
        try {
            long id = switch (kind) {
                case "brands" -> insertId("insert into catalog_brand(name) values (:n) returning id", new MapSqlParameterSource("n", name));
                case "categories" -> {
                    Long parent = id(in, "parentId");
                    if (parent != null && db.queryForObject("select count(*) from catalog_category where id=:p and parent_id is null", Map.of("p", parent), Integer.class) == 0)
                        throw bad("Parent must be an existing top-level category.");
                    yield insertId("insert into catalog_category(name, parent_id) values (:n, :p) returning id", new MapSqlParameterSource("n", name).addValue("p", parent));
                }
                case "suppliers" -> insertId("insert into catalog_supplier(name, contact, email, phone) values (:n,:c,:e,:p) returning id", new MapSqlParameterSource("n", name)
                        .addValue("c", text(in, "contact", 160, false)).addValue("e", text(in, "email", 200, false)).addValue("p", text(in, "phone", 40, false)));
                default -> throw notFound("Unknown list.");
            };
            audit(user, kind, id, "create", Map.of("name", name));
            return refList(kind).stream().filter(r -> ((Number) r.get("id")).longValue() == id).findFirst().orElseThrow();
        } catch (DataIntegrityViolationException e) { throw conflict("That " + kind.substring(0, kind.length() - 1) + " already exists."); }
    }

    @Transactional
    public void refRename(String kind, long id, Map<String, Object> in, String user) {
        String name = text(in, "name", 160, true);
        if (!REF.containsKey(kind)) throw notFound("Unknown list.");
        try {
            if (db.update("update " + REF.get(kind) + " set name=:n where id=:i", Map.of("n", name, "i", id)) == 0) throw notFound("Not found.");
        } catch (DataIntegrityViolationException e) { throw conflict("That name is already used."); }
        audit(user, kind, id, "update", Map.of("name", name));
    }

    @Transactional
    public void refDelete(String kind, long id, String user) {
        if (!REF.containsKey(kind)) throw notFound("Unknown list.");
        if (db.update("delete from " + REF.get(kind) + " where id=:i", Map.of("i", id)) == 0) throw notFound("Not found.");
        audit(user, kind, id, "delete", Map.of());
    }

    private long insertId(String sql, MapSqlParameterSource p) { return Objects.requireNonNull(db.queryForObject(sql, p, Long.class)); }

    // ------------------------------------------------------------------ input helpers
    static String text(Map<String, Object> in, String k, int max, boolean required) {
        Object v = in.get(k);
        if (v == null || (v instanceof String s0 && s0.isBlank())) { if (required) throw bad(k + " is required."); return null; }
        if (!(v instanceof String s)) throw bad(k + " must be text.");
        s = s.trim();
        if (s.length() > max) throw bad(k + " is too long (max " + max + ").");
        return s;
    }
    static Long id(Map<String, Object> in, String k) {
        Object v = in.get(k);
        if (v == null || (v instanceof String s && s.isBlank())) return null;
        if (v instanceof Number n) return n.longValue();
        try { return Long.parseLong(v.toString()); } catch (NumberFormatException e) { throw bad(k + " is not valid."); }
    }
    static BigDecimal money(Map<String, Object> in, String k, double max) {
        Object v = in.get(k);
        if (v == null || (v instanceof String s && s.isBlank())) return null;
        BigDecimal d;
        try { d = new BigDecimal(v.toString()); } catch (NumberFormatException e) { throw bad(k + " must be a number."); }
        if (d.signum() < 0 || d.doubleValue() > max) throw bad(k + " is out of range.");
        return d;
    }

    /** Validates product fields. On create the required ones must be present; on update only the keys that were sent are returned. */
    Map<String, Object> productFields(Map<String, Object> in, boolean create) {
        var out = new LinkedHashMap<String, Object>();
        if (create || in.containsKey("name")) out.put("name", text(in, "name", 200, true));
        for (var f : new String[][] {{"description", "2000"}, {"productType", "80"}, {"productCode", "80"}, {"manufacturer", "120"}})
            if (in.containsKey(f[0])) out.put(f[0], text(in, f[0], Integer.parseInt(f[1]), false));
        for (var f : new String[] {"brandId", "categoryId", "supplierId"}) if (in.containsKey(f)) out.put(f, id(in, f));
        if (in.containsKey("gender")) {
            String g = text(in, "gender", 20, false);
            if (g != null && !GENDERS.contains(g)) throw bad("gender must be men, women, unisex or kids.");
            out.put("gender", g);
        }
        if (in.containsKey("status")) {
            String s = text(in, "status", 20, true);
            if (!STATUSES.contains(s)) throw bad("status must be draft, pending_review, active or archived.");
            out.put("status", s);
        }
        if (in.containsKey("currency")) {
            String c = text(in, "currency", 3, true);
            if (!CURRENCY.matcher(c).matches()) throw bad("currency must be a 3-letter code such as INR.");
            out.put("currency", c.toUpperCase());
        }
        for (var f : new String[] {"purchasePrice", "mrp", "taxPercent"}) if (in.containsKey(f)) out.put(f, money(in, f, 1e9));
        if (in.containsKey("discountPercent")) out.put("discountPercent", money(in, "discountPercent", 100));
        if (create || in.containsKey("sellingPrice")) {
            var sp = money(in, "sellingPrice", 1e9);
            if (sp == null) throw bad("sellingPrice is required.");
            out.put("sellingPrice", sp);
        }
        if (in.containsKey("attributes")) {
            Object a = in.get("attributes");
            if (a == null) a = Map.of();
            if (!(a instanceof Map<?, ?> m)) throw bad("attributes must be an object.");
            if (m.size() > 40) throw bad("Too many attributes (max 40).");
            var clean = new LinkedHashMap<String, String>();
            m.forEach((k, v) -> { if (v != null && !v.toString().isBlank()) clean.put(k.toString().trim(), v.toString().trim()); });
            try { out.put("attributes", json.writeValueAsString(clean)); } catch (JsonProcessingException e) { throw bad("attributes invalid."); }
        }
        return out;
    }

    private static final Map<String, String> COL = Map.ofEntries(
            Map.entry("name", "name"), Map.entry("description", "description"), Map.entry("productType", "product_type"), Map.entry("productCode", "product_code"),
            Map.entry("manufacturer", "manufacturer"), Map.entry("brandId", "brand_id"), Map.entry("categoryId", "category_id"), Map.entry("supplierId", "supplier_id"),
            Map.entry("gender", "gender"), Map.entry("status", "status"), Map.entry("currency", "currency"), Map.entry("purchasePrice", "purchase_price"),
            Map.entry("mrp", "mrp"), Map.entry("taxPercent", "tax_percent"), Map.entry("discountPercent", "discount_percent"), Map.entry("sellingPrice", "selling_price"),
            Map.entry("attributes", "attributes"));

    private ResponseStatusException friendly(DataIntegrityViolationException e) {
        String m = String.valueOf(e.getMostSpecificCause().getMessage());
        if (m.contains("uq_catalog_product_code")) return conflict("Another product already uses that Product ID.");
        if (m.contains("uq_catalog_variant_sku")) return conflict("A variant with that SKU already exists.");
        if (m.contains("uq_catalog_variant_barcode")) return conflict("A variant with that barcode already exists.");
        if (m.contains("uq_catalog_variant_combo")) return conflict("That colour/size combination already exists for this product.");
        if (m.contains("catalog_price_le_mrp")) return bad("Selling price cannot be above MRP.");
        if (m.contains("foreign key")) return bad("The chosen brand, category or supplier does not exist.");
        return bad("That change breaks a data rule.");
    }

    // ------------------------------------------------------------------ products
    @Transactional
    @SuppressWarnings("unchecked")
    public Map<String, Object> createProduct(Map<String, Object> in, String user) {
        var f = productFields(in, true);
        Object vs = in.get("variants");
        List<Map<String, Object>> variants = vs == null ? List.of() : (List<Map<String, Object>>) vs;
        if (variants.size() > 500) throw bad("At most 500 variants per request.");
        if ("active".equals(f.getOrDefault("status", "draft"))) {
            var problems = new ArrayList<String>();
            if (variants.isEmpty()) problems.add("it needs at least one variant");
            if (f.get("categoryId") == null) problems.add("choose a category");
            if (f.get("sellingPrice") instanceof BigDecimal sp && sp.signum() <= 0) problems.add("selling price must be above 0");
            if (!problems.isEmpty()) throw bad("An incomplete product cannot be active: " + String.join("; ", problems) + ".");
        }
        checkVariantBatch(variants);
        try {
            var cols = new ArrayList<String>(); var ph = new ArrayList<String>(); var ps = new MapSqlParameterSource();
            f.forEach((k, v) -> { cols.add(COL.get(k)); ph.add(k.equals("attributes") ? "cast(:" + k + " as jsonb)" : ":" + k); ps.addValue(k, v); });
            long pid = insertId("insert into catalog_product(" + String.join(",", cols) + ") values (" + String.join(",", ph) + ") returning id", ps);
            for (var v : variants) insertVariant(pid, v);
            audit(user, "product", pid, "create", Map.of("name", f.get("name"), "variants", variants.size()));
            return product(pid);
        } catch (DataIntegrityViolationException e) { throw friendly(e); }
    }

    @Transactional
    public Map<String, Object> updateProduct(long id, Map<String, Object> in, String user) {
        var f = productFields(in, false);
        var before = product(id);
        if (f.isEmpty()) return before;
        if ("active".equals(f.get("status")) || ("active".equals(before.get("status")) && !f.containsKey("status"))) {
            var problems = activationProblems(id, f.containsKey("categoryId") ? (Long) f.get("categoryId") : (before.get("categoryId") == null ? null : Long.parseLong(before.get("categoryId").toString())),
                    f.containsKey("sellingPrice") ? (BigDecimal) f.get("sellingPrice") : new BigDecimal(before.get("sellingPrice").toString()));
            if (!problems.isEmpty()) throw bad("This product cannot be active yet: " + String.join("; ", problems) + ".");
        }
        try {
            var sets = new ArrayList<String>(); var ps = new MapSqlParameterSource("id", id);
            f.forEach((k, v) -> { sets.add(COL.get(k) + " = " + (k.equals("attributes") ? "cast(:" + k + " as jsonb)" : ":" + k)); ps.addValue(k, v); });
            db.update("update catalog_product set " + String.join(", ", sets) + ", updated_at = now() where id = :id", ps);
        } catch (DataIntegrityViolationException e) { throw friendly(e); }
        var after = product(id);
        var diff = new LinkedHashMap<String, Object>();
        for (var k : f.keySet()) {
            Object a = before.get(k), b = after.get(k);
            if (!String.valueOf(a).equals(String.valueOf(b))) diff.put(k, Map.of("from", a == null ? "" : a, "to", b == null ? "" : b));
        }
        if (!diff.isEmpty()) audit(user, "product", id, "update", diff);
        return after;
    }

    /** Why a product is not complete enough to be active. Empty list = fine. Shared by create, update and bulk status changes. */
    List<String> activationProblems(long id, Long categoryId, BigDecimal sellingPrice) {
        var out = new ArrayList<String>();
        if (db.queryForObject("select count(*) from catalog_variant where product_id = :i and status = 'active'", Map.of("i", id), Integer.class) == 0) out.add("it needs at least one active variant");
        if (categoryId == null) out.add("choose a category");
        if (sellingPrice == null || sellingPrice.signum() <= 0) out.add("selling price must be above 0");
        return out;
    }

    @Transactional
    public void archive(long id, String user) {
        if (db.update("update catalog_product set status='archived', updated_at=now() where id=:i", Map.of("i", id)) == 0) throw notFound("Product not found.");
        audit(user, "product", id, "archive", Map.of());
    }

    private static final String PRODUCT_SQL = """
        select p.id, p.name, p.description, p.brand_id as "brandId", b.name as "brandName", p.category_id as "categoryId", c.name as "categoryName",
               pc.name as "categoryParentName", p.supplier_id as "supplierId", s.name as "supplierName", p.product_type as "productType", p.gender,
               p.product_code as "productCode", p.manufacturer, p.purchase_price as "purchasePrice", p.selling_price as "sellingPrice", p.mrp,
               p.discount_percent as "discountPercent", p.tax_percent as "taxPercent", p.currency, p.attributes::text as attrs, p.status,
               p.created_at as "createdAt", p.updated_at as "updatedAt"
        from catalog_product p left join catalog_brand b on b.id = p.brand_id left join catalog_category c on c.id = p.category_id
        left join catalog_category pc on pc.id = c.parent_id left join catalog_supplier s on s.id = p.supplier_id""";

    @SuppressWarnings("unchecked")
    public Map<String, Object> product(long id) {
        var rows = db.queryForList(PRODUCT_SQL + " where p.id = :id", Map.of("id", id));
        if (rows.isEmpty()) throw notFound("Product not found.");
        var p = new LinkedHashMap<String, Object>(rows.get(0));
        try { p.put("attributes", json.readValue((String) p.remove("attrs"), Map.class)); } catch (JsonProcessingException e) { p.put("attributes", Map.of()); }
        p.put("createdAt", iso(p.get("createdAt"))); p.put("updatedAt", iso(p.get("updatedAt")));
        p.put("variants", db.queryForList("select id, sku, barcode, color, size, material, style, price, status from catalog_variant where product_id = :id order by id", Map.of("id", id)));
        p.put("images", db.queryForList("select id, '/api/catalog/images/' || id as url, alt, position from catalog_image where product_id = :id order by position, created_at", Map.of("id", id)));
        return p;
    }

    static Object iso(Object t) { return t instanceof Timestamp ts ? ts.toInstant().toString() : t instanceof java.time.OffsetDateTime o ? o.toInstant().toString() : t; }

    // ------------------------------------------------------------------ list / filters / export
    private static final Map<String, String> SORT = Map.of("name", "lower(p.name), p.id", "newest", "p.created_at desc, p.id desc", "oldest", "p.created_at, p.id",
            "updated", "p.updated_at desc, p.id desc", "price_asc", "p.selling_price, p.id", "price_desc", "p.selling_price desc, p.id",
            "name_desc", "lower(p.name) desc, p.id desc", "updated_asc", "p.updated_at, p.id");

    private String where(MapSqlParameterSource ps, String q, Long brandId, Long categoryId, String status) {
        var w = new StringBuilder(" where true");
        if (q != null && !q.isBlank()) {
            w.append(" and (p.name ilike :q or p.product_code ilike :q or exists (select 1 from catalog_variant v where v.product_id = p.id and (v.sku ilike :q or v.barcode ilike :q)))");
            ps.addValue("q", "%" + q.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%");
        }
        if (brandId != null) { w.append(" and p.brand_id = :brand"); ps.addValue("brand", brandId); }
        if (categoryId != null) { w.append(" and (p.category_id = :cat or c.parent_id = :cat)"); ps.addValue("cat", categoryId); }
        if (status != null && !status.isBlank()) {
            if (!STATUSES.contains(status)) throw bad("Unknown status.");
            w.append(" and p.status = :st"); ps.addValue("st", status);
        }
        return w.toString();
    }

    public Map<String, Object> list(String q, Long brandId, Long categoryId, String status, String sort, int limit, int offset) {
        var ps = new MapSqlParameterSource();
        String w = where(ps, q, brandId, categoryId, status);
        String order = SORT.getOrDefault(sort == null ? "name" : sort, SORT.get("name"));
        long total = Objects.requireNonNull(db.queryForObject("select count(*) from catalog_product p left join catalog_category c on c.id = p.category_id" + w, ps, Long.class));
        int lim = Math.min(Math.max(limit, 1), 200), off = Math.max(offset, 0);
        ps.addValue("lim", lim).addValue("off", off);
        var items = db.queryForList("""
            select p.id, p.name, b.name as "brandName", c.name as "categoryName", p.selling_price as "sellingPrice", p.currency, p.status, p.product_code as "productCode",
                   (select count(*) from catalog_variant v where v.product_id = p.id) as "variantCount",
                   (select min(sku) from catalog_variant v where v.product_id = p.id) as "firstSku",
                   (select '/api/catalog/images/' || i.id from catalog_image i where i.product_id = p.id order by i.position, i.created_at limit 1) as "imageUrl",
                   p.created_at as "createdAt", p.updated_at as "updatedAt"
            from catalog_product p left join catalog_brand b on b.id = p.brand_id left join catalog_category c on c.id = p.category_id""" + w + " order by " + order + " limit :lim offset :off", ps);
        items.forEach(r -> { r.put("createdAt", iso(r.get("createdAt"))); r.put("updatedAt", iso(r.get("updatedAt"))); });
        return Map.of("total", total, "limit", lim, "offset", off, "items", items);
    }

    public Map<String, Object> stats() {
        var by = new HashMap<String, Long>();
        db.queryForList("select status, count(*) n from catalog_product group by status", Map.of()).forEach(r -> by.put((String) r.get("status"), ((Number) r.get("n")).longValue()));
        long total = by.values().stream().mapToLong(Long::longValue).sum();
        var recent = db.queryForList("""
            select p.id, p.name, b.name as "brandName", p.status, p.created_at as "createdAt",
                   (select '/api/catalog/images/' || i.id from catalog_image i where i.product_id = p.id order by i.position, i.created_at limit 1) as "imageUrl"
            from catalog_product p left join catalog_brand b on b.id = p.brand_id order by p.created_at desc, p.id desc limit 8""", Map.of());
        recent.forEach(r -> r.put("createdAt", iso(r.get("createdAt"))));
        return Map.of("products", Map.of("total", total, "draft", by.getOrDefault("draft", 0L), "pendingReview", by.getOrDefault("pending_review", 0L),
                        "active", by.getOrDefault("active", 0L), "archived", by.getOrDefault("archived", 0L)),
                "variants", db.queryForObject("select count(*) from catalog_variant", Map.of(), Long.class), "recent", recent);
    }

    private static final List<String> EXPORT_COLS = List.of("id", "name", "brand", "category", "product_type", "gender", "product_code", "status", "currency",
            "purchase_price", "selling_price", "mrp", "sku", "barcode", "color", "size", "material", "style");

    /** CSV text, one row per variant (a product without variants is one row). Cells that look like formulas are neutralised. */
    public String exportCsv(String q, Long brandId, Long categoryId, String status) {
        var ps = new MapSqlParameterSource();
        String w = where(ps, q, brandId, categoryId, status);
        var rows = db.queryForList("""
            select p.id, p.name, b.name as brand, c.name as category, p.product_type, p.gender, p.product_code, p.status, p.currency, p.purchase_price, p.selling_price, p.mrp,
                   v.sku, v.barcode, v.color, v.size, v.material, v.style
            from catalog_product p left join catalog_brand b on b.id = p.brand_id left join catalog_category c on c.id = p.category_id
            left join catalog_variant v on v.product_id = p.id""" + w + " order by lower(p.name), p.id, v.id limit 100000", ps);
        var sb = new StringBuilder("﻿").append(String.join(",", EXPORT_COLS)).append("\r\n");
        for (var r : rows) { var cells = new ArrayList<String>(); for (var h : EXPORT_COLS) cells.add(csv(r.get(h))); sb.append(String.join(",", cells)).append("\r\n"); }
        return sb.toString();
    }

    static String csv(Object v) {
        if (v == null) return "";
        String s = v.toString();
        if (!(v instanceof Number) && !s.isEmpty() && "=+-@\t\r".indexOf(s.charAt(0)) >= 0) s = "'" + s;   // a spreadsheet would run it as a formula
        return s.matches("(?s).*[\",\r\n].*") ? "\"" + s.replace("\"", "\"\"") + "\"" : s;
    }

    @Transactional
    public int bulk(Map<String, Object> in, String user) {
        Object raw = in.get("ids");
        if (!(raw instanceof List<?> l) || l.isEmpty()) throw bad("Pick at least one product.");
        if (l.size() > 500) throw bad("At most 500 products at a time.");
        var ids = l.stream().map(o -> { try { return Long.parseLong(o.toString()); } catch (NumberFormatException e) { throw bad("Invalid product id."); } }).toList();
        String action = text(in, "action", 30, true);
        var ps = new MapSqlParameterSource("ids", ids);
        String set;
        switch (action) {
            case "archive" -> set = "status = 'archived'";
            case "set_status" -> {
                String s = text(in, "status", 20, true);
                if (!STATUSES.contains(s)) throw bad("Unknown status.");
                if (s.equals("active")) {
                    var incomplete = db.queryForList("""
                        select p.name from catalog_product p where p.id in (:ids) and (p.category_id is null or p.selling_price <= 0
                          or not exists (select 1 from catalog_variant v where v.product_id = p.id and v.status = 'active')) order by p.name limit 5""", ps, String.class);
                    if (!incomplete.isEmpty()) throw bad("Incomplete products cannot be made active (each needs a category, a price above 0 and an active variant): " + String.join(", ", incomplete) + ".");
                }
                set = "status = :v"; ps.addValue("v", s);
            }
            case "set_brand" -> { set = "brand_id = :v"; ps.addValue("v", id(in, "brandId")); }
            case "set_category" -> { set = "category_id = :v"; ps.addValue("v", id(in, "categoryId")); }
            default -> throw bad("Unknown bulk action.");
        }
        int n;
        try { n = db.update("update catalog_product set " + set + ", updated_at = now() where id in (:ids)", ps); }
        catch (DataIntegrityViolationException e) { throw friendly(e); }
        for (var id : ids) audit(user, "product", id, "bulk_" + action, Map.of("action", action));
        return n;
    }

    public List<Map<String, Object>> history(long id) {
        product(id);
        var rows = db.queryForList("""
            select id, entity, action, username as "userEmail", at as "createdAt", changes::text as ch from catalog_audit
            where (entity = 'product' and entity_id = :id) or (entity = 'variant' and (changes->>'productId')::bigint = :id) order by at desc, id desc limit 200""", Map.of("id", id));
        for (var r : rows) {
            r.put("createdAt", iso(r.get("createdAt")));
            try { r.put("changes", json.readValue((String) r.remove("ch"), Map.class)); } catch (JsonProcessingException e) { r.put("changes", Map.of()); }
        }
        return rows;
    }

    // ------------------------------------------------------------------ variants
    /** Duplicates inside the request itself. */
    private void checkVariantBatch(List<Map<String, Object>> vs) {
        var skus = new HashSet<String>(); var codes = new HashSet<String>(); var combos = new HashSet<String>();
        for (var v : vs) {
            String sku = text(v, "sku", 80, true);
            if (!skus.add(sku.toLowerCase())) throw conflict("SKU " + sku + " appears twice in this request.");
            String bc = text(v, "barcode", 80, false);
            if (bc != null && !codes.add(bc)) throw conflict("Barcode " + bc + " appears twice in this request.");
            if (!combos.add(String.join("|", lc(v, "color"), lc(v, "size"), lc(v, "material"), lc(v, "style")))) throw conflict("Two variants have the same colour, size, material and style.");
        }
    }
    private static String lc(Map<String, Object> v, String k) { String s = text(v, k, 60, false); return s == null ? "" : s.toLowerCase(); }

    private long insertVariant(long productId, Map<String, Object> v) {
        var ps = new MapSqlParameterSource("p", productId).addValue("sku", text(v, "sku", 80, true)).addValue("bc", text(v, "barcode", 80, false))
                .addValue("co", text(v, "color", 60, false)).addValue("si", text(v, "size", 20, false)).addValue("ma", text(v, "material", 60, false)).addValue("st", text(v, "style", 60, false));
        var price = money(v, "price", 1e9);
        if (price != null) {
            var mrp = db.queryForList("select mrp from catalog_product where id = :p and mrp is not null", Map.of("p", productId), BigDecimal.class);
            if (!mrp.isEmpty() && price.compareTo(mrp.get(0)) > 0) throw bad("Variant price " + price.toPlainString() + " is above the product MRP.");
        }
        ps.addValue("pr", price);
        return insertId("insert into catalog_variant(product_id, sku, barcode, color, size, material, style, price) values (:p,:sku,:bc,:co,:si,:ma,:st,:pr) returning id", ps);
    }

    @Transactional
    @SuppressWarnings("unchecked")
    public Map<String, Object> addVariants(long productId, Map<String, Object> in, boolean many, String user) {
        product(productId);
        List<Map<String, Object>> vs = many ? (List<Map<String, Object>>) in.getOrDefault("variants", List.of()) : List.of(in);
        if (vs.isEmpty()) throw bad("Add at least one variant.");
        if (vs.size() > 500) throw bad("At most 500 variants per request.");
        checkVariantBatch(vs);
        try {
            for (var v : vs) { long id = insertVariant(productId, v); audit(user, "variant", id, "create", Map.of("productId", productId, "sku", String.valueOf(v.get("sku")))); }
        } catch (DataIntegrityViolationException e) { throw friendly(e); }
        db.update("update catalog_product set updated_at = now() where id = :i", Map.of("i", productId));
        return product(productId);
    }

    @Transactional
    public Map<String, Object> updateVariant(long id, Map<String, Object> in, String user) {
        var rows = db.queryForList("select product_id from catalog_variant where id = :i", Map.of("i", id));
        if (rows.isEmpty()) throw notFound("Variant not found.");
        long pid = ((Number) rows.get(0).get("product_id")).longValue();
        var sets = new ArrayList<String>(); var ps = new MapSqlParameterSource("i", id);
        for (var f : new String[][] {{"sku", "80"}, {"barcode", "80"}, {"color", "60"}, {"size", "20"}, {"material", "60"}, {"style", "60"}}) {
            if (!in.containsKey(f[0])) continue;
            sets.add(f[0] + " = :" + f[0]); ps.addValue(f[0], text(in, f[0], Integer.parseInt(f[1]), f[0].equals("sku")));
        }
        if (in.containsKey("price")) { sets.add("price = :price"); ps.addValue("price", money(in, "price", 1e9)); }
        if (in.containsKey("status")) {
            String s = text(in, "status", 10, true);
            if (!Set.of("active", "inactive").contains(s)) throw bad("status must be active or inactive.");
            sets.add("status = :status"); ps.addValue("status", s);
        }
        if (sets.isEmpty()) return product(pid);
        try { db.update("update catalog_variant set " + String.join(", ", sets) + ", updated_at = now() where id = :i", ps); }
        catch (DataIntegrityViolationException e) { throw friendly(e); }
        audit(user, "variant", id, "update", Map.of("productId", pid));
        return product(pid);
    }

    /** Which of these SKUs/barcodes already exist? Lets the form warn before saving. */
    @SuppressWarnings("unchecked")
    public Map<String, Object> check(Map<String, Object> in) {
        List<String> skus = ((List<Object>) in.getOrDefault("skus", List.of())).stream().map(Object::toString).limit(1000).toList();
        List<String> codes = ((List<Object>) in.getOrDefault("barcodes", List.of())).stream().map(Object::toString).limit(1000).toList();
        Long exclude = id(in, "excludeProductId");
        var out = new ArrayList<Map<String, Object>>();
        if (!skus.isEmpty()) out.addAll(db.queryForList("""
            select 'sku' as kind, v.sku as value, p.id as "productId", p.name as "productName" from catalog_variant v join catalog_product p on p.id = v.product_id
            where lower(v.sku) in (:s) and (cast(:x as bigint) is null or p.id <> :x)""", new MapSqlParameterSource("s", skus.stream().map(String::toLowerCase).toList()).addValue("x", exclude)));
        if (!codes.isEmpty()) out.addAll(db.queryForList("""
            select 'barcode' as kind, v.barcode as value, p.id as "productId", p.name as "productName" from catalog_variant v join catalog_product p on p.id = v.product_id
            where v.barcode in (:b) and (cast(:x as bigint) is null or p.id <> :x)""", new MapSqlParameterSource("b", codes).addValue("x", exclude)));
        return Map.of("conflicts", out);
    }

    // ------------------------------------------------------------------ images
    @Transactional
    public Map<String, Object> addImage(long productId, String mime, byte[] data, String alt, String user) {
        product(productId);
        if (db.queryForObject("select count(*) from catalog_image where product_id = :p", Map.of("p", productId), Integer.class) >= 20) throw conflict("A product can have at most 20 images.");
        var ps = new MapSqlParameterSource("p", productId).addValue("m", mime).addValue("d", data).addValue("a", alt == null || alt.isBlank() ? null : alt.trim());
        var row = db.queryForMap("""
            insert into catalog_image(product_id, mime, data, alt, position) values (:p, :m, :d, :a, (select coalesce(max(position) + 1, 0) from catalog_image where product_id = :p))
            returning id, '/api/catalog/images/' || id as url, alt, position""", ps);
        audit(user, "product", productId, "image_add", Map.of("imageId", row.get("id").toString()));
        return row;
    }

    @Transactional
    public void removeImage(long productId, UUID imageId, String user) {
        if (db.update("delete from catalog_image where id = :i and product_id = :p", Map.of("i", imageId, "p", productId)) == 0) throw notFound("Image not found.");
        audit(user, "product", productId, "image_remove", Map.of("imageId", imageId.toString()));
    }

    public Map<String, Object> image(UUID id) {
        var rows = db.queryForList("select mime, data from catalog_image where id = :i", Map.of("i", id));
        if (rows.isEmpty()) throw notFound("Image not found.");
        return rows.get(0);
    }

    /** The first bytes decide the type, never what the client claims. */
    public static String sniff(byte[] b) {
        if (b.length > 12 && (b[0] & 0xff) == 0xff && (b[1] & 0xff) == 0xd8 && (b[2] & 0xff) == 0xff) return "image/jpeg";
        if (b.length > 12 && (b[0] & 0xff) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G') return "image/png";
        if (b.length > 12 && new String(b, 0, 4, StandardCharsets.US_ASCII).equals("RIFF") && new String(b, 8, 4, StandardCharsets.US_ASCII).equals("WEBP")) return "image/webp";
        if (b.length > 12 && new String(b, 0, 3, StandardCharsets.US_ASCII).equals("GIF")) return "image/gif";
        return null;
    }
}
