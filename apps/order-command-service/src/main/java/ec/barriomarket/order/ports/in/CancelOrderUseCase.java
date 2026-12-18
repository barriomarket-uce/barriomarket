package ec.barriomarket.order.ports.in;

public interface CancelOrderUseCase {

    void cancel(CancelOrderCommand command);
}
