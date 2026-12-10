package com.kicksfits.dashboard.api;

import java.util.List;
import java.util.Map;

/** One page of rows plus the paging rules every list endpoint shares (page is 0-based, size is clamped). */
public record Paging(List<Map<String, Object>> rows, long total, int page, int size) {
    public static int size(int requested, int max) { return Math.max(1, Math.min(requested, max)); }
    public static int page(int requested) { return Math.max(0, requested); }
}
