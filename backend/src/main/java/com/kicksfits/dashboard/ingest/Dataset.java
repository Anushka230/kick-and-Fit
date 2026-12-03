package com.kicksfits.dashboard.ingest;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/** One batch of POS data, whether it came from the workbook or from the connector. */
public class Dataset {
    public record Entity(long gid, String itemName, String title, String description, Integer displayOrder, String itemType, Long parentGid) {}
    public record Department(long departmentId, Integer storeId, String name, String description, Integer displayOrder) {}
    public record Product(String itemId, String name, BigDecimal cost, BigDecimal price, Integer inStockQty, Integer reorderLevel,
                          Integer reorderQty, Long departmentId, Long categoryGid, Long sizeGid, Long brandGid, Long vendorId,
                          boolean disabled, String barcode, LocalDateTime lastUpdated) {}
    public record Invoice(long invoiceId, Integer storeId, Integer terminalId, Integer userId, Long customerId, LocalDateTime startedAt,
                          String status, BigDecimal subTotal, BigDecimal taxReported, BigDecimal grandTotal, BigDecimal amtTendered,
                          BigDecimal amtChange, BigDecimal balanceAmount, BigDecimal discountAmount, String orderType) {}
    public record Line(long invoiceId, int lineNumber, String itemId, int quantity, BigDecimal costPerItem, BigDecimal pricePerItem,
                       BigDecimal originalPrice, BigDecimal discountPerc, BigDecimal discountAmt, BigDecimal taxPerc) {}
    public record Payment(long paymentId, long invoiceId, String payType, BigDecimal payAmount, BigDecimal amtChange,
                          LocalDateTime createdAt, boolean isVoid) {}
    public record Reject(String sheet, Integer rowNum, String reason, String rawJson) {}

    public final List<Entity> entities = new ArrayList<>();
    public final List<Department> departments = new ArrayList<>();
    public final List<Product> products = new ArrayList<>();
    public final List<Invoice> invoices = new ArrayList<>();
    public final List<Line> lines = new ArrayList<>();
    public final List<Payment> payments = new ArrayList<>();
    public final List<Reject> rejects = new ArrayList<>();
}
