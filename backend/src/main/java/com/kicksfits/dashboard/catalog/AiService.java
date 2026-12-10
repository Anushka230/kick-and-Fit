package com.kicksfits.dashboard.catalog;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.*;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * AI-assisted product creation. It only SUGGESTS: one image in, editable fields out.
 * It never creates a product, variant or stock. Sizes are returned only when the model reports them as printed in the image.
 */
@Service
public class AiService {
    private static final Logger log = LoggerFactory.getLogger(AiService.class);

    /** Raw model answer for one image. Replaceable in tests so they never touch the network. */
    public interface Extractor { JsonNode extract(String mime, byte[] image, List<String> brands, List<String> categories) throws Exception; }

    private static final String PROMPT = """
        You catalogue retail products (footwear, fashion, accessories) from a photo.
        Return ONLY a JSON object with these keys: name, brand, category, productType, gender (men|women|unisex|kids|null), color, material, style, description, sizesVisible (array), confidence ({name,brand,category,color} each high|medium|low), notes.
        Rules:
        - Use null for anything you cannot see or are unsure of. Do not guess.
        - sizesVisible: include a size ONLY if it is printed or written in the image (label, box, tag). If no size text is visible return [].
        - brand: only if a logo or text shows it.
        - Never invent prices, SKUs, barcodes or stock.
        - description: one or two plain factual sentences about what is visible.""";

    private final NamedParameterJdbcTemplate db;
    private final ObjectMapper json;
    private volatile Extractor extractor;

    public AiService(NamedParameterJdbcTemplate db, ObjectMapper json, @Value("${app.anthropic-api-key:}") String apiKey, @Value("${app.anthropic-model:claude-sonnet-5-5}") String model,
                     @Value("${app.gemini-api-key:}") String geminiKey, @Value("${app.gemini-model:gemini-2.5-flash}") String geminiModel) {
        this.db = db; this.json = json;
        // Claude when its key is set, otherwise Google Gemini (has a free tier)
        if (apiKey != null && !apiKey.isBlank()) this.extractor = claude(apiKey.trim(), model);
        else if (geminiKey != null && !geminiKey.isBlank()) this.extractor = gemini(geminiKey.trim(), geminiModel);
    }

    public boolean configured() { return extractor != null; }
    public void useExtractor(Extractor e) { this.extractor = e; }   // tests

