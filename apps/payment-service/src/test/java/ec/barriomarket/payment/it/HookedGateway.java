package ec.barriomarket.payment.it;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TestCard;
import ec.barriomarket.payment.ports.out.PaymentGateway;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

/**
 * The simulator with something to do right before or after each call: wait for another thread, fail, or end the
 * request with a {@link Crash}, which leaves everything as a pod that dies at that point.
 */
final class HookedGateway implements PaymentGateway {

    enum Step {
        BEFORE_CHARGE, AFTER_CHARGE, BEFORE_FIND, AFTER_FIND, BEFORE_VOID, AFTER_VOID, BEFORE_REFUND, AFTER_REFUND
    }

    /** An Error: no step of the service stores anything after it. */
    static final class Crash extends Error {
        Crash() {
            super("The pod dies here", null, false, false);
        }
    }

    /** Found by the component scan of every instance of the tests. */
    @Component
    static class Wrapper implements BeanPostProcessor {
        @Override
        public Object postProcessAfterInitialization(Object bean, String beanName) {
            return bean instanceof PaymentGateway gateway ? new HookedGateway(gateway) : bean;
        }
    }

    private final PaymentGateway real;
    private final Map<Step, Consumer<PaymentId>> hooks = new ConcurrentHashMap<>();

    private HookedGateway(PaymentGateway real) {
        this.real = real;
    }

    void on(Step step, Consumer<PaymentId> hook) {
        hooks.put(step, hook);
    }

    void crash(Step step) {
        on(step, key -> {
            throw new Crash();
        });
    }

    void reset() {
        hooks.clear();
    }

    /** The company itself, without the hooks. */
    PaymentGateway real() {
        return real;
    }

    private void run(Step step, PaymentId key) {
        hooks.getOrDefault(step, ignored -> { }).accept(key);
    }

    @Override
    public ChargeResult charge(PaymentId key, Money amount, TestCard card) {
        run(Step.BEFORE_CHARGE, key);
        ChargeResult result = real.charge(key, amount, card);
        run(Step.AFTER_CHARGE, key);
        return result;
    }

    @Override
    public Optional<ChargeResult> find(PaymentId key) {
        run(Step.BEFORE_FIND, key);
        Optional<ChargeResult> result = real.find(key);
        run(Step.AFTER_FIND, key);
        return result;
    }

    @Override
    public ChargeResult voidCharge(PaymentId key) {
        run(Step.BEFORE_VOID, key);
        ChargeResult result = real.voidCharge(key);
        run(Step.AFTER_VOID, key);
        return result;
    }

    @Override
    public void refund(PaymentId key) {
        run(Step.BEFORE_REFUND, key);
        real.refund(key);
        run(Step.AFTER_REFUND, key);
    }
}
