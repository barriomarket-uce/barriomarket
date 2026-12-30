package ec.barriomarket.inventory.domain.model;

import ec.barriomarket.inventory.domain.exception.InvalidStockRequestException;

import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** The lines of an order, without repeated products and sorted by SKU: two orders with the same lines are equal. */
public record StockLines(List<StockLine> values) {

    public static final int MAX_LINES = 100;

    public StockLines {
        if (values.isEmpty() || values.size() > MAX_LINES) {
            throw new InvalidStockRequestException("An order must have from 1 to " + MAX_LINES + " lines");
        }
        Set<Sku> seen = new HashSet<>();
        for (StockLine line : values) {
            if (!seen.add(line.sku())) {
                throw new InvalidStockRequestException("The SKU " + line.sku() + " is repeated");
            }
        }
        values = values.stream().sorted(Comparator.comparing(StockLine::sku)).toList();
    }

    public static StockLines of(Collection<StockLine> lines) {
        return new StockLines(List.copyOf(lines));
    }

    /** The lines that the stock does not cover. A product without stock registered has none available. */
    public List<Shortage> shortagesIn(Collection<StockLevel> levels) {
        return values.stream()
                .map(line -> new Shortage(line.sku(), line.quantity(), levels.stream()
                        .filter(level -> level.sku().equals(line.sku()))
                        .mapToInt(StockLevel::available).findFirst().orElse(0)))
                .filter(shortage -> shortage.requested() > shortage.available())
                .toList();
    }
}
