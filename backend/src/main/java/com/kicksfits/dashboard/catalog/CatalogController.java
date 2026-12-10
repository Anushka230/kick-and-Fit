package com.kicksfits.dashboard.catalog;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.Principal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Catalogue API. Owner-only like every /api/** route, except image bytes, which are served by an unguessable id so <img> tags work. */
@RestController
@RequestMapping("/api/catalog")
public class CatalogController {
    static final int MAX_IMAGE = 5 * 1024 * 1024;
    private final CatalogService svc;
    private final AiService ai;
    private final CatalogImportService imports;

    public CatalogController(CatalogService svc, AiService ai, CatalogImportService imports) { this.svc = svc; this.ai = ai; this.imports = imports; }

    // ---- import (Excel + optional invoice PDF): preview saves nothing; commit needs explicit confirmation
    @PostMapping(value = "/import/preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> importPreview(@RequestParam("excel") org.springframework.web.multipart.MultipartFile excel,
                                             @RequestParam(value = "pdf", required = false) org.springframework.web.multipart.MultipartFile pdf) throws IOException {
        return imports.preview(excel.getOriginalFilename(), excel.getBytes(), pdf == null ? null : pdf.getOriginalFilename(), pdf == null ? null : pdf.getBytes());
    }

    @PostMapping("/import/validate")
    public Map<String, Object> importValidate(@RequestBody Map<String, Object> in) { return imports.revalidate(in); }

    @PostMapping("/import/commit")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> importCommit(@RequestBody Map<String, Object> in, Principal p) { return imports.commit(in, p.getName()); }

    // ---- reference lists: brands | categories | suppliers
    @GetMapping("/{kind:brands|categories|suppliers}")
    public List<Map<String, Object>> refList(@PathVariable String kind) { return svc.refList(kind); }

    @PostMapping("/{kind:brands|categories|suppliers}")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> refCreate(@PathVariable String kind, @RequestBody Map<String, Object> in, Principal p) { return svc.refCreate(kind, in, p.getName()); }

    @PutMapping("/{kind:brands|categories|suppliers}/{id}")
    public ResponseEntity<Void> refRename(@PathVariable String kind, @PathVariable long id, @RequestBody Map<String, Object> in, Principal p) {
        svc.refRename(kind, id, in, p.getName());
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/{kind:brands|categories|suppliers}/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void refDelete(@PathVariable String kind, @PathVariable long id, Principal p) { svc.refDelete(kind, id, p.getName()); }

    // ---- products
    @PostMapping("/products")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> create(@RequestBody Map<String, Object> in, Principal p) { return svc.createProduct(in, p.getName()); }

    @GetMapping("/products")
    public Map<String, Object> list(@RequestParam(required = false) String search, @RequestParam(required = false) Long brandId, @RequestParam(required = false) Long categoryId,
                                    @RequestParam(required = false) String status, @RequestParam(required = false) String sort,
                                    @RequestParam(defaultValue = "25") int limit, @RequestParam(defaultValue = "0") int offset) {
        return svc.list(search, brandId, categoryId, status, sort, limit, offset);
    }

    @GetMapping("/stats")
    public Map<String, Object> stats() { return svc.stats(); }

    @GetMapping("/products/export")
    public ResponseEntity<byte[]> export(@RequestParam(required = false) String search, @RequestParam(required = false) Long brandId, @RequestParam(required = false) Long categoryId,
                                         @RequestParam(required = false) String status) {
        return ResponseEntity.ok().contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"catalogue.csv\"")
                .body(svc.exportCsv(search, brandId, categoryId, status).getBytes(StandardCharsets.UTF_8));
    }

    @PostMapping("/products/bulk")
    public Map<String, Object> bulk(@RequestBody Map<String, Object> in, Principal p) { return Map.of("updated", svc.bulk(in, p.getName())); }

    @GetMapping("/products/{id}")
    public Map<String, Object> get(@PathVariable long id) { return svc.product(id); }

    @GetMapping("/products/{id}/history")
    public List<Map<String, Object>> history(@PathVariable long id) { return svc.history(id); }

    @PutMapping("/products/{id}")
    public Map<String, Object> update(@PathVariable long id, @RequestBody Map<String, Object> in, Principal p) { return svc.updateProduct(id, in, p.getName()); }

    @DeleteMapping("/products/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void archive(@PathVariable long id, Principal p) { svc.archive(id, p.getName()); }

    // ---- variants
    @PostMapping("/products/{id}/variants")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> addVariant(@PathVariable long id, @RequestBody Map<String, Object> in, Principal p) { return svc.addVariants(id, in, false, p.getName()); }

    @PostMapping("/products/{id}/variants/bulk")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> addVariants(@PathVariable long id, @RequestBody Map<String, Object> in, Principal p) { return svc.addVariants(id, in, true, p.getName()); }

    @PutMapping("/variants/{id}")
    public Map<String, Object> updateVariant(@PathVariable long id, @RequestBody Map<String, Object> in, Principal p) { return svc.updateVariant(id, in, p.getName()); }

    @PostMapping("/variants/check")
    public Map<String, Object> check(@RequestBody Map<String, Object> in) { return svc.check(in); }

    // ---- images
    private static byte[] readImage(HttpServletRequest req) throws IOException {
        byte[] b = req.getInputStream().readNBytes(MAX_IMAGE + 1);
        if (b.length == 0) throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Send the image as the request body (JPEG, PNG, WebP or GIF, max 5 MB).");
        if (b.length > MAX_IMAGE) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "Image is too large (max 5 MB).");
        if (CatalogService.sniff(b) == null) throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "That file is not a JPEG, PNG, WebP or GIF image.");
        return b;
    }

    @PostMapping("/products/{id}/images")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> addImage(@PathVariable long id, @RequestParam(required = false) String alt, HttpServletRequest req, Principal p) throws IOException {
        byte[] b = readImage(req);
        return svc.addImage(id, CatalogService.sniff(b), b, alt != null && alt.length() > 200 ? alt.substring(0, 200) : alt, p.getName());
    }

    @DeleteMapping("/products/{id}/images/{imageId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeImage(@PathVariable long id, @PathVariable UUID imageId, Principal p) { svc.removeImage(id, imageId, p.getName()); }

    /** Public by design: the id is a random UUID. See SecurityConfig. */
    @GetMapping("/images/{id}")
    public ResponseEntity<byte[]> image(@PathVariable UUID id) {
        var row = svc.image(id);
        return ResponseEntity.ok().contentType(MediaType.parseMediaType((String) row.get("mime")))
                .cacheControl(CacheControl.maxAge(1, TimeUnit.HOURS).cachePublic())
                .header("X-Content-Type-Options", "nosniff").header("Content-Security-Policy", "default-src 'none'")
                .header("Cross-Origin-Resource-Policy", "cross-origin")
                .body((byte[]) row.get("data"));
    }

    // ---- AI suggestions (nothing is saved)
    @GetMapping("/ai/status")
    public Map<String, Object> aiStatus() { return Map.of("configured", ai.configured()); }

    @PostMapping("/ai/suggest-product")
    public Map<String, Object> suggest(HttpServletRequest req, Principal p) throws IOException {
        if (!ai.configured()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "AI is not configured on the server. Set GEMINI_API_KEY (free) or ANTHROPIC_API_KEY and redeploy.");
        byte[] b = readImage(req);
        return ai.suggest(CatalogService.sniff(b), b, p.getName());
    }
}
