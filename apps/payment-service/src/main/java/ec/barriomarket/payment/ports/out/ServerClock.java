package ec.barriomarket.payment.ports.out;

import java.time.Instant;

/** The only clock that every replica shares. */
public interface ServerClock {

    Instant now();
}
