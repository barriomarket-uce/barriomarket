package ec.barriomarket.shared.database;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.dao.InvalidDataAccessApiUsageException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.dao.RecoverableDataAccessException;
import org.springframework.dao.UncategorizedDataAccessException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.transaction.TransactionTimedOutException;

import java.sql.SQLException;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

class DatabaseFailuresTest {

    static Stream<RuntimeException> mayBeGoneInTheNextAttempt() {
        return Stream.of(
                new CannotCreateTransactionException("no free connection"),
                new DataAccessResourceFailureException("the connection was cut"),
                new RecoverableDataAccessException("the connection was closed"),
                new QueryTimeoutException("canceling statement due to user request"),
                new CannotAcquireLockException("lock timeout"),
                new PessimisticLockingFailureException("deadlock"),
                new TransactionTimedOutException("out of time"),
                new TransactionSystemException("the commit got no answer"),
                // As JPA gives the rollback of a connection that the pool has closed
                uncategorized(new IllegalStateException(new SQLException("Connection is closed"))),
                uncategorized(new SQLException("This connection has been closed.", "08003")));
    }

    static Stream<RuntimeException> areErrorsOfTheService() {
        return Stream.of(
                new DuplicateKeyException("unique constraint"),
                new InvalidDataAccessApiUsageException("bad call"),
                new IllegalStateException("bug"),
                uncategorized(new SQLException("not supported", "0A000")),
                uncategorized(new IllegalStateException("bug")));
    }

    private static RuntimeException uncategorized(Throwable cause) {
        return new UncategorizedDataAccessException("uncategorized", cause) {
        };
    }

    @ParameterizedTest
    @MethodSource("mayBeGoneInTheNextAttempt")
    void isTransient(RuntimeException e) {
        assertThat(DatabaseFailures.isTransient(e)).isTrue();
    }

    @ParameterizedTest
    @MethodSource("areErrorsOfTheService")
    void isNotTransient(RuntimeException e) {
        assertThat(DatabaseFailures.isTransient(e)).isFalse();
    }
}
