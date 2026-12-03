package com.kicksfits.dashboard.api;

import com.kicksfits.dashboard.config.AppProps;
import com.kicksfits.dashboard.ingest.ImportService;
import com.kicksfits.dashboard.ingest.WorkbookReader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/import")
public class ImportController {
    private final ImportService service;
    private final JdbcTemplate jdbc;
    private final AppProps props;
    private final com.fasterxml.jackson.databind.ObjectMapper json;
    private final com.kicksfits.dashboard.storage.R2Storage storage;

    public ImportController(ImportService service, JdbcTemplate jdbc, AppProps props, com.fasterxml.jackson.databind.ObjectMapper json, com.kicksfits.dashboard.storage.R2Storage storage) {
        this.storage = storage;
        this.service = service;
        this.jdbc = jdbc;
        this.props = props;
        this.json = json;
    }

    private Map<String, Object> run(String name, byte[] bytes, boolean force) throws Exception {
        // .xlsx is a zip container: reject anything without the PK signature before parsing
        if (bytes.length < 4 || bytes[0] != 'P' || bytes[1] != 'K') throw new ApiExceptionHandler.BadRequest("That file is not a valid .xlsx workbook.");
        try {
            var o = service.importWorkbook(name, bytes, force);
            if (!o.duplicate()) storage.archive(o.runId(), name, bytes);
            return Map.of("runId", o.runId(), "status", o.status(), "duplicate", o.duplicate(), "summary", o.summary());
        } catch (WorkbookReader.WorkbookException e) {
            throw new ApiExceptionHandler.BadRequest(e.getMessage());
        }
    }

    @PostMapping(consumes = "multipart/form-data")
    public Map<String, Object> upload(@RequestParam("file") MultipartFile file, @RequestParam(defaultValue = "false") boolean force) throws Exception {
        String name = file.getOriginalFilename() == null ? "upload.xlsx" : Path.of(file.getOriginalFilename()).getFileName().toString();
        if (!name.toLowerCase().endsWith(".xlsx")) throw new ApiExceptionHandler.BadRequest("Only .xlsx workbooks are accepted.");
        return run(name, file.getBytes(), force);
    }

    /** Imports a workbook already placed in the server's import directory (no browser upload needed). */
    @PostMapping("/from-folder")
    public Map<String, Object> fromFolder(@RequestParam String file, @RequestParam(defaultValue = "false") boolean force) throws Exception {
        Path dir = Path.of(props.importDir()).toAbsolutePath().normalize();
        Path p = dir.resolve(file).normalize();
        if (!p.startsWith(dir) || !file.toLowerCase().endsWith(".xlsx")) throw new ApiExceptionHandler.BadRequest("Invalid file name.");
        if (!Files.isRegularFile(p)) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "File not found in the import folder.");
        return run(p.getFileName().toString(), Files.readAllBytes(p), force);
    }

    @GetMapping("/folder")
    public List<String> folder() throws Exception {
        Path dir = Path.of(props.importDir()).toAbsolutePath().normalize();
        if (!Files.isDirectory(dir)) return List.of();
        try (var s = Files.list(dir)) {
            return s.map(x -> x.getFileName().toString()).filter(n -> n.toLowerCase().endsWith(".xlsx")).sorted().toList();
        }
    }

    @GetMapping("/runs")
    public List<Map<String, Object>> runs() {
        var rows = jdbc.queryForList("select id, source, file_name, status, started_at, finished_at, error, summary::text as summary from import_run order by id desc limit 50");
        for (var r : rows) {
            try { if (r.get("summary") != null) r.put("summary", json.readTree((String) r.get("summary"))); } catch (Exception e) { r.put("summary", null); }
        }
        return rows;
    }

    @GetMapping("/runs/{id}/rejects")
    public List<Map<String, Object>> rejects(@PathVariable long id) {
        return jdbc.queryForList("select sheet, row_num, reason, raw::text as raw from import_reject where run_id = ? order by id limit 500", id);
    }
}
