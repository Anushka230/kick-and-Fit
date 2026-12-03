package com.kicksfits.dashboard.security;

import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Failed-login throttling stored in PostgreSQL, so it survives restarts and free-tier sleep.
 * Two counters per attempt: ip+username (5 failures) and username alone (20 failures, so a remote attacker cannot cheaply lock the owner out
 * but cannot guess passwords indefinitely either). A lock lasts 15 minutes from the failure that triggered it.
 */
@Component
public class LoginThrottle {
    static final int PER_IP_USER = 5;
    static final int PER_USER = 20;
    static final int MINUTES = 15;

    private final JdbcTemplate jdbc;

    public LoginThrottle(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public static String ipKey(String ip, String user) { return "ip:" + ip + "|" + user.toLowerCase(); }
    public static String userKey(String user) { return "u:" + user.toLowerCase(); }

    /** Throws 429 when any of the keys is currently locked. */
    public void check(String... keys) {
        Integer locked = jdbc.queryForObject("select count(*) from login_throttle where key = any (?) and locked_until > now()", Integer.class, (Object) keys);
        if (locked != null && locked > 0) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Too many failed sign-ins. Try again in " + MINUTES + " minutes.");
    }

    public void failure(String ipUserKey, String userKey) {
        record(ipUserKey, PER_IP_USER);
        record(userKey, PER_USER);
        jdbc.update("delete from login_throttle where window_start < now() - interval '1 day' and (locked_until is null or locked_until < now())");
    }

    private void record(String key, int max) {
        String window = "login_throttle.window_start < now() - make_interval(mins => " + MINUTES + ")";
        String next = "case when " + window + " then 1 else login_throttle.failures + 1 end";
        jdbc.update("insert into login_throttle(key, failures, window_start, locked_until) values (?, 1, now(), case when 1 >= ? then now() + make_interval(mins => " + MINUTES + ") end) "
                + "on conflict (key) do update set failures = " + next + ", window_start = case when " + window + " then now() else login_throttle.window_start end, "
                + "locked_until = case when " + next + " >= ? then now() + make_interval(mins => " + MINUTES + ") else null end", key, max, max);
    }

    public void clear(String... keys) {
        jdbc.update("delete from login_throttle where key = any (?)", (Object) keys);
    }

    public void clearAll() { jdbc.update("delete from login_throttle"); }
}
