package ec.barriomarket.orderquery.ports.in;

import ec.barriomarket.orderquery.domain.exception.OrderNotFoundException;
import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.domain.model.Viewer;

/** One order, if the viewer may see it. */
public interface GetOrderUseCase {

    /** @throws OrderNotFoundException when it does not exist, is partial or belongs to someone else */
    OrderView get(Viewer viewer, String orderId);
}
