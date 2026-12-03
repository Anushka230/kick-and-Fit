package com.kicksfits.dashboard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kicksfits.dashboard.security.OwnerBootstrap;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** Customers and loyalty tags. Builds its own invoices, so it needs only a PostgreSQL test database (name must contain "test"). */
@SpringBootTest
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class CustomerLoyaltyTest {
    static final String DB = System.getenv().getOrDefault("KF_TEST_DB_URL", "jdbc:postgresql://localhost:5452/kicksfits_test");
    static final String CONNECTOR_KEY = "connector-key-connector-key-1234";
    static final long BASE = 990_000_000_000L;

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", () -> DB);
        r.add("spring.datasource.username", () -> System.getenv().getOrDefault("DB_USERNAME", "kicksfits"));
        r.add("spring.datasource.password", () -> System.getenv().getOrDefault("DB_PASSWORD", "devpass"));
        r.add("app.jwt-secret", () -> "test-secret-test-secret-test-secret-123456");
        r.add("app.owner-username", () -> "owner");
        r.add("app.owner-password", () -> "correct-horse-battery");
        r.add("app.connector-key", () -> CONNECTOR_KEY);
        r.add("app.timezone", () -> "America/Chicago");
        r.add("loyalty.repeat-min-orders", () -> "2");
        r.add("loyalty.loyal-min-orders", () -> "4");
        r.add("loyalty.loyal-min-spend", () -> "1000");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired OwnerBootstrap bootstrap;
    static String token;
    static long inv = BASE;

    @BeforeEach
    void ready() throws Exception {
        Assertions.assertTrue(DB.contains("test"), "Refusing to run against a database whose name does not contain 'test'");
        if (token == null) {
            if (jdbc.queryForObject("select count(*) from app_user", Integer.class) == 0) bootstrap.run(null);
            jdbc.execute("delete from login_throttle");
            var res = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"owner\",\"password\":\"correct-horse-battery\"}")).andExpect(status().isOk()).andReturn();
            token = json.readTree(res.getResponse().getContentAsString()).get("token").asText();
            cleanup();
        }
    }

    @AfterAll
    static void tearDown(@Autowired JdbcTemplate jdbc) {
        jdbc.execute("delete from invoice where invoice_id between " + BASE + " and " + (BASE + 999));
        jdbc.execute("delete from customer");
    }

    void cleanup() {
        jdbc.execute("delete from invoice where invoice_id between " + BASE + " and " + (BASE + 999));
        jdbc.execute("delete from customer");
    }

    /** A closed invoice: positive sub_total = sale, negative = return. */
    long invoice(String status, double subTotal) {
        long id = ++inv;
        jdbc.update("insert into invoice(invoice_id, started_at, status, sub_total, grand_total) values (?, now(), ?, ?, ?)", id, status, subTotal, subTotal);
        return id;
    }

    JsonNode call(org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder rb, int expect) throws Exception {
        var res = mvc.perform(rb.header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)).andExpect(status().is(expect)).andReturn();
        String body = res.getResponse().getContentAsString();
        return body.isEmpty() ? null : json.readTree(body);
    }

    long createCustomer(String name, String phone) throws Exception {
        return call(post("/api/customers").content("{\"name\":\"" + name + "\",\"phone\":\"" + phone + "\"}"), 201).get("id").asLong();
    }

    void attach(long invoiceId, Long customerId) throws Exception {
        call(post("/api/customers/attach").content("{\"invoiceId\":" + invoiceId + ",\"customerId\":" + customerId + "}"), 200);
    }

    String tag(long customerId) throws Exception { return call(get("/api/customers/" + customerId), 200).get("tag").asText(); }

    @Test @Order(1)
    void requiresOwner() throws Exception {
        mvc.perform(get("/api/customers")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/customers").contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());
    }

    @Test @Order(2)
    void validatesAndNormalisesPhone_andPreventsDuplicates() throws Exception {
        long id = createCustomer("Asha Rao", "+91 98765-43210");
        assertThat(call(get("/api/customers/" + id), 200).get("phone").asText()).isEqualTo("+919876543210");
        call(post("/api/customers").content("{\"name\":\"Other\",\"phone\":\"+91 (98765) 43210\"}"), 409);   // same number, different formatting
        call(post("/api/customers").content("{\"name\":\"X\",\"phone\":\"12345\"}"), 400);                    // too short
        call(post("/api/customers").content("{\"name\":\"X\",\"phone\":\"abc1234567\"}"), 400);               // letters
        call(post("/api/customers").content("{\"name\":\"\",\"phone\":\"9876501234\"}"), 400);                // no name
        call(post("/api/customers").content("{\"name\":\"X\",\"phone\":\"9876501234\",\"email\":\"nope\"}"), 400);
        assertThat(tag(id)).isEqualTo("NONE");
    }

    @Test @Order(3)
    void tagFollowsClosedSaleCount_andIgnoresReturnsAndOpenInvoices() throws Exception {
        long c = createCustomer("Ben Cole", "9000000001");
        attach(invoice("C", 100), c);
        assertThat(tag(c)).isEqualTo("NEW");
        attach(invoice("C", 120), c);
        assertThat(tag(c)).isEqualTo("REPEAT");
        attach(invoice("C", -50), c);          // a return does not count as an order
        attach(invoice("O", 80), c);           // an unpaid (open) invoice does not count
        assertThat(tag(c)).isEqualTo("REPEAT");
        var d = call(get("/api/customers/" + c), 200);
        assertThat(d.get("orders").asInt()).isEqualTo(2);
        assertThat(d.get("spend").asDouble()).isEqualTo(220.0);
        attach(invoice("C", 60), c);
        assertThat(tag(c)).isEqualTo("REPEAT");   // 3 orders, below loyal-min-orders 4
        attach(invoice("C", 30), c);
        assertThat(tag(c)).isEqualTo("LOYAL");    // 4 orders
        assertThat(call(get("/api/customers/" + c + "?size=3"), 200).get("purchases").get("total").asInt()).isEqualTo(6);  // history lists every attached invoice
    }

    @Test @Order(4)
    void spendThresholdAlsoMakesLoyal() throws Exception {
        long c = createCustomer("Big Spender", "9000000002");
        attach(invoice("C", 1500), c);
        assertThat(tag(c)).isEqualTo("LOYAL");     // one order but spend >= 1000
    }

    @Test @Order(5)
    void listFiltersSearchesSortsAndSummarises() throws Exception {
        var all = call(get("/api/customers?size=100"), 200);
        assertThat(all.get("total").asInt()).isEqualTo(3);
        var loyal = call(get("/api/customers?tag=LOYAL"), 200);
        assertThat(loyal.get("total").asInt()).isEqualTo(2);
        assertThat(call(get("/api/customers?tag=NONE"), 200).get("total").asInt()).isEqualTo(1);
        assertThat(call(get("/api/customers?q=98765-432"), 200).get("total").asInt()).isEqualTo(1);       // search by phone ignores formatting
        assertThat(call(get("/api/customers?q=spender"), 200).get("rows").get(0).get("name").asText()).isEqualTo("Big Spender");
        assertThat(call(get("/api/customers?sort=spend&dir=desc"), 200).get("rows").get(0).get("name").asText()).isEqualTo("Big Spender");
        call(get("/api/customers?tag=GOLD"), 400);
        var s = call(get("/api/customers/summary"), 200);
        assertThat(s.get("customers").asInt()).isEqualTo(3);
        assertThat(s.get("loyal_customers").asInt()).isEqualTo(2);
        assertThat(s.get("no_orders_yet").asInt()).isEqualTo(1);
        assertThat(s.get("identified_sales").asInt()).isEqualTo(5);   // 4 + 1 closed sales attached; return/open excluded
        assertThat(s.get("rules").get("text").asText()).contains("LOYAL");
    }

    @Test @Order(6)
    void orderDetailShowsCustomer_andDetachWorks() throws Exception {
        long c = createCustomer("Detach Me", "9000000003");
        long i = invoice("C", 10);
        attach(i, c);
        var order = call(get("/api/orders/" + i), 200);
        assertThat(order.get("customer").get("name").asText()).isEqualTo("Detach Me");
        assertThat(order.get("customer").get("tag").asText()).isEqualTo("NEW");
        call(post("/api/customers/attach").content("{\"invoiceId\":" + i + ",\"customerId\":null}"), 200);
        assertThat(call(get("/api/orders/" + i), 200).get("customer").isNull()).isTrue();
        call(post("/api/customers/attach").content("{\"invoiceId\":" + i + ",\"customerId\":999999}"), 404);
        call(post("/api/customers/attach").content("{\"invoiceId\":1,\"customerId\":" + c + "}"), 404);   // unknown invoice
    }

    @Test @Order(7)
    void customerSurvivesPosReimport() throws Exception {
        long c = createCustomer("Stays Linked", "9000000004");
        long i = invoice("C", 40);
        attach(i, c);
        // the connector re-sends the same invoice (as an import would): customer_ref must not be touched, POS fields are updated
        String batch = "{\"invoices\":[{\"invoiceId\":" + i + ",\"customerId\":0,\"startedAt\":\"2026-01-02T10:00:00\",\"status\":\"C\",\"subTotal\":45,\"taxReported\":0,\"grandTotal\":45}]}";
        mvc.perform(post("/api/connector/batch").header("X-Connector-Key", CONNECTOR_KEY).contentType(MediaType.APPLICATION_JSON).content(batch)).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("select customer_ref from invoice where invoice_id = ?", Long.class, i)).isEqualTo(c);
        assertThat(jdbc.queryForObject("select sub_total from invoice where invoice_id = ?", java.math.BigDecimal.class, i).intValue()).isEqualTo(45);
    }

    @Test @Order(8)
    void updateAndDeleteKeepInvoices() throws Exception {
        long c = createCustomer("Old Name", "9000000005");
        long i = invoice("C", 15);
        attach(i, c);
        var u = call(put("/api/customers/" + c).content("{\"name\":\"New Name\",\"phone\":\"9000000005\",\"email\":\"a@b.co\",\"notes\":\"VIP\"}"), 200);
        assertThat(u.get("name").asText()).isEqualTo("New Name");
        long other = createCustomer("Other", "9000000006");
        call(put("/api/customers/" + other).content("{\"name\":\"Other\",\"phone\":\"9000000005\"}"), 409);   // cannot take someone else's number
        call(delete("/api/customers/" + c), 204);
        call(get("/api/customers/" + c), 404);
        assertThat(jdbc.queryForObject("select count(*) from invoice where invoice_id = ?", Integer.class, i)).isEqualTo(1);   // the sale is kept
        assertThat(jdbc.queryForObject("select customer_ref from invoice where invoice_id = ?", Long.class, i)).isNull();
        call(delete("/api/customers/" + c), 404);
    }
}
