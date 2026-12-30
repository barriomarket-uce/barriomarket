package ec.barriomarket.inventory.adapters.common;

import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.RecoverableDataAccessException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.transaction.TransactionException;

/** Which errors of the database may be gone in the next attempt. */
public final class DatabaseFailures {

    private DatabaseFailures() {
    }

    /**
     * No free connection, a connection that was cut, a lock that took too long, a deadlock, or a transaction out of
     * time. A broken constraint is not one of them: it is an error of the service.
     */
    public static boolean isTransient(RuntimeException e) {
        return e instanceof TransactionException
                || e instanceof TransientDataAccessException
                || e instanceof RecoverableDataAccessException
                || e instanceof DataAccessResourceFailureException;
    }
}
