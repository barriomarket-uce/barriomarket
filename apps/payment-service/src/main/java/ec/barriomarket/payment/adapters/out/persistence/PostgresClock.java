package ec.barriomarket.payment.adapters.out.persistence;

import ec.barriomarket.payment.ports.out.ServerClock;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.OffsetDateTime;

/** The clock of PostgreSQL. clock_timestamp() and not now(), which is the start of the transaction. */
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
