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
import java.util.concurrent.ConcurrentHashMap;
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

    private static final int MAX_FAILURES = 5;
    private static final Duration WINDOW = Duration.ofMinutes(15);
    private record Attempts(int count, Instant since) {}

    private final Map<String, Attempts> failures = new ConcurrentHashMap<>();
    private final JdbcTemplate jdbc;
    private final PasswordEncoder encoder;
    private final JwtEncoder jwt;
    private final AppProps props;

    public AuthController(JdbcTemplate jdbc, PasswordEncoder encoder, JwtEncoder jwt, AppProps props) {
        this.jdbc = jdbc;
        this.encoder = encoder;
        this.jwt = jwt;
        this.props = props;
    }

    @PostMapping("/login")
    public Map<String, Object> login(@Valid @RequestBody LoginRequest req, HttpServletRequest http) {
        String k = http.getRemoteAddr() + "|" + req.username().toLowerCase();
        var a = failures.get(k);
        if (a != null && a.since().plus(WINDOW).isAfter(Instant.now()) && a.count() >= MAX_FAILURES) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Too many failed sign-ins. Try again later.");
        }
        List<String> hashes = jdbc.queryForList("select password_hash from app_user where lower(username) = lower(?)", String.class, req.username());
        // Always run one bcrypt comparison so unknown users and wrong passwords take the same time.
        boolean ok = encoder.matches(req.password(), hashes.isEmpty() ? "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv" : hashes.get(0));
        if (!ok || hashes.isEmpty()) {
            failures.merge(k, new Attempts(1, Instant.now()), (o, n) ->
                    o.since().plus(WINDOW).isBefore(Instant.now()) ? n : new Attempts(o.count() + 1, o.since()));
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid username or password.");
        }
        failures.remove(k);
        Instant now = Instant.now();
        var claims = JwtClaimsSet.builder().subject(req.username()).issuedAt(now)
                .expiresAt(now.plus(Duration.ofMinutes(props.jwtTtlMinutes()))).claim("roles", List.of("OWNER")).build();
        String token = jwt.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims)).getTokenValue();
        return Map.of("token", token, "expiresInSeconds", props.jwtTtlMinutes() * 60, "username", req.username());
    }

    @GetMapping("/me")
    public Map<String, Object> me(java.security.Principal p) {
        return Map.of("username", p.getName(), "role", "OWNER");
    }
}
