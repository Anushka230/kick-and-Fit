package com.kicksfits.dashboard.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app")
public record AppProps(
        String jwtSecret, int jwtTtlMinutes, String ownerUsername, String ownerPassword, boolean ownerPasswordReset,
        String corsOrigins, String timezone, String currency, String connectorKey, String importDir) {
}
