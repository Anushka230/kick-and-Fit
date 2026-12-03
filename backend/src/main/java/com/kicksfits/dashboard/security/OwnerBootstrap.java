package com.kicksfits.dashboard.security;

import com.kicksfits.dashboard.config.AppProps;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/** Creates the owner account from OWNER_USERNAME / OWNER_PASSWORD on first start, and optionally resets its password. The password never has a default. */
@Component
public class OwnerBootstrap implements ApplicationRunner {
    private static final Logger log = LoggerFactory.getLogger(OwnerBootstrap.class);
    private final JdbcTemplate jdbc;
    private final PasswordEncoder encoder;
    private final AppProps props;

    public OwnerBootstrap(JdbcTemplate jdbc, PasswordEncoder encoder, AppProps props) {
        this.jdbc = jdbc;
        this.encoder = encoder;
        this.props = props;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer n = jdbc.queryForObject("select count(*) from app_user", Integer.class);
        String pw = props.ownerPassword();
        boolean valid = pw != null && pw.length() >= 10;
        if (n != null && n > 0) {
            if (props.ownerPasswordReset()) resetPassword(pw, valid);
            return;
        }
        if (!valid) {
            log.warn("No owner account exists and OWNER_PASSWORD is unset or shorter than 10 characters: nobody can sign in.");
            return;
        }
        jdbc.update("insert into app_user(username, password_hash, role) values (?, ?, 'OWNER')", props.ownerUsername(), encoder.encode(pw));
        log.info("Owner account '{}' created.", props.ownerUsername());
    }

    /** One-off recovery: OWNER_PASSWORD_RESET=true replaces the owner's password with OWNER_PASSWORD (min 10 chars) and clears login locks. */
    private void resetPassword(String pw, boolean valid) {
        if (!valid) {
            log.error("OWNER_PASSWORD_RESET is true but OWNER_PASSWORD is unset or shorter than 10 characters: password NOT changed.");
            return;
        }
        int rows = jdbc.update("update app_user set password_hash = ?, password_changed_at = now() where lower(username) = lower(?)", encoder.encode(pw), props.ownerUsername());
        if (rows == 0) jdbc.update("insert into app_user(username, password_hash, role) values (?, ?, 'OWNER')", props.ownerUsername(), encoder.encode(pw));
        jdbc.update("delete from login_throttle");
        log.warn("Owner password for '{}' was reset from OWNER_PASSWORD. Remove OWNER_PASSWORD_RESET now so it does not repeat on every start.", props.ownerUsername());
    }
}
