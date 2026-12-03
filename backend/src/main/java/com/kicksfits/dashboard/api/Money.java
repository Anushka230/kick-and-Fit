package com.kicksfits.dashboard.api;

import java.math.BigDecimal;
import java.math.RoundingMode;

/** Monetary arithmetic in BigDecimal (never double), rounded half-up to cents at the edge. */
final class Money {
    private Money() {}

    static BigDecimal of(Object o) {
        if (o == null) return BigDecimal.ZERO;
        return o instanceof BigDecimal b ? b : new BigDecimal(o.toString());
    }

    static BigDecimal r2(BigDecimal v) { return v.setScale(2, RoundingMode.HALF_UP); }

    /** a / b to cents, 0.00 when b is zero. */
    static BigDecimal div(BigDecimal a, BigDecimal b) {
        return b.signum() == 0 ? r2(BigDecimal.ZERO) : a.divide(b, 2, RoundingMode.HALF_UP);
    }

    /** part as a percentage of whole, 0.00 when whole is zero. */
    static BigDecimal pct(BigDecimal part, BigDecimal whole) {
        return whole.signum() == 0 ? r2(BigDecimal.ZERO) : part.multiply(BigDecimal.valueOf(100)).divide(whole, 2, RoundingMode.HALF_UP);
    }
}
