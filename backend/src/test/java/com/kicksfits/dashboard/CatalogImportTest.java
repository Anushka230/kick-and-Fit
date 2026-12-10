package com.kicksfits.dashboard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kicksfits.dashboard.security.OwnerBootstrap;
import java.io.ByteArrayOutputStream;
import java.util.*;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** Catalogue import (Excel + invoice PDF) and the audit log. Needs only a PostgreSQL test database whose name contains "test". */
@SpringBootTest
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class CatalogImportTest {
    static final String DB = System.getenv().getOrDefault("KF_TEST_DB_URL", "jdbc:postgresql://localhost:5452/kicksfits_test");

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", () -> DB);
        r.add("spring.datasource.username", () -> System.getenv().getOrDefault("DB_USERNAME", "kicksfits"));
        r.add("spring.datasource.password", () -> System.getenv().getOrDefault("DB_PASSWORD", "devpass"));
        r.add("app.jwt-secret", () -> "test-secret-test-secret-test-secret-123456");
        r.add("app.owner-username", () -> "owner");
        r.add("app.owner-password", () -> "correct-horse-battery");
        r.add("app.timezone", () -> "America/Chicago");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired OwnerBootstrap bootstrap;
    @Autowired com.kicksfits.dashboard.catalog.AiService ai;
    static String token;

    @BeforeEach
    void ready() throws Exception {
        Assertions.assertTrue(DB.contains("test"), "Refusing to run against a database whose name does not contain 'test'");
        if (token == null) {
            if (jdbc.queryForObject("select count(*) from app_user", Integer.class) == 0) bootstrap.run(null);
            jdbc.execute("delete from login_throttle");
            var res = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"owner\",\"password\":\"correct-horse-battery\"}")).andExpect(status().isOk()).andReturn();
            token = json.readTree(res.getResponse().getContentAsString()).get("token").asText();
            jdbc.execute("truncate catalog_import_batch, catalog_audit, catalog_image, catalog_variant, catalog_product, catalog_brand, catalog_category, catalog_supplier restart identity cascade");
            jdbc.update("insert into catalog_brand(name) values ('Nike')");
        }
    }

    /** Minimal .xlsx with inline strings: first row is the header. */
    static byte[] xlsx(List<List<String>> rows) throws Exception {
        var sb = new StringBuilder("<?xml version=\"1.0\"?><worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>");
        int r = 1;
        for (var row : rows) {
            sb.append("<row r=\"").append(r).append("\">");
            for (int c = 0; c < row.size(); c++) {
                if (row.get(c) == null) continue;
                sb.append("<c r=\"").append((char) ('A' + c)).append(r).append("\" t=\"inlineStr\"><is><t>").append(row.get(c).replace("&", "&amp;").replace("<", "&lt;")).append("</t></is></c>");
            }
            sb.append("</row>"); r++;
        }
        sb.append("</sheetData></worksheet>");
        var bo = new ByteArrayOutputStream();
        try (var z = new ZipOutputStream(bo)) {
            zipPut(z, "[Content_Types].xml", "<?xml version=\"1.0\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/></Types>");
            zipPut(z, "_rels/.rels", "<?xml version=\"1.0\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>");
            zipPut(z, "xl/workbook.xml", "<?xml version=\"1.0\"?><workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"Products\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>");
            zipPut(z, "xl/_rels/workbook.xml.rels", "<?xml version=\"1.0\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>");
            zipPut(z, "xl/worksheets/sheet1.xml", sb.toString());
        }
        return bo.toByteArray();
    }
    static void zipPut(ZipOutputStream z, String n, String c) throws Exception { z.putNextEntry(new ZipEntry(n)); z.write(c.getBytes("UTF-8")); z.closeEntry(); }

    static byte[] pdf(String... lines) throws Exception {
        try (var d = new PDDocument(); var bo = new ByteArrayOutputStream()) {
            var page = new PDPage(); d.addPage(page);
            try (var cs = new PDPageContentStream(d, page)) {
                cs.beginText(); cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 11); cs.setLeading(14); cs.newLineAtOffset(40, 740);
                for (var l : lines) { cs.showText(l); cs.newLine(); }
                cs.endText();
            }
            d.save(bo); return bo.toByteArray();
        }
    }

    static final List<String> HEAD = List.of("Product Name", "SKU", "Barcode", "Brand", "Category", "Colour", "Size", "MRP", "Selling Price");

    JsonNode preview(byte[] xl, byte[] pdf, int status) throws Exception {
        var b = multipart("/api/catalog/import/preview").file(new MockMultipartFile("excel", "products.xlsx", "application/octet-stream", xl));
        if (pdf != null) b.file(new MockMultipartFile("pdf", "inv.pdf", "application/pdf", pdf));
        var res = mvc.perform(b.header("Authorization", "Bearer " + token)).andExpect(status().is(status)).andReturn().getResponse();
        return json.readTree(res.getContentAsString());
    }

    @Test @Order(1)
    void requiresSignInAndValidFiles() throws Exception {
        mvc.perform(multipart("/api/catalog/import/preview").file(new MockMultipartFile("excel", "p.xlsx", "x", new byte[] {1}))).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/audit")).andExpect(status().isUnauthorized());
        var notXlsx = preview("hello".getBytes(), null, 400);
        assertThat(notXlsx.get("error").asText()).contains(".xlsx");
        var b = multipart("/api/catalog/import/preview").file(new MockMultipartFile("excel", "p.xlsx", "x", xlsx(List.of(HEAD, List.of("A", "S1", "", "", "", "", "", "", "10")))))
                .file(new MockMultipartFile("pdf", "inv.pdf", "application/pdf", "not a pdf".getBytes())).header("Authorization", "Bearer " + token);
        mvc.perform(b).andExpect(status().isBadRequest());
    }

    @Test @Order(2)
    void previewFlagsDuplicatesPricesAndInvoiceEvidenceWithoutSaving() throws Exception {
        jdbc.update("insert into catalog_product(name, selling_price) values ('Existing', 50)");
        jdbc.update("insert into catalog_variant(product_id, sku, barcode) select id, 'EX-1', '999' from catalog_product where name = 'Existing'");
        var xl = xlsx(List.of(HEAD,
                List.of("Air Max", "AM-1", "111", "Nike", "Shoes", "Black", "8", "150", "129"),
                List.of("Air Max", "AM-2", "112", "Nike", "Shoes", "Black", "9", "150", "129"),
                List.of("Air Max", "am-1", "113", "Nike", "Shoes", "White", "9", "150", "129"),
                List.of("Old", "EX-1", "114", "Nike", "Shoes", "Red", "7", "100", "90"),
                List.of("Pricey", "PR-1", "115", "Ghost", "Shoes", "Red", "7", "100", "120"),
                List.of("NoPrice", "NP-1", "116", "Nike", "Shoes", "Red", "7", "100", "")));
        var inv = pdf("Invoice 42", "AM-1 Air Max Black 8 2 129.00", "ZZ-99 Mystery item 1 55.00");
        var before = jdbc.queryForObject("select count(*) from catalog_product", Integer.class);
        var p = preview(xl, inv, 200);
        assertThat(jdbc.queryForObject("select count(*) from catalog_product", Integer.class)).isEqualTo(before);   // preview saves nothing
        var rows = p.get("rows");
        assertThat(rows.get(0).get("errors")).isEmpty();
        assertThat(rows.get(0).get("invoice").asText()).isEqualTo("found");
        assertThat(rows.get(1).get("invoice").asText()).isEqualTo("not_found");
        assertThat(rows.get(2).get("errors").get("sku").asText()).contains("Duplicate SKU");
        assertThat(rows.get(3).get("errors").get("sku").asText()).contains("already exists");
        assertThat(rows.get(4).get("errors").get("sellingPrice").asText()).contains("above MRP");
        assertThat(rows.get(4).get("warnings").get("brand").asText()).contains("not set up");
        assertThat(rows.get(5).get("errors").get("sellingPrice").asText()).contains("required");
        assertThat(p.get("summary").get("withErrors").asInt()).isEqualTo(4);
        assertThat(p.get("invoiceNote").asText()).contains("NOT confirmed");
        assertThat(p.get("invoiceLinesNotInExcel").toString()).contains("ZZ-99");
    }

    JsonNode commit(Object body, int status) throws Exception {
        var res = mvc.perform(post("/api/catalog/import/commit").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andExpect(status().is(status)).andReturn().getResponse();
        return json.readTree(res.getContentAsString());
    }
    Map<String, Object> row(int n, String name, String sku, String bc, String size, String price) {
        var f = new LinkedHashMap<String, String>(); f.put("name", name); f.put("sku", sku); f.put("barcode", bc); f.put("brand", "Nike"); f.put("color", "Black"); f.put("size", size); f.put("mrp", "150"); f.put("sellingPrice", price);
        return Map.of("row", n, "fields", f);
    }

    @Test @Order(3)
    void commitNeedsConfirmationRefusesErrorsAndSavesDraftsOnceInOneTransaction() throws Exception {
        var good = List.of(row(2, "Air Max", "AM-1", "111", "8", "129"), row(3, "Air Max", "AM-2", "112", "9", "129"));
        commit(Map.of("fileHash", "h1", "rows", good), 400);                                             // not confirmed
        var withBad = new ArrayList<>(good); withBad.add(row(4, "Old", "EX-1", "114", "7", "90"));
        commit(Map.of("confirmed", true, "fileHash", "h1", "rows", withBad), 422);                      // existing SKU: never overwritten
        assertThat(jdbc.queryForObject("select count(*) from catalog_product where name = 'Air Max'", Integer.class)).isZero();

        var done = commit(Map.of("confirmed", true, "fileHash", "h1", "excelName", "products.xlsx", "rows", good), 201);
        assertThat(done.get("products").asInt()).isEqualTo(1);
        assertThat(done.get("variants").asInt()).isEqualTo(2);
        assertThat(jdbc.queryForObject("select status from catalog_product where name = 'Air Max'", String.class)).isEqualTo("draft");   // never active
        assertThat(jdbc.queryForObject("select count(*) from catalog_variant where sku in ('AM-1','AM-2')", Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject("select brand_id is not null from catalog_product where name = 'Air Max'", Boolean.class)).isTrue();
        // same files + same selection again: idempotent refusal (and the SKUs now exist anyway)
        commit(Map.of("confirmed", true, "fileHash", "h1", "rows", good), 422);
        assertThat(jdbc.queryForObject("select count(*) from catalog_import_batch", Integer.class)).isEqualTo(1);
    }

    @Test @Order(4)
    void importIsAuditedAndAuditLogIsReadable() throws Exception {
        var res = mvc.perform(get("/api/audit?entity=import").header("Authorization", "Bearer " + token)).andExpect(status().isOk()).andReturn().getResponse();
        var j = json.readTree(res.getContentAsString());
        assertThat(j.get("total").asInt()).isEqualTo(1);
        assertThat(j.get("items").get(0).get("action").asText()).isEqualTo("catalog_import");
        assertThat(j.get("items").get(0).get("username").asText()).isEqualTo("owner");
    }

    @Test @Order(5)
    void incompleteProductsCanNeverBeActivated() throws Exception {
        jdbc.update("insert into catalog_category(name) values ('Shoes') on conflict do nothing");
        long cat = jdbc.queryForObject("select id from catalog_category where name = 'Shoes'", Long.class);
        long pid = jdbc.queryForObject("select id from catalog_product where name = 'Air Max'", Long.class);   // created by the import test: draft, no category
        String url = "/api/catalog/products/" + pid;
        var put = (java.util.function.Function<Map<String, Object>, org.springframework.test.web.servlet.ResultActions>) b -> {
            try { return mvc.perform(put(url).header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(b))); } catch (Exception e) { throw new RuntimeException(e); }
        };
        put.apply(Map.of("status", "active")).andExpect(status().isBadRequest());                                  // no category yet
        put.apply(Map.of("status", "active", "categoryId", cat)).andExpect(status().isOk());                     // complete: variant + category + price
        mvc.perform(post("/api/catalog/products/bulk").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("ids", List.of(pid), "action", "set_status", "status", "draft")))).andExpect(status().isOk());
        jdbc.update("update catalog_product set category_id = null where id = ?", pid);
        mvc.perform(post("/api/catalog/products/bulk").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("ids", List.of(pid), "action", "set_status", "status", "active")))).andExpect(status().isBadRequest());
    }

    @Test @Order(6)
    void scannedPdfWithoutTextIsReportedNotGuessed() throws Exception {
        var xl = xlsx(List.of(HEAD, List.of("Scan Test", "SC-1", "", "", "", "", "", "", "10")));
        ai.useVision(null);
        var p = preview(xl, pdf(), 200);                       // a PDF page with no text at all
        assertThat(p.get("invoiceWarning").asText()).contains("no readable text");
        assertThat(p.get("rows").get(0).has("invoice")).isFalse();
    }

    @Test @Order(7)
    void scannedPdfIsReadByAiWhenConfiguredAndStaysUnconfirmed() throws Exception {
        var seen = new java.util.ArrayList<String>();
        ai.useVision((prompt, mime, img) -> { seen.add(mime + ":" + (img.length > 100)); return json.readTree("{\"lines\":[{\"code\":\"SC-1\",\"description\":\"Runner\",\"quantity\":2,\"unitPrice\":10.5},{\"code\":\"ZZ-7\",\"description\":\"Other\"}]}"); });
        try {
            var xl = xlsx(List.of(HEAD, List.of("Scan Test", "SC-1", "", "", "", "", "", "", "10"), List.of("Not On It", "NO-1", "", "", "", "", "", "", "10")));
            var p = preview(xl, pdf(), 200);
            assertThat(seen).containsExactly("image/png:true");                       // the page was rendered and sent as an image
            assertThat(p.get("invoiceSource").asText()).isEqualTo("ai_ocr");
            assertThat(p.get("invoiceWarning").asText()).contains("read by an AI service");
            assertThat(p.get("rows").get(0).get("invoice").asText()).isEqualTo("found");
            assertThat(p.get("rows").get(1).get("invoice").asText()).isEqualTo("not_found");
            assertThat(p.get("invoiceLinesNotInExcel").toString()).contains("ZZ-7");
            // the AI text never creates or changes products
            assertThat(count("select count(*) from catalog_product where name = 'Scan Test'")).isZero();
        } finally { ai.useVision(null); }
        ai.useVision((prompt, mime, img) -> { throw new IllegalStateException("boom"); });
        try {
            var p = preview(xlsx(List.of(HEAD, List.of("X", "X-1", "", "", "", "", "", "", "10"))), pdf(), 200);
            assertThat(p.get("invoiceWarning").asText()).contains("could not be read");   // failure degrades to a warning, the import still works
            assertThat(p.get("rows")).hasSize(1);
        } finally { ai.useVision(null); }
    }
    int count(String sql) { return jdbc.queryForObject(sql, Integer.class); }
}