    private Extractor claude(String key, String model) {
        var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
        return (mime, img, brands, cats) -> {
            ObjectNode body = json.createObjectNode().put("model", model).put("max_tokens", 1024);
            var content = body.putArray("messages").addObject().put("role", "user").putArray("content");
            var src = content.addObject().put("type", "image").putObject("source");
            src.put("type", "base64").put("media_type", mime).put("data", Base64.getEncoder().encodeToString(img));
            String hint = "Existing brands: " + (brands.isEmpty() ? "(none)" : String.join(", ", brands.stream().limit(200).toList()))
                    + ".\nExisting categories: " + (cats.isEmpty() ? "(none)" : String.join(", ", cats.stream().limit(200).toList()))
                    + ".\nPrefer an existing name when it clearly matches what you see.";
            content.addObject().put("type", "text").put("text", PROMPT + "\n\n" + hint);
            var req = HttpRequest.newBuilder(URI.create("https://api.anthropic.com/v1/messages")).timeout(Duration.ofSeconds(60))
                    .header("content-type", "application/json").header("x-api-key", key).header("anthropic-version", "2023-06-01")
                    .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build();
            var res = http.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() / 100 != 2) throw new IllegalStateException("AI service returned " + res.statusCode());
            String text = "";
            for (var c : json.readTree(res.body()).path("content")) if ("text".equals(c.path("type").asText())) { text = c.path("text").asText(); break; }
            int a = text.indexOf('{'), b = text.lastIndexOf('}');
            if (a < 0 || b < a) throw new IllegalStateException("AI answer had no JSON");
            return json.readTree(text.substring(a, b + 1));
        };
    }

    private Extractor gemini(String key, String model) {
        var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
        return (mime, img, brands, cats) -> {
            ObjectNode body = json.createObjectNode();
            var parts = body.putArray("contents").addObject().putArray("parts");
            parts.addObject().putObject("inline_data").put("mime_type", mime).put("data", Base64.getEncoder().encodeToString(img));
            String hint = "Existing brands: " + (brands.isEmpty() ? "(none)" : String.join(", ", brands.stream().limit(200).toList()))
                    + ".\nExisting categories: " + (cats.isEmpty() ? "(none)" : String.join(", ", cats.stream().limit(200).toList()))
                    + ".\nPrefer an existing name when it clearly matches what you see.";
            parts.addObject().put("text", PROMPT + "\n\n" + hint);
            body.putObject("generationConfig").put("responseMimeType", "application/json");
            var req = HttpRequest.newBuilder(URI.create("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent")).timeout(Duration.ofSeconds(60))
                    .header("content-type", "application/json").header("x-goog-api-key", key)
                    .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build();
            var res = http.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() / 100 != 2) throw new IllegalStateException("AI service returned " + res.statusCode());
            return parseGemini(json, res.body());
        };
    }

    /** Pulls the JSON object out of a Gemini generateContent response. */
    static JsonNode parseGemini(ObjectMapper json, String responseBody) throws Exception {
        String text = json.readTree(responseBody).path("candidates").path(0).path("content").path("parts").path(0).path("text").asText("");
        int a = text.indexOf('{'), b = text.lastIndexOf('}');
        if (a < 0 || b < a) throw new IllegalStateException("AI answer had no JSON");
        return json.readTree(text.substring(a, b + 1));
    }

    public Map<String, Object> suggest(String mime, byte[] image, String user) {
        var ex = extractor;
        if (ex == null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "AI is not configured on the server. Set GEMINI_API_KEY (free) or ANTHROPIC_API_KEY and redeploy.");
        var brands = db.queryForList("select id, name from catalog_brand order by lower(name)", Map.of());
        var cats = db.queryForList("select id, name from catalog_category order by lower(name)", Map.of());
        JsonNode raw;
        try { raw = ex.extract(mime, image, brands.stream().map(r -> (String) r.get("name")).toList(), cats.stream().map(r -> (String) r.get("name")).toList()); }
        catch (Exception e) {
            log.error("AI extraction failed: {}", e.toString());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The AI service could not read this image. Try again or fill the product in by hand.");
        }
        var s = toSuggestion(raw, brands, cats);
        try {
            db.update("insert into catalog_audit(username, entity, entity_id, action, changes) values (:u, 'ai', null, 'ai_suggest', cast(:c as jsonb))",
                    Map.of("u", user, "c", json.writeValueAsString(Map.of("bytes", image.length, "review", s.get("review")))));
        } catch (Exception ignored) { /* the audit line must never block the suggestion */ }
        return s;
    }

    // ---- validation of the model output (never trusted to be well-formed)
    private static String str(JsonNode n, String k, int max) {
        JsonNode v = n.get(k);
        if (v == null || !v.isTextual()) return null;
        String s = v.asText().trim();
        if (s.length() > max) s = s.substring(0, max);
        return s.isEmpty() ? null : s;
    }
    private static String conf(JsonNode c, String k) {
        String v = c != null && c.isObject() && c.get(k) != null && c.get(k).isTextual() ? c.get(k).asText() : "low";
        return Set.of("high", "medium", "low").contains(v) ? v : "low";
    }
    private static Long match(String name, List<Map<String, Object>> rows) {
        if (name == null) return null;
        for (var r : rows) if (((String) r.get("name")).trim().equalsIgnoreCase(name.trim())) return ((Number) r.get("id")).longValue();
        return null;
    }

    static Map<String, Object> toSuggestion(JsonNode a, List<Map<String, Object>> brands, List<Map<String, Object>> cats) {
        if (a == null || !a.isObject()) a = new ObjectMapper().createObjectNode();
        String name = str(a, "name", 500), brand = str(a, "brand", 500), cat = str(a, "category", 500), color = str(a, "color", 500);
        String gender = str(a, "gender", 20);
        if (gender != null && !Set.of("men", "women", "unisex", "kids").contains(gender)) gender = null;
        var sizes = new ArrayList<String>();
        if (a.get("sizesVisible") != null && a.get("sizesVisible").isArray())
            for (var s : a.get("sizesVisible")) if (s.isTextual() && !s.asText().isBlank() && s.asText().trim().length() <= 20 && sizes.size() < 30) sizes.add(s.asText().trim());
        JsonNode c = a.get("confidence");
        Long bm = match(brand, brands), cm = match(cat, cats);
        var review = new ArrayList<String>();
        if (name == null || !conf(c, "name").equals("high")) review.add("name");
        if (brand != null && (bm == null || !conf(c, "brand").equals("high"))) review.add("brand");
        if (cat != null && (cm == null || !conf(c, "category").equals("high"))) review.add("category");
        if (color != null && !conf(c, "color").equals("high")) review.add("color");
        if (sizes.isEmpty()) review.add("sizes");   // with no printed size a human must supply it
        var out = new LinkedHashMap<String, Object>();
        out.put("name", name);
        out.put("brand", mapOf(brand, bm)); out.put("category", mapOf(cat, cm));
        out.put("productType", str(a, "productType", 500)); out.put("gender", gender); out.put("color", color);
        out.put("material", str(a, "material", 500)); out.put("style", str(a, "style", 500)); out.put("description", str(a, "description", 2000));
        out.put("sizesVisible", sizes); out.put("notes", str(a, "notes", 500)); out.put("review", review);
        return out;
    }
    private static Map<String, Object> mapOf(String text, Long matchedId) { var m = new LinkedHashMap<String, Object>(); m.put("text", text); m.put("matchedId", matchedId); return m; }
}
