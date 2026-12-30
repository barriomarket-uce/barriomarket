package ec.barriomarket.inventory.adapters.out.persistence;

import ec.barriomarket.inventory.domain.model.StockLines;

/** The lines of an order as two arrays, for unnest: one statement for any number of lines. */
final class LineArrays {

    private LineArrays() {
    }

    static String[] skus(StockLines lines) {
        return lines.values().stream().map(line -> line.sku().value()).toArray(String[]::new);
    }

    static Integer[] quantities(StockLines lines) {
        return lines.values().stream().map(line -> line.quantity()).toArray(Integer[]::new);
    }
}
