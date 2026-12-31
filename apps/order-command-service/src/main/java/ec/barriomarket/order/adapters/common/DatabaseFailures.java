package ec.barriomarket.order.adapters.common;

import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.RecoverableDataAccessException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.transaction.TransactionException;

/** Which errors of the database may be gone in the next attempt. */
public final class DatabaseFailures {

    private DatabaseFailures() {
    }

    /** No free connection, a connection that was cut, a lock that took too long or a transaction out of time. */
    public static boolean isTransient(Throwable e) {
        return e instanceof TransactionException
                || e instanceof TransientDataAccessException
                || e instanceof RecoverableDataAccessException
                || e instanceof DataAccessResourceFailureException;
    }
}
