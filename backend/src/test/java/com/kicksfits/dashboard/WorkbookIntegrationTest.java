package com.kicksfits.dashboard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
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

/**
 * End-to-end test against the REAL workbook and a PostgreSQL test database.
 * Expected figures were calculated independently with pandas straight from the workbook (see docs/RECONCILIATION.md).
 * Set KF_WORKBOOK to the .xlsx path (it is not stored in the repository) and KF_TEST_DB_URL to a database whose name contains "test".
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class WorkbookIntegrationTest {

    static final String DB = System.getenv().getOrDefault("KF_TEST_DB_URL", "jdbc:postgresql://localhost:5452/kicksfits_test");
    static final String WORKBOOK = System.getenv("KF_WORKBOOK");

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", () -> DB);
        r.add("spring.datasource.username", () -> System.getenv().getOrDefault("DB_USERNAME", "kicksfits"));
        r.add("spring.datasource.password", () -> System.getenv().getOrDefault("DB_PASSWORD", "devpass"));
        r.add("app.jwt-secret", () -> "test-secret-test-secret-test-secret-123456");
        r.add("app.owner-username", () -> "owner");
        r.add("app.owner-password", () -> "correct-horse-battery");
        r.add("app.connector-key", () -> "connector-key-connector-key-1234");
        r.add("app.timezone", () -> "America/Chicago");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    static String token;
    static boolean cleaned;

    @BeforeEach
    void guard() throws Exception {
        Assertions.assertTrue(DB.contains("test"), "Refusing to run against a database whose name does not contain 'test'");
        assumeTrue(WORKBOOK != null && Files.exists(Path.of(WORKBOOK)), "KF_WORKBOOK not set");
        if (!cleaned) {
            jdbc.execute("truncate invoice, product, department, ref_entity, import_run, sync_log restart identity cascade");
            jdbc.execute("update sync_state set value = '0' where key = 'data_version'");
            cleaned = true;
        }
    }

    JsonNode api(String url) throws Exception {
        return json.readTree(mvc.perform(get(url).header("Authorization", "Bearer " + token)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    @Test @Order(1)
    void authIsRequiredAndWrongPasswordRejected() throws Exception {
        mvc.perform(get("/api/kpis")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"owner\",\"password\":\"nope-nope-nope\"}")).andExpect(status().isUnauthorized());
        var res = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"owner\",\"password\":\"correct-horse-battery\"}")).andExpect(status().isOk()).andReturn();
        token = json.readTree(res.getResponse().getContentAsString()).get("token").asText();
        mvc.perform(get("/api/kpis").header("Authorization", "Bearer " + token)).andExpect(status().isOk());
    }

    @Test @Order(2)
    void rejectsNonWorkbookUploads() throws Exception {
        mvc.perform(multipart("/api/import").file(new MockMultipartFile("file", "x.xlsx", "application/octet-stream", "not a zip".getBytes())).header("Authorization", "Bearer " + token))
                .andExpect(status().isBadRequest());
        mvc.perform(multipart("/api/import").file(new MockMultipartFile("file", "x.csv", "text/csv", "a,b".getBytes())).header("Authorization", "Bearer " + token))
                .andExpect(status().isBadRequest());
    }

    @Test @Order(3)
    void importsWholeWorkbookAndReconciles() throws Exception {
        byte[] bytes = Files.readAllBytes(Path.of(WORKBOOK));
        var res = mvc.perform(multipart("/api/import").file(new MockMultipartFile("file", "Kicks and Fits Sales data.xlsx", "application/octet-stream", bytes))
                .header("Authorization", "Bearer " + token)).andExpect(status().isOk()).andReturn();
        JsonNode out = json.readTree(res.getResponse().getContentAsString());
        assertThat(out.get("status").asText()).isEqualTo("SUCCEEDED");
        JsonNode merge = out.get("summary").get("merge");
        assertThat(merge.get("InvoiceMaster").get("inserted").asInt()).isEqualTo(8449);
        assertThat(merge.get("InvoiceItems").get("inserted").asInt()).isEqualTo(11049);
        assertThat(merge.get("InvoicePayment").get("inserted").asInt()).isEqualTo(8430);
        assertThat(merge.get("tblItemMaster").get("inserted").asInt()).isEqualTo(33);
        assertThat(merge.get("tblDepartment").get("inserted").asInt()).isEqualTo(5);
        assertThat(merge.get("tblEntity").get("inserted").asInt()).isEqualTo(1651);
        assertThat(out.get("summary").get("rejected").asInt()).isZero();
        assertThat(out.get("summary").get("reconciliation").get("allMatch").asBoolean()).as("source totals equal database totals").isTrue();
        assertThat(jdbc.queryForObject("select count(*) from invoice", Integer.class)).isEqualTo(8449);
        // 3 payments belong to invoices that are not in the workbook: kept unlinked, never dropped
        assertThat(jdbc.queryForObject("select count(*) from payment where invoice_id is null", Integer.class)).isEqualTo(3);
        // 39 lines use item ids that are not in the item master: kept, unmapped
        assertThat(jdbc.queryForObject("select count(*) from invoice_line where product_id is null", Integer.class)).isEqualTo(39);
    }

    @Test @Order(4)
    void sameFileIsNotImportedTwice_andForcedReimportChangesNothing() throws Exception {
        byte[] bytes = Files.readAllBytes(Path.of(WORKBOOK));
        var dup = json.readTree(mvc.perform(multipart("/api/import").file(new MockMultipartFile("file", "again.xlsx", "application/octet-stream", bytes))
                .header("Authorization", "Bearer " + token)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(dup.get("duplicate").asBoolean()).isTrue();
        var forced = json.readTree(mvc.perform(multipart("/api/import").file(new MockMultipartFile("file", "again.xlsx", "application/octet-stream", bytes)).param("force", "true")
                .header("Authorization", "Bearer " + token)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        JsonNode merge = forced.get("summary").get("merge");
        for (String sheet : new String[]{"InvoiceMaster", "InvoiceItems", "InvoicePayment", "tblItemMaster"}) {
            assertThat(merge.get(sheet).get("inserted").asInt()).as(sheet + " inserted").isZero();
            assertThat(merge.get(sheet).get("updated").asInt()).as(sheet + " updated").isZero();
        }
        assertThat(jdbc.queryForObject("select count(*) from invoice", Integer.class)).isEqualTo(8449);
        assertThat(jdbc.queryForObject("select count(*) from payment", Integer.class)).isEqualTo(8430);
    }

    @Test @Order(5)
    void allTimeKpisMatchIndependentCalculation() throws Exception {
        JsonNode k = api("/api/kpis?range=all").get("current");
        assertThat(k.get("orders").asInt()).isEqualTo(8124);
        assertThat(k.get("return_invoices").asInt()).isEqualTo(53);
        assertThat(k.get("open_invoices").asInt()).isEqualTo(270);
        assertThat(k.get("sales_pretax").decimalValue()).isEqualByComparingTo("1199351.53");
        assertThat(k.get("returns_pretax").decimalValue()).isEqualByComparingTo("6481.00");
        assertThat(k.get("net_sales").decimalValue()).isEqualByComparingTo("1192870.53");
        assertThat(k.get("sales_with_tax").decimalValue()).isEqualByComparingTo("1235417.66");
        assertThat(k.get("discounts").decimalValue()).isEqualByComparingTo("220.25");
        assertThat(k.get("units_sold").asInt()).isEqualTo(10957);
        assertThat(k.get("units_returned").asInt()).isEqualTo(64);
        assertThat(k.get("payments_received").decimalValue()).isEqualByComparingTo("1237014.81");
        assertThat(k.get("payments_refunded").decimalValue()).isEqualByComparingTo("6720.60");
        assertThat(k.get("inventory_value").isNull()).as("inventory value is not invented").isTrue();
        // gross - discounts = sales pre-tax, and sales - returns = net sales
        assertThat(k.get("gross_sales").decimalValue().subtract(k.get("discounts").decimalValue())).isEqualByComparingTo(k.get("sales_pretax").decimalValue());
    }

    @Test @Order(6)
    void dateFilterAndPaymentSplitAreCorrect() throws Exception {
        JsonNode y = api("/api/kpis?range=custom&from=2025-01-01&to=2025-12-31").get("current");
        assertThat(y.get("orders").asInt()).isEqualTo(5347);
        assertThat(y.get("sales_pretax").decimalValue()).isEqualByComparingTo("764853.74");
        JsonNode pay = api("/api/payments/summary?range=all");
        java.math.BigDecimal cash = null, card = null;
        for (JsonNode t : pay.get("by_type")) {
            if (t.get("pay_type").asText().equals("CASH")) cash = t.get("net").decimalValue();
            if (t.get("pay_type").asText().equals("CARD")) card = t.get("net").decimalValue();
        }
        assertThat(cash).isEqualByComparingTo("339499.72");
        assertThat(card).isEqualByComparingTo("890794.49");
        // series totals add up to the KPI total
        java.math.BigDecimal sum = java.math.BigDecimal.ZERO;
        for (JsonNode p : api("/api/sales/series?range=all&granularity=month")) sum = sum.add(p.get("sales").decimalValue());
        assertThat(sum).isEqualByComparingTo("1199351.53");
        mvc.perform(get("/api/kpis?range=custom&from=2025-05-01&to=2025-01-01").header("Authorization", "Bearer " + token)).andExpect(status().isBadRequest());
    }

    @Test @Order(7)
    void ordersPaginateFilterAndOpenWithRelations() throws Exception {
        JsonNode p0 = api("/api/orders?range=all&size=25&page=0");
        assertThat(p0.get("total").asInt()).isEqualTo(8449);
        assertThat(p0.get("rows")).hasSize(25);
        assertThat(api("/api/orders?range=all&size=25&page=1").get("rows").get(0).get("invoice_id").asLong()).isNotEqualTo(p0.get("rows").get(0).get("invoice_id").asLong());
        assertThat(api("/api/orders?range=all&kind=RETURN&status=closed").get("total").asInt()).isEqualTo(53);
        assertThat(api("/api/orders?range=all&status=open").get("total").asInt()).isEqualTo(270);
        assertThat(api("/api/orders?range=all&q=18071600002").get("total").asInt()).isEqualTo(1);
        assertThat(api("/api/orders?range=all&min=1000&payType=CARD").get("total").asInt()).isPositive();
        JsonNode o = api("/api/orders/18071600002");
        assertThat(o.get("lines")).hasSize(1);
        assertThat(o.get("lines").get(0).get("item_id").asText()).isEqualTo("700256933342");
        assertThat(o.get("payments")).hasSize(2);
        mvc.perform(get("/api/orders/1").header("Authorization", "Bearer " + token)).andExpect(status().isNotFound());
    }

    @Test @Order(8)
    void unsupportedFeaturesAreReportedNotInvented() throws Exception {
        JsonNode c = api("/api/meta/capabilities");
        assertThat(c.get("size").get("available").asBoolean()).isFalse();
        assertThat(c.get("colour").get("available").asBoolean()).isFalse();
        assertThat(c.get("margin").get("available").asBoolean()).isFalse();
        assertThat(c.get("customers").get("available").asBoolean()).isFalse();
        assertThat(api("/api/customers/summary").get("identified_sales").asInt()).isZero();   // POS exports every sale as walk-in; nothing is invented
        JsonNode inv = api("/api/inventory");
        assertThat(inv.get("inventory_value").isNull()).isTrue();
        assertThat(inv.get("low_stock_products").asInt()).isZero();
        assertThat(inv.get("negative_stock_products").asInt()).isGreaterThan(20);
    }

    @Test @Order(9)
    void assistantAnswersFromDataAndRefusesWhatItCannotKnow() throws Exception {
        JsonNode a = json.readTree(mvc.perform(post("/api/assistant").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"question\":\"What is our average order value?\"}")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(a.get("intent").asText()).isEqualTo("aov");
        assertThat(a.get("answer").asText()).contains("$147.63");   // 1199351.53 / 8124
        JsonNode s = json.readTree(mvc.perform(post("/api/assistant").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"question\":\"Which sizes are selling fastest?\"}")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(s.get("answer").asText()).contains("not available");
        JsonNode l = json.readTree(mvc.perform(post("/api/assistant").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"question\":\"Show the last 20 transactions\"}")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(l.get("rows")).hasSize(20);
        JsonNode u = json.readTree(mvc.perform(post("/api/assistant").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"question\":\"Will it rain tomorrow?\"}")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(u.get("intent").asText()).isEqualTo("unknown");
    }

    @Test @Order(10)
    void connectorIsKeyProtectedAndIdempotent() throws Exception {
        String batch = "{\"invoices\":[{\"invoiceId\":99000000001,\"storeId\":4,\"terminalId\":1,\"userId\":1,\"customerId\":0,\"startedAt\":\"2026-12-02T12:00:00\",\"status\":\"C\","
                + "\"subTotal\":100.00,\"taxReported\":10.00,\"grandTotal\":110.00,\"amtTendered\":110.00,\"amtChange\":0,\"balanceAmount\":0,\"discountAmount\":null,\"orderType\":\"Walkin\"}],"
                + "\"lines\":[{\"invoiceId\":99000000001,\"lineNumber\":1,\"itemId\":\"100025\",\"quantity\":1,\"costPerItem\":0,\"pricePerItem\":0,\"originalPrice\":100.00,\"discountPerc\":0,\"discountAmt\":0,\"taxPerc\":10}],"
                + "\"payments\":[{\"paymentId\":99000000001,\"invoiceId\":99000000001,\"payType\":\"CARD\",\"payAmount\":110.00,\"amtChange\":0,\"createdAt\":\"2026-12-02T12:01:00\",\"isVoid\":false}]}";
        mvc.perform(post("/api/connector/batch").contentType(MediaType.APPLICATION_JSON).content(batch)).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/connector/batch").header("X-Connector-Key", "wrong-key-wrong-key-wrong-key").contentType(MediaType.APPLICATION_JSON).content(batch)).andExpect(status().isUnauthorized());
        String v0 = api("/api/meta/version").get("version").asText();
        for (int i = 0; i < 2; i++) {
            mvc.perform(post("/api/connector/batch").header("X-Connector-Key", "connector-key-connector-key-1234").contentType(MediaType.APPLICATION_JSON).content(batch)).andExpect(status().isOk());
        }
        assertThat(jdbc.queryForObject("select count(*) from invoice where invoice_id = 99000000001", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from payment where payment_id = 99000000001", Integer.class)).isEqualTo(1);
        assertThat(api("/api/meta/version").get("version").asText()).as("data version advances so the dashboard refreshes").isNotEqualTo(v0);
        mvc.perform(get("/api/connector/watermark").header("X-Connector-Key", "connector-key-connector-key-1234")).andExpect(status().isOk());
        assertThat(api("/api/sync/logs")).hasSize(2);
        mvc.perform(get("/api/sync/logs")).andExpect(status().isUnauthorized());
    }
}
