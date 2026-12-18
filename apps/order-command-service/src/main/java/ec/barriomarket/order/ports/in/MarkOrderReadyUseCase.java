package ec.barriomarket.order.ports.in;

public interface MarkOrderReadyUseCase {

    void markReady(MarkOrderReadyCommand command);
}
