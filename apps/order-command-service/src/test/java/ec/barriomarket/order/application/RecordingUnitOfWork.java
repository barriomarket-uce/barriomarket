package ec.barriomarket.order.application;

import ec.barriomarket.order.ports.out.UnitOfWork;
import ec.barriomarket.order.ports.out.UnknownCommitException;

import java.util.function.Supplier;

/** Runs the work and tells whether a transaction is open. */
final class RecordingUnitOfWork implements UnitOfWork {

    boolean open;
    int transactions;
    /** Thrown by every next transaction, before its work. */
    RuntimeException fail;

    private int lost = -1;
    private boolean arrives;
    private Runnable meanwhile = () -> { };

    /** The database does not answer to the commit of that transaction, counting from 1. It may arrive or not. */
    void loseTheCommit(int transaction, boolean arrives, Runnable meanwhile) {
        this.lost = transaction;
        this.arrives = arrives;
        this.meanwhile = meanwhile;
    }

    void loseTheCommit(int transaction, boolean arrives) {
        loseTheCommit(transaction, arrives, () -> { });
    }

    @Override
    public <T> T execute(Supplier<T> work) {
        if (fail != null) {
            throw fail;
        }
        transactions++;
        boolean unknown = transactions == lost;
        if (!unknown || arrives) {
            open = true;
            try {
                T result = work.get();
                if (!unknown) {
                    return result;
                }
            } finally {
                open = false;
            }
        }
        meanwhile.run();
        throw new UnknownCommitException(new IllegalStateException("connection reset"));
    }
}
