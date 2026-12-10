package com.kicksfits.dashboard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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

/** Image upload, transaction rollback, variant validation and KPI reconciliation. Needs a PostgreSQL test database whose name contains "test". */
@SpringBootTest
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class ReliabilityTest {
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
            jdbc.execute("truncate catalog_import_batch, catalog_audit, catalog_image, catalog_variant, catalog_product, catalog_brand, catalog_category, catalog_supplier restart identity cascade");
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
    int count(String sql) { return jdbc.queryForObject(sql, Integer.class); }

    @Test @Order(1)
    void failedCreateRollsBackTheWholeProduct() throws Exception {
        ok(call("POST", "/api/catalog/products", Map.of("name", "First", "sellingPrice", 10, "variants", List.of(Map.of("sku", "RB-1", "barcode", "555")))), 201);
        int products = count("select count(*) from catalog_product"), variants = count("select count(*) from catalog_variant");
        // second variant collides with an existing SKU: the product row and the first variant must not survive
        ok(call("POST", "/api/catalog/products", Map.of("name", "Second", "sellingPrice", 10, "variants", List.of(Map.of("sku", "RB-2"), Map.of("sku", "rb-1")))), 409);
        assertThat(count("select count(*) from catalog_product")).isEqualTo(products);
        assertThat(count("select count(*) from catalog_variant")).isEqualTo(variants);
        // duplicate barcode is refused the same way
        ok(call("POST", "/api/catalog/products", Map.of("name", "Third", "sellingPrice", 10, "variants", List.of(Map.of("sku", "RB-3", "barcode", "555")))), 409);
        assertThat(count("select count(*) from catalog_product")).isEqualTo(products);
        // duplicates inside one request
        ok(call("POST", "/api/catalog/products", Map.of("name", "Fourth", "sellingPrice", 10, "variants", List.of(Map.of("sku", "X-1"), Map.of("sku", "x-1")))), 409);
        assertThat(count("select count(*) from catalog_product")).isEqualTo(products);
    }

    @Test @Order(2)
    void variantPriceIsValidatedAgainstMrpAndRoundTrips() throws Exception {
        ok(call("POST", "/api/catalog/products", Map.of("name", "Priced", "sellingPrice", 90, "mrp", 100, "variants", List.of(Map.of("sku", "PR-1", "price", 120)))), 400);
        var p = ok(call("POST", "/api/catalog/products", Map.of("name", "Priced", "sellingPrice", 90, "mrp", 100, "variants", List.of(Map.of("sku", "PR-1", "price", 95), Map.of("sku", "PR-2", "size", "9")))), 201);
        assertThat(p.get("variants").get(0).get("price").decimalValue()).isEqualByComparingTo("95");
        assertThat(p.get("variants").get(1).get("price").isNull()).isTrue();
        long vid = p.get("variants").get(0).get("id").asLong();
        ok(call("PUT", "/api/catalog/variants/" + vid, Map.of("price", -1)), 400);
        var u = ok(call("PUT", "/api/catalog/variants/" + vid, Map.of("price", 80)), 200);
        assertThat(u.get("variants").get(0).get("price").decimalValue()).isEqualByComparingTo("80");
    }

    @Test @Order(3)
    void imageUploadChecksTypeAndSizeAndServesPublicly() throws Exception {
        long pid = jdbc.queryForObject("select id from catalog_product where name = 'Priced'", Long.class);
        String url = "/api/catalog/products/" + pid + "/images";
        mvc.perform(post(url).header("Authorization", "Bearer " + token).contentType("image/png").content(PNG)).andExpect(status().isCreated());
        mvc.perform(post(url).header("Authorization", "Bearer " + token).contentType("text/plain").content("not an image".getBytes())).andExpect(status().isUnsupportedMediaType());
        mvc.perform(post(url).header("Authorization", "Bearer " + token).contentType("image/png").content(concat(PNG, new byte[5 * 1024 * 1024]))).andExpect(status().isPayloadTooLarge());
        mvc.perform(post(url).contentType("image/png").content(PNG)).andExpect(status().isUnauthorized());
        assertThat(count("select count(*) from catalog_image where product_id = " + pid)).isEqualTo(1);
        String id = jdbc.queryForObject("select id::text from catalog_image where product_id = " + pid, String.class);
        mvc.perform(get("/api/catalog/images/" + id)).andExpect(status().isOk()).andExpect(header().string("X-Content-Type-Options", "nosniff"));
        mvc.perform(delete(url + "/" + id).header("Authorization", "Bearer " + token)).andExpect(status().isNoContent());
        assertThat(count("select count(*) from catalog_image where product_id = " + pid)).isZero();
    }

    @Test @Order(4)
    void kpisReconcileWithTheUnderlyingInvoices() throws Exception {
        // synthetic invoices on a date no other test uses; removed afterwards
        jdbc.update("delete from invoice where invoice_id between 9000001 and 9000009");
        jdbc.update("insert into invoice(invoice_id, started_at, status, sub_total, grand_total) values (9000001,'2001-01-01 10:00','C',100.00,108.00),(9000002,'2001-01-01 11:00','C',50.50,54.54),(9000003,'2001-01-01 12:00','C',-30.00,-32.40),(9000004,'2001-01-01 13:00','O',70.00,75.60)");
        jdbc.update("insert into invoice_line(invoice_id, line_number, item_id, quantity, original_price, discount_amt) values (9000001,1,'T1',3,35.00,5.00),(9000002,1,'T1',1,50.50,0),(9000003,1,'T1',-1,30.00,0)");
        try {
            var k = ok(call("GET", "/api/kpis?range=custom&from=2001-01-01&to=2001-01-01", null), 200).get("current");
            assertThat(k.get("orders").asInt()).isEqualTo(2);                                         // the open invoice is not a sale
            assertThat(k.get("sales_pretax").decimalValue()).isEqualByComparingTo("150.50");
            assertThat(k.get("returns_pretax").decimalValue()).isEqualByComparingTo("30.00");
            assertThat(k.get("net_sales").decimalValue()).isEqualByComparingTo("120.50");            // sales - returns
            assertThat(k.get("gross_sales").decimalValue()).isEqualByComparingTo("155.50");          // + discounts
            assertThat(k.get("avg_order_value").decimalValue()).isEqualByComparingTo("75.25");       // 150.50 / 2
            assertThat(k.get("units_sold").asInt()).isEqualTo(4);
            assertThat(k.get("units_returned").asInt()).isEqualTo(-1);
            assertThat(k.get("open_invoices").asInt()).isEqualTo(1);
            assertThat(k.get("sales_pretax").decimalValue()).isEqualByComparingTo(jdbc.queryForObject("select sum(sub_total) from invoice where kind='SALE' and status='C' and sale_date='2001-01-01'", java.math.BigDecimal.class));
        } finally { jdbc.update("delete from invoice where invoice_id between 9000001 and 9000009"); }
    }
}
