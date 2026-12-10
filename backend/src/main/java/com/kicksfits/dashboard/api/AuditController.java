package com.kicksfits.dashboard.api;

import java.sql.Timestamp;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Owner audit trail: every catalogue change and import is recorded in catalog_audit by CatalogService. Read-only. */
@RestController
@RequestMapping("/api/audit")
public class AuditController {
    private final NamedParameterJdbcTemplate db;
    public AuditController(NamedParameterJdbcTemplate db) { this.db = db; }

    @GetMapping
    public Map<String, Object> list(@RequestParam(required = false) String entity, @RequestParam(required = false) String q,
                                    @RequestParam(defaultValue = "50") int limit, @RequestParam(defaultValue = "0") int offset) {
        int lim = Math.max(1, Math.min(limit, 200)), off = Math.max(0, offset);
        var ps = new MapSqlParameterSource("lim", lim).addValue("off", off);
        String where = " where 1=1";
        if (entity != null && !entity.isBlank()) { where += " and entity = :e"; ps.addValue("e", entity); }
        if (q != null && !q.isBlank()) { where += " and (action ilike :q or username ilike :q or changes::text ilike :q)"; ps.addValue("q", "%" + q.trim().replace("%", "") + "%"); }
        long total = db.queryForObject("select count(*) from catalog_audit" + where, ps, Long.class);
        List<Map<String, Object>> rows = db.queryForList("select id, at, username, entity, entity_id as \"entityId\", action, changes::text as changes from catalog_audit" + where + " order by at desc, id desc limit :lim offset :off", ps);
        for (var r : rows) if (r.get("at") instanceof Timestamp t) r.put("at", t.toInstant().toString());
        return Map.of("total", total, "limit", lim, "offset", off, "items", rows);
    }
}
