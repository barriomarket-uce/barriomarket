package ec.barriomarket.orderquery.ports.in;

import ec.barriomarket.orderquery.domain.model.Viewer;

/** Orders the viewer may see, newest first, paginated by keyset (never by offset). */
public interface ListOrdersUseCase {

    OrderPage list(Viewer viewer, OrderFilter filter, PageRequest page);
}
