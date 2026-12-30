package ec.barriomarket.inventory.domain.model;

/** A product without enough units for an order. */
public record Shortage(Sku sku, int requested, int available) {
}
