package ec.barriomarket.order.domain.exception;

import ec.barriomarket.order.domain.model.StockShortage;

import java.util.List;

/** The store has not enough units of some products of a new order (409). */
public final class InsufficientStockException extends OrderDomainException {

    private final String tenantId;
    private final List<StockShortage> shortages;

    public InsufficientStockException(String tenantId, List<StockShortage> shortages) {
        super("The store " + tenantId + " has not enough units of every product of the order");
        this.tenantId = tenantId;
        this.shortages = List.copyOf(shortages);
    }

    public String tenantId() {
        return tenantId;
    }

    public List<StockShortage> shortages() {
        return shortages;
    }
}
