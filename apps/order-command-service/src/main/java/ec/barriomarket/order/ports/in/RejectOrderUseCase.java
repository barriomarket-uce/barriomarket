package ec.barriomarket.order.ports.in;

public interface RejectOrderUseCase {

    void reject(RejectOrderCommand command);
}
