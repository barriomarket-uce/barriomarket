package ec.barriomarket.order.application;

import ec.barriomarket.order.ports.out.UnitOfWork;

import java.util.function.Supplier;

/** Runs the work and tells whether a transaction is open. */
final class RecordingUnitOfWork implements UnitOfWork {

    boolean open;
    int transactions;

    @Override
    public <T> T execute(Supplier<T> work) {
        open = true;
        transactions++;
        try {
            return work.get();
        } finally {
            open = false;
        }
    }
}
