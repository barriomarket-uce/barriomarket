package ec.barriomarket.payment.adapters.in.scheduling;

import ec.barriomarket.payment.ports.in.ResolvePaymentUseCase;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Resolves the payments that are due. It runs in every replica: each one takes the payments that the others do not hold. */
@Component
@ConditionalOnProperty(prefix = "payment.resolver", name = "enabled", havingValue = "true", matchIfMissing = true)
public class ResolvePaymentsJob {

    private static final Logger log = LoggerFactory.getLogger(ResolvePaymentsJob.class);

    private final ResolvePaymentUseCase resolvePayment;
    private final int maxPerPass;

    public ResolvePaymentsJob(ResolvePaymentUseCase resolvePayment,
                              @Value("${payment.resolver.max-per-pass}") int maxPerPass) {
        this.resolvePayment = resolvePayment;
        this.maxPerPass = maxPerPass;
    }

    @Scheduled(fixedDelayString = "${payment.resolver.fixed-delay-ms}",
            initialDelayString = "${payment.resolver.fixed-delay-ms}")
    public void resolve() {
        try {
            for (int i = 0; i < maxPerPass && resolvePayment.resolveNext(); i++) {
                // Each call resolves one
            }
        } catch (RuntimeException e) {
            log.warn("The pending payments could not be read; the next pass tries again: {}", e.toString());
        }
    }
}
