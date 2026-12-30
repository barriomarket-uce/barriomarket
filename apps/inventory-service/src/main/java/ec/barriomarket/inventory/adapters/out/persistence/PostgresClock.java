package ec.barriomarket.inventory.adapters.out.persistence;

import ec.barriomarket.inventory.ports.out.ServerClock;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.OffsetDateTime;

/**
 * The clock of PostgreSQL. clock_timestamp() and not now(), which is the start of the transaction: after waiting
 * for a lock, it would still see an expired reservation as current.
 */
@Component
public class PostgresClock implements ServerClock {

    private final JdbcClient jdbc;

    public PostgresClock(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Instant now() {
        return jdbc.sql("SELECT clock_timestamp()").query(OffsetDateTime.class).single().toInstant();
    }
}
