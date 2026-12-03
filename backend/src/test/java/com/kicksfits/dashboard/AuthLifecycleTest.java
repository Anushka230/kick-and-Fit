package com.kicksfits.dashboard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kicksfits.dashboard.config.AppProps;
import com.kicksfits.dashboard.security.OwnerBootstrap;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** Owner authentication lifecycle. Needs only a PostgreSQL test database (name must contain "test"), not the workbook. */
@SpringBootTest
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class AuthLifecycleTest {
    static final String DB = System.getenv().getOrDefault("KF_TEST_DB_URL", "jdbc:postgresql://localhost:5452/kicksfits_test");
    static final String PW = "correct-horse-battery";

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", () -> DB);
        r.add("spring.datasource.username", () -> System.getenv().getOrDefault("DB_USERNAME", "kicksfits"));
        r.add("spring.datasource.password", () -> System.getenv().getOrDefault("DB_PASSWORD", "devpass"));
        r.add("app.jwt-secret", () -> "test-secret-test-secret-test-secret-123456");
        r.add("app.owner-username", () -> "owner");
        r.add("app.owner-password", () -> PW);
        r.add("app.timezone", () -> "America/Chicago");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired PasswordEncoder encoder;
    @Autowired OwnerBootstrap bootstrap;

    @BeforeEach
    void freshOwner() throws Exception {
        Assertions.assertTrue(DB.contains("test"), "Refusing to run against a database whose name does not contain 'test'");
        jdbc.execute("delete from login_throttle");
        jdbc.execute("delete from app_user");
        bootstrap.run(null);
    }

    @AfterAll
    static void leaveCleanState(@Autowired JdbcTemplate jdbc, @Autowired OwnerBootstrap bootstrap) throws Exception {
        jdbc.execute("delete from login_throttle");
        jdbc.execute("delete from app_user");
        bootstrap.run(null);
    }

    String login(String pw, int expect) throws Exception {
        var res = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"owner\",\"password\":\"" + pw + "\"}")).andExpect(status().is(expect)).andReturn();
        return expect == 200 ? json.readTree(res.getResponse().getContentAsString()).get("token").asText() : null;
    }

    int change(String token, String current, String next) throws Exception {
        return mvc.perform(post("/api/auth/password").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"currentPassword\":\"" + current + "\",\"newPassword\":\"" + next + "\"}")).andReturn().getResponse().getStatus();
    }

    @Test @Order(1)
    void loginWorksAndWrongPasswordIsRejected() throws Exception {
        String t = login(PW, 200);
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + t)).andExpect(status().isOk());
        login("nope-nope-nope", 401);
        mvc.perform(get("/api/kpis")).andExpect(status().isUnauthorized());
    }

    @Test @Order(2)
    void throttleLocksAfterFiveFailures_survivesRestart_andExpires() throws Exception {
        for (int i = 0; i < 5; i++) login("wrong-password-" + i, 401);
        login(PW, 429);                       // correct password is refused while locked
        // the lock lives in the database, not in memory: it is still there for any new application instance
        assertThat(jdbc.queryForObject("select count(*) from login_throttle where locked_until > now()", Integer.class)).isPositive();
        jdbc.update("update login_throttle set locked_until = now() - interval '1 minute', window_start = now() - interval '20 minutes'");
        login(PW, 200);                       // lock expired
        assertThat(jdbc.queryForObject("select count(*) from login_throttle", Integer.class)).isZero(); // success clears the counters
    }

    @Test @Order(3)
    void unknownUsernamesAreThrottledToo() throws Exception {
        for (int i = 0; i < 5; i++)
            mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"ghost\",\"password\":\"x-x-x-x-x-x\"}")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"ghost\",\"password\":\"x-x-x-x-x-x\"}")).andExpect(status().isTooManyRequests());
    }

    @Test @Order(4)
    void changePasswordInvalidatesOldTokensAndOldPassword() throws Exception {
        String old = login(PW, 200);
        assertThat(change(old, "not-the-password", "a-brand-new-password")).isEqualTo(401);
        assertThat(change(old, PW, "short")).isEqualTo(400);
        assertThat(change(old, PW, PW)).isEqualTo(400);
        var res = mvc.perform(post("/api/auth/password").header("Authorization", "Bearer " + old).contentType(MediaType.APPLICATION_JSON)
                .content("{\"currentPassword\":\"" + PW + "\",\"newPassword\":\"a-brand-new-password\"}")).andExpect(status().isOk()).andReturn();
        String fresh = json.readTree(res.getResponse().getContentAsString()).get("token").asText();
        // make the old token clearly older than the change (JWT iat has 1 s resolution)
        jdbc.update("update app_user set password_changed_at = now() + interval '1 minute'");
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + fresh)).andExpect(status().isUnauthorized()); // fresh is now "older" than the faked change time
        jdbc.update("update app_user set password_changed_at = now()");
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + fresh)).andExpect(status().isOk());
        login(PW, 401);
        login("a-brand-new-password", 200);
    }

    @Test @Order(5)
    void tokenIssuedBeforeAPasswordChangeIsRejected() throws Exception {
        String old = login(PW, 200);
        jdbc.update("update app_user set password_changed_at = now() + interval '30 seconds'");
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + old)).andExpect(status().isUnauthorized());
    }

    @Test @Order(6)
    void ownerPasswordResetSwitchReplacesPasswordAndClearsLocks() throws Exception {
        for (int i = 0; i < 5; i++) login("wrong-password-" + i, 401);
        var reset = new OwnerBootstrap(jdbc, encoder, new AppProps("x".repeat(40), 480, "owner", "recovered-password-1", true, "http://localhost", "UTC", "USD", "", "./data"));
        reset.run(null);
        login(PW, 401);
        login("recovered-password-1", 200);   // locks were cleared and the new password works
        // without the switch an existing owner is left alone
        new OwnerBootstrap(jdbc, encoder, new AppProps("x".repeat(40), 480, "owner", "another-password-2", false, "http://localhost", "UTC", "USD", "", "./data")).run(null);
        login("recovered-password-1", 200);
    }

    @Test @Order(7)
    void resetIsRefusedWhenPasswordTooShort() throws Exception {
        new OwnerBootstrap(jdbc, encoder, new AppProps("x".repeat(40), 480, "owner", "short", true, "http://localhost", "UTC", "USD", "", "./data")).run(null);
        login(PW, 200);
    }
}
