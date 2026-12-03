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
 * Drill-down reports against the real workbook. Totals are checked three ways: level against level, drill API against the
 * existing KPI API, and drill API against SQL written independently here on the raw tables.
 * Needs KF_WORKBOOK and a database whose name contains "test" (KF_TEST_DB_URL); skipped otherwise.
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class DrillDownIntegrationTest {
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
        r.add("app.timezone", () -> "America/Chicago");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    static String token;

    @BeforeEach
    void ready() throws Exception {
        Assertions.assertTrue(DB.contains("test"), "Refusing to run against a database whose name does not contain 'test'");
        assumeTrue(WORKBOOK != null && Files.exists(Path.of(WORKBOOK)), "KF_WORKBOOK not set");
        if (token == null) {
            var res = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"owner\",\"password\":\"correct-horse-battery\"}")).andReturn();
            if (res.getResponse().getStatus() != 200) throw new IllegalStateException("login failed: owner account must exist in the test database");
            token = json.readTree(res.getResponse().getContentAsString()).get("token").asText();
        }
        if (jdbc.queryForObject("select count(*) from invoice", Integer.class) == 0) {
            mvc.perform(multipart("/api/import").file(new MockMultipartFile("file", "Kicks and Fits Sales data.xlsx", "application/octet-stream", Files.readAllBytes(Path.of(WORKBOOK))))
                    .header("Authorization", "Bearer " + token)).andExpect(status().isOk());
        }
    }

    JsonNode api(String url) throws Exception {
        return json.readTree(mvc.perform(get(url).header("Authorization", "Bearer " + token)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    double sum(JsonNode rows, String f) { double t = 0; for (var r : rows) t += r.get(f).asDouble(); return t; }

    @Test @Order(1)
    void requiresOwnerAndValidatesInput() throws Exception {
        mvc.perform(get("/api/drill/summary?range=all")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/drill/breakdown?level=bogus&range=all").header("Authorization", "Bearer " + token)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/drill/breakdown?level=product&range=all&sort=drop%20table").header("Authorization", "Bearer " + token)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/drill/summary?range=all&grain=century").header("Authorization", "Bearer " + token)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/drill/transactions?range=custom").header("Authorization", "Bearer " + token)).andExpect(status().isBadRequest());
    }

    @Test @Order(2)
    void summaryMatchesIndependentSqlAndKpiApi() throws Exception {
        var s = api("/api/drill/summary?range=all").get("kpis");
        double revenue = jdbc.queryForObject("select sum(l.quantity * l.original_price - l.discount_amt) from invoice_line l join invoice i using (invoice_id) where i.status = 'C' and i.sub_total > 0", Double.class);
        double returns = jdbc.queryForObject("select -sum(l.quantity * l.original_price - l.discount_amt) from invoice_line l join invoice i using (invoice_id) where i.status = 'C' and i.sub_total < 0", Double.class);
        assertThat(s.get("revenue").asDouble()).isEqualTo(revenue, org.assertj.core.api.Assertions.within(0.005));
        assertThat(s.get("returns").asDouble()).isEqualTo(returns, org.assertj.core.api.Assertions.within(0.005));
        assertThat(s.get("net").asDouble()).isEqualTo(revenue - returns, org.assertj.core.api.Assertions.within(0.01));
        assertThat(s.get("units_sold").asInt()).isEqualTo(jdbc.queryForObject("select sum(l.quantity) from invoice_line l join invoice i using (invoice_id) where i.status = 'C' and i.sub_total > 0", Integer.class));
        assertThat(s.get("orders").asInt()).isEqualTo(jdbc.queryForObject("select count(*) from invoice where status = 'C' and sub_total > 0", Integer.class));
        // the older KPI API works from invoice sub-totals; line-level rounding may differ by a few cents only
        var k = api("/api/kpis?range=all").get("current");
        assertThat(s.get("revenue").asDouble()).isEqualTo(k.get("sales_pretax").asDouble(), org.assertj.core.api.Assertions.within(1.0));
        assertThat(s.get("orders").asInt()).isEqualTo(k.get("orders").asInt());
        assertThat(s.get("units_sold").asInt()).isEqualTo(k.get("units_sold").asInt());
    }

    @Test @Order(3)
    void everyLevelAddsUpToTheSameTotals() throws Exception {
        double rev = api("/api/drill/summary?range=all").get("kpis").get("revenue").asDouble();
        for (String level : new String[]{"department", "category", "product"}) {
            var b = api("/api/drill/breakdown?range=all&level=" + level);
            assertThat(sum(b.get("rows"), "revenue")).as(level + " revenue sums to total").isEqualTo(rev, org.assertj.core.api.Assertions.within(0.01));
            assertThat(sum(b.get("rows"), "share_pct")).as(level + " shares sum to 100").isEqualTo(100.0, org.assertj.core.api.Assertions.within(0.5));
        }
        // drilling into one department: its categories add up to that department's figure
        var dep = api("/api/drill/breakdown?range=all&level=department").get("rows").get(0);
        var cats = api("/api/drill/breakdown?range=all&level=category&department=" + dep.get("key").asText());
        assertThat(sum(cats.get("rows"), "revenue")).isEqualTo(dep.get("revenue").asDouble(), org.assertj.core.api.Assertions.within(0.01));
        var cat = cats.get("rows").get(0);
        var prods = api("/api/drill/breakdown?range=all&level=product&department=" + dep.get("key").asText() + "&category=" + cat.get("key").asText());
        assertThat(sum(prods.get("rows"), "revenue")).isEqualTo(cat.get("revenue").asDouble(), org.assertj.core.api.Assertions.within(0.01));
    }

    @Test @Order(4)
    void transactionsAreTheLinesBehindTheFigure() throws Exception {
        var prod = api("/api/drill/breakdown?range=all&level=product").get("rows").get(0);
        String sku = prod.get("key").asText();
        var t = api("/api/drill/transactions?range=all&product=" + sku + "&size=200&kind=SALE");
        assertThat(t.get("totals").get("sales").asDouble()).isEqualTo(prod.get("revenue").asDouble(), org.assertj.core.api.Assertions.within(0.01));
        assertThat(t.get("total").asInt()).isEqualTo(jdbc.queryForObject("select count(*) from invoice_line l join invoice i using (invoice_id) where i.status = 'C' and i.sub_total > 0 and l.item_id = ?", Integer.class, sku));
        for (var r : t.get("rows")) assertThat(r.get("sku").asText()).isEqualTo(sku);
        // pagination: pages are disjoint and cover the total
        var p0 = api("/api/drill/transactions?range=all&size=50&page=0&sort=invoice&dir=desc");
        var p1 = api("/api/drill/transactions?range=all&size=50&page=1&sort=invoice&dir=desc");
        assertThat(p0.get("rows").size()).isEqualTo(50);
        assertThat(p0.get("rows").get(49).get("invoice_id").asLong()).isGreaterThanOrEqualTo(p1.get("rows").get(0).get("invoice_id").asLong());
        assertThat(p0.get("total").asLong()).isEqualTo(jdbc.queryForObject("select count(*) from invoice_line l join invoice i using (invoice_id) where i.status = 'C'", Long.class));
    }

    @Test @Order(5)
    void dateRangeFiltersAndOpenInvoicesAreExcluded() throws Exception {
        var all = api("/api/drill/summary?range=all").get("kpis").get("revenue").asDouble();
        var y = api("/api/drill/summary?range=custom&from=2019-01-01&to=2019-12-31").get("kpis").get("revenue").asDouble();
        assertThat(y).isLessThan(all);
        assertThat(y).isEqualTo(jdbc.queryForObject("select coalesce(sum(l.quantity * l.original_price - l.discount_amt),0) from invoice_line l join invoice i using (invoice_id) where i.status = 'C' and i.sub_total > 0 and i.sale_date between '2019-01-01' and '2019-12-31'", Double.class), org.assertj.core.api.Assertions.within(0.01));
        // an open (unpaid) invoice never appears
        Long open = jdbc.queryForObject("select min(invoice_id) from invoice where status = 'O'", Long.class);
        if (open != null) assertThat(api("/api/drill/transactions?range=all&q=" + open).get("total").asInt()).isZero();
    }

    @Test @Order(6)
    void inventoryAndMovementAreHonestAboutMissingData() throws Exception {
        var inv = api("/api/drill/inventory?level=department");
        assertThat(sum(inv.get("rows"), "products")).isEqualTo(jdbc.queryForObject("select count(*) from product", Double.class));
        assertThat(inv.get("notes").toString()).contains("valuation").contains("reorder");
        var mv = api("/api/drill/movement?range=all&grain=year");
        assertThat(mv.get("unavailable").asText()).contains("Opening stock");
        assertThat(sum(mv.get("periods"), "units_sold")).isEqualTo(api("/api/drill/summary?range=all").get("kpis").get("units_sold").asDouble());
        var caps = api("/api/drill/summary?range=all").get("capabilities").get("unavailable");
        assertThat(caps.has("colour")).isTrue();
    }

    @Test @Order(7)
    void csvExportHasHeaderAndNeutralisesFormulas() throws Exception {
        var res = mvc.perform(get("/api/drill/transactions/export?range=all&size=1").header("Authorization", "Bearer " + token)).andExpect(status().isOk()).andReturn();
        String body = res.getResponse().getContentAsString();
        assertThat(body).contains("invoice_id,line_number,started_at,sku,product");
        assertThat(body.split("\r\n").length).isEqualTo(1 + jdbc.queryForObject("select count(*) from invoice_line l join invoice i using (invoice_id) where i.status = 'C'", Integer.class));
        assertThat(com.kicksfits.dashboard.api.DrillController.csv("=HYPERLINK(\"x\")")).startsWith("\"'=");
    }
}
