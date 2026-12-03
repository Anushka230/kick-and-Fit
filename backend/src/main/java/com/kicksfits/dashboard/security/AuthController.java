package com.kicksfits.dashboard.security;

import com.kicksfits.dashboard.config.AppProps;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    public record LoginRequest(@NotBlank @Size(max = 100) String username, @NotBlank @Size(max = 200) String password) {}

    public record PasswordChange(@NotBlank @Size(max = 200) String currentPassword, @NotBlank @Size(min = 10, max = 100) String newPassword) {}

    private final JdbcTemplate jdbc;
    private final PasswordEncoder encoder;
    private final JwtEncoder jwt;
    private final AppProps props;
    private final LoginThrottle throttle;

    public AuthController(JdbcTemplate jdbc, PasswordEncoder encoder, JwtEncoder jwt, AppProps props, LoginThrottle throttle) {
        this.throttle = throttle;
        this.jdbc = jdbc;
        this.encoder = encoder;
        this.jwt = jwt;
        this.props = props;
    }

    private static final String DUMMY_HASH = "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv";

    private Map<String, Object> issue(String username) {
        Instant now = Instant.now();
        var claims = JwtClaimsSet.builder().subject(username).issuedAt(now)
                .expiresAt(now.plus(Duration.ofMinutes(props.jwtTtlMinutes()))).claim("roles", List.of("OWNER")).build();
        String token = jwt.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims)).getTokenValue();
        return Map.of("token", token, "expiresInSeconds", props.jwtTtlMinutes() * 60, "username", username);
    }

    @PostMapping("/login")
    public Map<String, Object> login(@Valid @RequestBody LoginRequest req, HttpServletRequest http) {
        String ipKey = LoginThrottle.ipKey(http.getRemoteAddr(), req.username()), userKey = LoginThrottle.userKey(req.username());
        throttle.check(ipKey, userKey);
        List<String> hashes = jdbc.queryForList("select password_hash from app_user where lower(username) = lower(?)", String.class, req.username());
        // Always run one bcrypt comparison so unknown users and wrong passwords take the same time.
        boolean ok = encoder.matches(req.password(), hashes.isEmpty() ? DUMMY_HASH : hashes.get(0));
        if (!ok || hashes.isEmpty()) {
            throttle.failure(ipKey, userKey);
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid username or password.");
        }
        throttle.clear(ipKey, userKey);
        return issue(req.username());
    }

    /** Owner changes their own password. Tokens issued before the change stop working; the response carries a fresh one. */
    @PostMapping("/password")
    public Map<String, Object> changePassword(@Valid @RequestBody PasswordChange req, java.security.Principal p, HttpServletRequest http) {
        String ipKey = LoginThrottle.ipKey(http.getRemoteAddr(), p.getName()), userKey = LoginThrottle.userKey(p.getName());
        throttle.check(ipKey, userKey);
        List<String> hashes = jdbc.queryForList("select password_hash from app_user where lower(username) = lower(?)", String.class, p.getName());
        if (hashes.isEmpty() || !encoder.matches(req.currentPassword(), hashes.get(0))) {
            throttle.failure(ipKey, userKey);
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "The current password is not correct.");
        }
        if (req.newPassword().equals(req.currentPassword())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a password different from the current one.");
        jdbc.update("update app_user set password_hash = ?, password_changed_at = now() where lower(username) = lower(?)", encoder.encode(req.newPassword()), p.getName());
        throttle.clear(ipKey, userKey);
        return issue(p.getName());
    }

    @GetMapping("/me")
    public Map<String, Object> me(java.security.Principal p) {
        return Map.of("username", p.getName(), "role", "OWNER");
    }
}
