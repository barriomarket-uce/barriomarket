package ec.barriomarket.inventory.ports.out;

import java.time.Instant;

/**
 * The only clock that decides when a reservation expires, common to every replica: the clocks of the pods can
 * differ. It is read when the reservation is already locked, because waiting for the lock takes time.
 */
public interface ServerClock {

    Instant now();
}
