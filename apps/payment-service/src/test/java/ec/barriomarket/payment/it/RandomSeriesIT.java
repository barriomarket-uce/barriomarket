package ec.barriomarket.payment.it;

import ec.barriomarket.payment.domain.model.OrderState;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.it.HookedGateway.Crash;
import ec.barriomarket.payment.it.HookedGateway.Step;
import ec.barriomarket.payment.ports.in.TrackOrderUseCase;
import ec.barriomarket.payment.ports.out.GatewayUnavailableException;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.TreeMap;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Thousands of random operations of eight threads in two instances, with a gateway that fails and pods that die at any
 * step. In the end, what the gateway keeps is what the payments say, and no closed order keeps any money.
 */
class RandomSeriesIT extends AbstractIntegrationTest {

    private static final int THREADS = 8;
    private static final int OPERATIONS = 400;
    private static final int ORDERS = 150;

    @Test
    void theGatewayAndThePaymentsAgree() throws Exception {
        long seed = Long.getLong("payment.seed", System.nanoTime());
        System.out.println("Seed: " + seed + " (repeat with -Dpayment.seed)");
        List<TestOrder> orders = new ArrayList<>();
        for (int i = 0; i < ORDERS; i++) {
            orders.add(newOrder());
        }
        for (Instance instance : List.of(first, second)) {
            for (Step step : Step.values()) {
                instance.gateway().on(step, failSometimes());
            }
        }
        Map<String, Integer> outcomes = new ConcurrentHashMap<>();
        List<Callable<Void>> threads = new ArrayList<>();
        for (int i = 0; i < THREADS; i++) {
            Random random = new Random(seed + i);
            threads.add(() -> {
                for (int n = 0; n < OPERATIONS; n++) {
                    outcomes.merge(operate(random, orders), 1, Integer::sum);
                }
                return null;
            });
        }
        atOnce(threads);
        first.gateway().reset();
        second.gateway().reset();
        db.sql("UPDATE payments SET next_check_at = now() - interval '1 second' WHERE next_check_at IS NOT NULL").update();
        while (first.resolveNext() | second.resolveNext()) {
            // Until nothing is pending
        }
        System.out.println(new TreeMap<>(outcomes));
        check(orders);
    }

    private static Consumer<PaymentId> failSometimes() {
        return key -> {
            int dice = ThreadLocalRandom.current().nextInt(100);
            if (dice < 5) {
                throw new GatewayUnavailableException("For the test");
            } else if (dice < 10) {
                throw new Crash();
            }
        };
    }

    private String operate(Random random, List<TestOrder> orders) {
        TestOrder order = orders.get(random.nextInt(orders.size()));
        Instance instance = random.nextBoolean() ? first : second;
        int dice = random.nextInt(100);
        if (dice < 65) {
            String card = dice < 45 ? Instance.APPROVED : dice < 55 ? Instance.DECLINED : Instance.INSUFFICIENT_FUNDS;
            return "pay: " + instance.pay(order, card).summary();
        }
        if (dice < 75) {
            OrderState state = List.of(OrderState.CANCELLED, OrderState.REJECTED, OrderState.PAID, OrderState.PAID)
                    .get(random.nextInt(4));
            return "event: " + instance.bean(TrackOrderUseCase.class).track(order.now(state));
        }
        makeDue(order);
        try {
            return "resolver: " + instance.resolveNext();
        } catch (Crash e) {
            return "resolver: crash";
        }
    }

    private void check(List<TestOrder> orders) {
        int refunds = 0;
        for (TestOrder order : orders) {
            List<String> records = gatewayRecords(order);
            List<String> charges = records.stream().filter(record -> record.startsWith("APPROVED")).toList();
            assertThat(charges).as("charges of %s", order).hasSizeLessThanOrEqualTo(1);
            boolean closed = db.sql("SELECT state IN ('CANCELLED', 'REJECTED') FROM orders WHERE order_id = ?")
                    .param(order.uuid()).query(Boolean.class).single();
            if (closed) {
                assertThat(charges).as("money of a closed order").isNotEqualTo(List.of("APPROVED"));
            }
            assertThat(events(order)).isEqualTo(charges.isEmpty() ? List.of()
                    : closed ? List.of("PaymentCaptured", "PaymentRefunded") : List.of("PaymentCaptured"));
            refunds += charges.contains("APPROVED refunded") ? 1 : 0;
        }
        BigDecimal kept = db.sql("""
                SELECT COALESCE(sum(amount), 0) FROM simulated_gateway_charges
                WHERE status = 'APPROVED' AND refunded_at IS NULL""").query(BigDecimal.class).single();
        BigDecimal captured = db.sql("SELECT COALESCE(sum(amount), 0) FROM payments WHERE status = 'CAPTURED'")
                .query(BigDecimal.class).single();
        assertThat(kept).isEqualByComparingTo(captured).isPositive();
        assertThat(refunds).isPositive();
        // One by one: the same key, the same result
        assertThat(db.sql("""
                SELECT count(*) FROM payments p LEFT JOIN simulated_gateway_charges g ON g.idempotency_key = p.payment_id
                WHERE (p.status, COALESCE(p.decline_reason, ''), g.status, g.refunded_at IS NOT NULL) NOT IN (
                    ('CAPTURED', '', 'APPROVED', false), ('REFUNDED', '', 'APPROVED', true), ('VOIDED', '', 'VOIDED', false),
                    ('DECLINED', 'CARD_DECLINED', 'CARD_DECLINED', false),
                    ('DECLINED', 'INSUFFICIENT_FUNDS', 'INSUFFICIENT_FUNDS', false))
                   OR g.status IS NULL""").query(Integer.class).single()).isZero();
        assertThat(db.sql("""
                SELECT count(*) FROM simulated_gateway_charges
                WHERE idempotency_key NOT IN (SELECT payment_id FROM payments)""").query(Integer.class).single()).isZero();
        System.out.println("Kept by the gateway: " + kept + ", captured payments: " + captured + ", refunds: " + refunds);
    }
}
