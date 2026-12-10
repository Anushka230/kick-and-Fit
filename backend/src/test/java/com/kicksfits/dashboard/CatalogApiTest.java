package com.kicksfits.dashboard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kicksfits.dashboard.catalog.AiService;
import com.kicksfits.dashboard.security.OwnerBootstrap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** Catalogue (product master): needs only a PostgreSQL test database whose name contains "test". */
@SpringBootTest
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class CatalogApiTest {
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
    @Autowired AiService ai;
    static String token;
    static final byte[] PNG = concat(new byte[] {(byte) 0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a}, new byte[24]);

    static byte[] concat(byte[] a, byte[] b) { var o = new byte[a.length + b.length]; System.arraycopy(a, 0, o, 0, a.length); System.arraycopy(b, 0, o, a.length, b.length); return o; }

    @BeforeEach
    void ready() throws Exception {
        Assertions.assertTrue(DB.contains("test"), "Refusing to run against a database whose name does not contain 'test'");
        if (token == null) {
            if (jdbc.queryForObject("select count(*) from app_user", Integer.class) == 0) bootstrap.run(null);
            jdbc.execute("delete from login_throttle");
            var res = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"owner\",\"password\":\"correct-horse-battery\"}")).andExpect(status().isOk()).andReturn();
            token = json.readTree(res.getResponse().getContentAsString()).get("token").asText();
            jdbc.execute("truncate catalog_audit, catalog_image, catalog_variant, catalog_product, catalog_brand, catalog_category, catalog_supplier restart identity cascade");
        }
    }

    ResultActions call(String method, String url, Object body) throws Exception {
        var b = switch (method) { case "POST" -> post(url); case "PUT" -> put(url); case "DELETE" -> delete(url); default -> get(url); };
        b.header("Authorization", "Bearer " + token);
        if (body != null) b.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(b);
    }
    JsonNode ok(ResultActions r, int status) throws Exception {
        var res = r.andExpect(status().is(status)).andReturn().getResponse();
        return res.getContentAsString().isEmpty() ? null : json.readTree(res.getContentAsString());
    }
    Map<String, Object> v(String sku, String color, String size) { return Map.of("sku", sku, "color", color, "size", size); }

    @Test @Order(1)
    void requiresSignIn() throws Exception {
        mvc.perform(get("/api/catalog/products")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/catalog/products").contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());
    }

    @Test @Order(2)
    void createsProductWithVariantsAndNeverTouchesPosOrStock() throws Exception {
        int posProducts = jdbc.queryForObject("select count(*) from product", Integer.class), invoices = jdbc.queryForObject("select count(*) from invoice", Integer.class);
        var brand = ok(call("POST", "/api/catalog/brands", Map.of("name", "Nike")), 201);
        var p = ok(call("POST", "/api/catalog/products", Map.of("name", "Air Max", "brandId", brand.get("id").asLong(), "sellingPrice", 129, "mrp", 150, "gender", "unisex",
                "attributes", Map.of("closure", "Lace-up"), "status", "pending_review",
                "variants", List.of(v("AM-B-8", "Black", "8"), v("AM-B-9", "Black", "9")))), 201);
        assertThat(p.get("brandName").asText()).isEqualTo("Nike");
        assertThat(p.get("variants")).hasSize(2);
        assertThat(p.get("attributes").get("closure").asText()).isEqualTo("Lace-up");
        assertThat(p.get("status").asText()).isEqualTo("pending_review");
        assertThat(jdbc.queryForObject("select count(*) from product", Integer.class)).isEqualTo(posProducts);
        assertThat(jdbc.queryForObject("select count(*) from invoice", Integer.class)).isEqualTo(invoices);
    }

    @Test @Order(3)
    void enforcesUniquenessAndPriceRulesAndIsAllOrNothing() throws Exception {
        ok(call("POST", "/api/catalog/products", Map.of("name", "Dup A", "sellingPrice", 10, "productCode", "P-1", "variants", List.of(v("DUP-1", "Red", "7")))), 201);
        ok(call("POST", "/api/catalog/products", Map.of("name", "Dup B", "sellingPrice", 10, "productCode", "p-1")), 409);               // Product ID, case-insensitive
        ok(call("POST", "/api/catalog/products", Map.of("name", "Dup C", "sellingPrice", 10, "variants", List.of(v("dup-1", "Red", "7")))), 409); // SKU, case-insensitive
        assertThat(jdbc.queryForObject("select count(*) from catalog_product where name = 'Dup C'", Integer.class)).isZero();                  // rolled back
        ok(call("POST", "/api/catalog/products", Map.of("name", "Dear", "sellingPrice", 200, "mrp", 100)), 400);
        ok(call("POST", "/api/catalog/products", Map.of("name", "Bad", "sellingPrice", 1, "currency", "RUPEES")), 400);
        ok(call("POST", "/api/catalog/products", Map.of("name", "Bad", "sellingPrice", 1, "gender", "robots")), 400);
        ok(call("POST", "/api/catalog/products", Map.of("name", "Active none", "sellingPrice", 1, "status", "active")), 400);                  // active needs a variant
        ok(call("POST", "/api/catalog/products", Map.of("name", "Twin", "sellingPrice", 1, "variants", List.of(v("T-1", "Red", "7"), v("t-1", "Blue", "8")))), 409);
        var id = ok(call("GET", "/api/catalog/products?search=Dup A", null), 200).get("items").get(0).get("id").asLong();
        var check = ok(call("POST", "/api/catalog/variants/check", Map.of("skus", List.of("DUP-1", "NEW-1"))), 200);
        assertThat(check.get("conflicts")).hasSize(1);
        assertThat(check.get("conflicts").get(0).get("productId").asLong()).isEqualTo(id);
        var bulk = ok(call("POST", "/api/catalog/products/" + id + "/variants/bulk", Map.of("variants", List.of(v("DUP-2", "Red", "8"), v("DUP-1", "Red", "9")))), 409);
        assertThat(bulk.get("error").asText()).contains("SKU");
        assertThat(ok(call("GET", "/api/catalog/products/" + id, null), 200).get("variants")).hasSize(1);                                       // nothing half-added
    }

    @Test @Order(4)
    void partialUpdateOnlyChangesWhatWasSentAndIsAudited() throws Exception {
        var id = ok(call("POST", "/api/catalog/products", Map.of("name", "Upd", "sellingPrice", 50, "mrp", 60, "status", "draft")), 201).get("id").asLong();
        var u = ok(call("PUT", "/api/catalog/products/" + id, Map.of("sellingPrice", 45)), 200);
        assertThat(u.get("name").asText()).isEqualTo("Upd");
        assertThat(u.get("status").asText()).isEqualTo("draft");
        assertThat(u.get("mrp").decimalValue().intValue()).isEqualTo(60);
        var h = ok(call("GET", "/api/catalog/products/" + id + "/history", null), 200);
        assertThat(h.get(0).get("action").asText()).isEqualTo("update");
        assertThat(h.get(0).get("changes").get("sellingPrice").get("to").asText()).contains("45");
        ok(call("GET", "/api/catalog/products/999999", null), 404);
    }

    @Test @Order(5)
    void listSearchSortPaginateStatsBulkAndExport() throws Exception {
        jdbc.execute("truncate catalog_audit, catalog_image, catalog_variant, catalog_product restart identity cascade");
        for (int i = 1; i <= 5; i++) ok(call("POST", "/api/catalog/products", Map.of("name", "Shoe " + i, "sellingPrice", i * 10, "variants", List.of(v("SH-" + i + "-A", "Red", "7")))), 201);
        ok(call("POST", "/api/catalog/products", Map.of("name", "=HYPERLINK(\"x\")", "sellingPrice", 1)), 201);
        var page = ok(call("GET", "/api/catalog/products?sort=price_desc&limit=2&offset=0&search=Shoe", null), 200);
        assertThat(page.get("total").asInt()).isEqualTo(5);
        assertThat(page.get("items").get(0).get("name").asText()).isEqualTo("Shoe 5");
        assertThat(ok(call("GET", "/api/catalog/products?search=SH-3-a", null), 200).get("total").asInt()).isEqualTo(1);                       // by SKU, any case
        assertThat(ok(call("GET", "/api/catalog/products?search=100%25", null), 200).get("total").asInt()).isZero();                            // % is literal, not a wildcard
        var st = ok(call("GET", "/api/catalog/stats", null), 200);
        assertThat(st.get("products").get("total").asInt()).isEqualTo(6);
        assertThat(st.get("variants").asInt()).isEqualTo(5);
        var ids = ok(call("GET", "/api/catalog/products?limit=3", null), 200).get("items");
        var list = List.of(ids.get(0).get("id").asLong(), ids.get(1).get("id").asLong());
        assertThat(ok(call("POST", "/api/catalog/products/bulk", Map.of("ids", list, "action", "archive")), 200).get("updated").asInt()).isEqualTo(2);
        ok(call("POST", "/api/catalog/products/bulk", Map.of("ids", list, "action", "set_brand", "brandId", 424242)), 400);
        var csv = call("GET", "/api/catalog/products/export", null).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(csv).startsWith("﻿id,name,").contains("'=HYPERLINK").doesNotContain(",=HYPERLINK");
    }

    @Test @Order(6)
    void imagesAreSniffedStoredServedAndRemoved() throws Exception {
        var id = ok(call("POST", "/api/catalog/products", Map.of("name", "Pic", "sellingPrice", 5)), 201).get("id").asLong();
        mvc.perform(post("/api/catalog/products/" + id + "/images").header("Authorization", "Bearer " + token).contentType("image/png").content("not an image, just text bytes".getBytes())).andExpect(status().isUnsupportedMediaType());
        var img = json.readTree(mvc.perform(post("/api/catalog/products/" + id + "/images").header("Authorization", "Bearer " + token).contentType("image/png").content(PNG))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        String url = img.get("url").asText();
        mvc.perform(get(url)).andExpect(status().isOk()).andExpect(header().string("X-Content-Type-Options", "nosniff")).andExpect(content().contentType("image/png")); // no token needed
        assertThat(ok(call("GET", "/api/catalog/products?search=Pic", null), 200).get("items").get(0).get("imageUrl").asText()).isEqualTo(url);
        ok(call("DELETE", "/api/catalog/products/" + id + "/images/" + img.get("id").asText(), null), 204);
        mvc.perform(get(url)).andExpect(status().isNotFound());
    }

    @Test @Order(7)
    void aiOnlySuggestsAndNeverInventsSizes() throws Exception {
        ai.useExtractor(null);
        mvc.perform(post("/api/catalog/ai/suggest-product").header("Authorization", "Bearer " + token).contentType("image/png").content(PNG)).andExpect(status().isServiceUnavailable());
        ok(call("POST", "/api/catalog/brands", Map.of("name", "Adidas")), 201);
        before = jdbc.queryForObject("select count(*) from catalog_product", Integer.class);
        ai.useExtractor((mime, img, brands, cats) -> json.readTree("{\"name\":\"Runner\",\"brand\":\"adidas\",\"category\":\"Sneakers\",\"sizesVisible\":[],\"confidence\":{\"name\":\"high\",\"brand\":\"high\"},\"price\":999}"));
        var s = json.readTree(mvc.perform(post("/api/catalog/ai/suggest-product").header("Authorization", "Bearer " + token).contentType("image/png").content(PNG)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(s.get("brand").get("matchedId").isNull()).isFalse();
        assertThat(s.get("category").get("matchedId").isNull()).isTrue();
        assertThat(s.get("sizesVisible")).isEmpty();
        assertThat(s.has("price")).isFalse();
        assertThat(json.convertValue(s.get("review"), List.class)).contains("sizes", "category");
        assertThat(jdbc.queryForObject("select count(*) from catalog_product", Integer.class)).isEqualTo(before);   // suggestions are never saved
        ai.useExtractor((mime, img, brands, cats) -> { throw new IllegalStateException("boom"); });
        mvc.perform(post("/api/catalog/ai/suggest-product").header("Authorization", "Bearer " + token).contentType("image/png").content(PNG)).andExpect(status().isBadGateway());
        ai.useExtractor((mime, img, brands, cats) -> json.readTree("{\"name\":42,\"gender\":\"robots\",\"sizesVisible\":\"M\"}"));
        var m = json.readTree(mvc.perform(post("/api/catalog/ai/suggest-product").header("Authorization", "Bearer " + token).contentType("image/png").content(PNG)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(m.get("name").isNull()).isTrue();
        assertThat(m.get("gender").isNull()).isTrue();
        assertThat(m.get("sizesVisible")).isEmpty();
        ai.useExtractor(null);
    }
    static int before;
}
