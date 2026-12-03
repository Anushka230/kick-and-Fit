package com.kicksfits.dashboard.api;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** Customer records and loyalty tags. Owner-only (every /api/** route requires the OWNER role). */
@RestController
@RequestMapping("/api/customers")
public class CustomerController {
    public record Attach(@NotNull Long invoiceId, Long customerId) {}

    private final CustomerService service;

    public CustomerController(CustomerService service) { this.service = service; }

    @GetMapping
    public CustomerService.Page list(@RequestParam(required = false) String q, @RequestParam(required = false) String tag, @RequestParam(defaultValue = "last") String sort,
                                     @RequestParam(defaultValue = "desc") String dir, @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "25") int size) {
        return service.list(q, tag, sort, dir, page, size);
    }

    @GetMapping("/summary")
    public Map<String, Object> summary() { return service.summary(); }

    @GetMapping("/{id}")
    public Map<String, Object> get(@PathVariable long id, @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "10") int size) {
        return service.get(id, page, size);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> create(@RequestBody CustomerService.Input in) { return service.create(in); }

    @PutMapping("/{id}")
    public Map<String, Object> update(@PathVariable long id, @RequestBody CustomerService.Input in) { return service.update(id, in); }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable long id) { service.delete(id); }

    /** Attach a customer to an invoice, or detach with customerId null. */
    @PostMapping("/attach")
    public Map<String, Object> attach(@Valid @RequestBody Attach a) { return service.attach(a.invoiceId(), a.customerId()); }
}
