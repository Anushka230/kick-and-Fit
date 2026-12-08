package com.kicksfits.dashboard.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.LocalDate;
import java.time.ZoneId;
import org.junit.jupiter.api.Test;

class RangeTest {
    private static final ZoneId UTC = ZoneId.of("UTC");

    @Test
    void defaultsToLast30DaysInclusive() {
        LocalDate today = LocalDate.now(UTC);
        Range r = Range.resolve(null, null, null, UTC);
        assertEquals("last30", r.name());
        assertEquals(today.minusDays(29), r.from());
        assertEquals(today, r.to());
    }

    @Test
    void allTimeHasNoBoundsAndNoPreviousPeriod() {
        Range r = Range.resolve("all", null, null, UTC);
        assertNull(r.from());
        assertNull(r.to());
        assertNull(r.previous());
    }

    @Test
    void previousIsEquallyLongAndAdjacent() {
        Range r = Range.resolve("custom", LocalDate.of(2026, 3, 10), LocalDate.of(2026, 3, 16), UTC);
        Range p = r.previous();
        assertEquals(LocalDate.of(2026, 3, 3), p.from());
        assertEquals(LocalDate.of(2026, 3, 9), p.to());
    }

    @Test
    void customRangeRejectsMissingOrReversedDates() {
        assertThrows(ApiExceptionHandler.BadRequest.class, () -> Range.resolve("custom", null, null, UTC));
        assertThrows(ApiExceptionHandler.BadRequest.class,
                () -> Range.resolve("custom", LocalDate.of(2026, 3, 16), LocalDate.of(2026, 3, 10), UTC));
    }

    @Test
    void unknownRangeNameIsRejected() {
        assertThrows(ApiExceptionHandler.BadRequest.class, () -> Range.resolve("fortnight", null, null, UTC));
    }
}
