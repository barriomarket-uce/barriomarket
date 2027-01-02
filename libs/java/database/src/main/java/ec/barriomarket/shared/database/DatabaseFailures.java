package ec.barriomarket.shared.database;

import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.RecoverableDataAccessException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.dao.UncategorizedDataAccessException;
import org.springframework.transaction.TransactionException;

import java.sql.SQLException;

/** Which errors of the database may be gone in the next attempt. */
public final class DatabaseFailures {

    /** Class 08 of the states of SQL. */
    private static final String CONNECTION_ERRORS = "08";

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
                || e instanceof DataAccessResourceFailureException
                || e instanceof UncategorizedDataAccessException && hasLostItsConnection(e);
    }

    /**
     * JPA gives the error of the rollback instead of the first one. When the connection was cut, the rollback fails too:
     * the pool has closed the connection, and its error has no state.
     */
    private static boolean hasLostItsConnection(Throwable e) {
        for (Throwable cause = e; cause != null; cause = cause.getCause()) {
            if (cause instanceof SQLException sql) {
                return sql.getSQLState() == null || sql.getSQLState().startsWith(CONNECTION_ERRORS);
            }
        }
        return false;
    }
}
