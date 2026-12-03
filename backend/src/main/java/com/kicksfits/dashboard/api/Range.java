package com.kicksfits.dashboard.api;

import java.time.LocalDate;
import java.time.ZoneId;

/** Resolved date range (inclusive). from/to are null for "all time". */
public record Range(String name, LocalDate from, LocalDate to) {

    public static Range resolve(String name, LocalDate customFrom, LocalDate customTo, ZoneId zone) {
        LocalDate today = LocalDate.now(zone);
        String n = name == null ? "last30" : name;
        return switch (n) {
            case "today" -> new Range(n, today, today);
            case "yesterday" -> new Range(n, today.minusDays(1), today.minusDays(1));
            case "last7" -> new Range(n, today.minusDays(6), today);
            case "last30" -> new Range(n, today.minusDays(29), today);
            case "last90" -> new Range(n, today.minusDays(89), today);
            case "thisMonth" -> new Range(n, today.withDayOfMonth(1), today);
            case "thisYear" -> new Range(n, today.withDayOfYear(1), today);
            case "all" -> new Range(n, null, null);
            case "custom" -> {
                if (customFrom == null || customTo == null || customTo.isBefore(customFrom))
                    throw new ApiExceptionHandler.BadRequest("A custom range needs from and to dates, with from not after to.");
                yield new Range(n, customFrom, customTo);
            }
            default -> throw new ApiExceptionHandler.BadRequest("Unknown range '" + n + "'.");
        };
    }

    /** The equally long period immediately before this one; null for all time. */
    public Range previous() {
        if (from == null) return null;
        long days = java.time.temporal.ChronoUnit.DAYS.between(from, to) + 1;
        return new Range("previous", from.minusDays(days), from.minusDays(1));
    }

    public String key() { return from + ".." + to; }
}
