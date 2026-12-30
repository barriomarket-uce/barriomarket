package ec.barriomarket.inventory.adapters.in.scheduling;

import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Gives the stock of the expired reservations back. It runs in every replica: each one takes the reservations that
 * the others do not hold. Between two passes, an expired reservation still keeps its units, but nobody can confirm it.
 */
@Component
@ConditionalOnProperty(prefix = "inventory.expiration", name = "enabled", havingValue = "true", matchIfMissing = true)
public class ExpirationJob {

    private static final Logger log = LoggerFactory.getLogger(ExpirationJob.class);

    private final ExpireReservationUseCase expireReservation;
    private final int maxPerPass;

    public ExpirationJob(ExpireReservationUseCase expireReservation,
                         @Value("${inventory.expiration.max-per-pass}") int maxPerPass) {
        this.expireReservation = expireReservation;
        this.maxPerPass = maxPerPass;
    }

    @Scheduled(fixedDelayString = "${inventory.expiration.fixed-delay-ms}",
            initialDelayString = "${inventory.expiration.fixed-delay-ms}")
    public void expire() {
        int expired = 0;
        try {
            while (expired < maxPerPass && expireReservation.expireNext()) {
                expired++;
            }
        } catch (RuntimeException e) {
            log.warn("The expired reservations could not be closed; the next pass tries again: {}", e.toString());
        }
        if (expired > 0) {
            log.info("Expired reservations closed: {}", expired);
        }
    }
}
