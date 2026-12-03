package com.kicksfits.dashboard.storage;

import java.net.URI;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;

/**
 * Archives uploaded workbooks to Cloudflare R2 (S3-compatible) because the free Render disk is wiped on every restart.
 * Disabled (no-op) unless R2_BUCKET and credentials are configured. Failures never fail an import.
 */
@Component
public class R2Storage {
    private static final Logger log = LoggerFactory.getLogger(R2Storage.class);
    private final S3Client client;
    private final String bucket;

    public R2Storage(@Value("${storage.r2-account-id:}") String account,
                     @Value("${storage.r2-access-key-id:}") String key,
                     @Value("${storage.r2-secret-access-key:}") String secret,
                     @Value("${storage.r2-bucket:}") String bucket) {
        if (bucket.isBlank() || account.isBlank() || key.isBlank() || secret.isBlank()) {
            this.client = null;
            this.bucket = null;
            log.info("R2 storage disabled (R2_* variables not set): uploaded workbooks are imported but not archived.");
            return;
        }
        this.bucket = bucket;
        this.client = S3Client.builder()
                .endpointOverride(URI.create("https://" + account + ".r2.cloudflarestorage.com"))
                .region(Region.of("auto"))
                .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create(key, secret)))
                .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build())
                .httpClientBuilder(UrlConnectionHttpClient.builder())
                .build();
        log.info("R2 storage enabled, bucket '{}'.", bucket);
    }

    public boolean enabled() { return client != null; }

    public void archive(long runId, String fileName, byte[] bytes) {
        if (client == null) return;
        try {
            String safe = fileName.replaceAll("[^A-Za-z0-9._-]", "_");
            client.putObject(PutObjectRequest.builder().bucket(bucket).key("imports/" + runId + "-" + safe)
                    .contentType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").build(), RequestBody.fromBytes(bytes));
        } catch (Exception e) {
            log.warn("Could not archive workbook '{}' to R2: {}", fileName, e.getMessage());
        }
    }
}
