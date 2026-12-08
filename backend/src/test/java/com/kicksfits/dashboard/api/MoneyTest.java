package com.kicksfits.dashboard.api;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class MoneyTest {

    @Test
    void ofTreatsNullAsZero() {
        assertEquals(BigDecimal.ZERO, Money.of(null));
    }

    @Test
    void ofParsesNumbersWithoutBinaryFloatingPointError() {
        assertEquals(new BigDecimal("0.1"), Money.of(0.1));
        assertEquals(new BigDecimal("19.99"), Money.of("19.99"));
    }

    @Test
    void r2RoundsHalfUpToCents() {
        assertEquals(new BigDecimal("1.01"), Money.r2(new BigDecimal("1.005")));
        assertEquals(new BigDecimal("1.00"), Money.r2(new BigDecimal("1.004")));
    }

    @Test
    void divReturnsZeroWhenDivisorIsZero() {
        assertEquals(new BigDecimal("0.00"), Money.div(new BigDecimal("10"), BigDecimal.ZERO));
    }

    @Test
    void divRoundsToCents() {
        assertEquals(new BigDecimal("3.33"), Money.div(new BigDecimal("10"), new BigDecimal("3")));
    }

    @Test
    void pctIsZeroWhenWholeIsZero() {
        assertEquals(new BigDecimal("0.00"), Money.pct(new BigDecimal("5"), BigDecimal.ZERO));
    }

    @Test
    void pctComputesPercentageOfWhole() {
        assertEquals(new BigDecimal("25.00"), Money.pct(new BigDecimal("1"), new BigDecimal("4")));
        assertEquals(new BigDecimal("33.33"), Money.pct(new BigDecimal("1"), new BigDecimal("3")));
    }
}
