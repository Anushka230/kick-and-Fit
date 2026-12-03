package com.kicksfits.dashboard.security;

import com.kicksfits.dashboard.config.AppProps;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/** Creates the owner account from OWNER_USERNAME / OWNER_PASSWORD on first start. The password never has a default. */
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
        if (n != null && n > 0) return;
        String pw = props.ownerPassword();
        if (pw == null || pw.length() < 10) {
            log.warn("No owner account exists and OWNER_PASSWORD is unset or shorter than 10 characters: nobody can sign in.");
            return;
        }
        jdbc.update("insert into app_user(username, password_hash, role) values (?, ?, 'OWNER')", props.ownerUsername(), encoder.encode(pw));
        log.info("Owner account '{}' created.", props.ownerUsername());
    }
}
