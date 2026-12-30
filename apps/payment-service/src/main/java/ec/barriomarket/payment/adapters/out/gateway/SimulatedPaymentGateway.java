package ec.barriomarket.payment.adapters.out.gateway;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TestCard;
import ec.barriomarket.payment.ports.out.GatewayUnavailableException;
import ec.barriomarket.payment.ports.out.PaymentGateway;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.time.Duration;
import java.util.Optional;
import java.util.function.Supplier;

/**
 * Plays the payment company. Its records are in a table of their own, so they outlive a restart and every replica
 * sees the same ones, but nothing else about it is shared: it refuses to run inside a transaction of the service,
 * because a real gateway would not be part of it either, and each statement commits by itself.
 *
 * <p>The primary key decides between a charge and a void of the same key: the first one that arrives stays.
 */
public class SimulatedPaymentGateway implements PaymentGateway {

    private static final int STATEMENT_TIMEOUT_SECONDS = 1;

    private final JdbcClient jdbc;
    private final Duration answerTimeout;

    /** @param answerTimeout how long the service waits for an answer that does not arrive */
    public SimulatedPaymentGateway(DataSource dataSource, Duration answerTimeout) {
        JdbcTemplate template = new JdbcTemplate(dataSource);
        template.setQueryTimeout(STATEMENT_TIMEOUT_SECONDS);
        this.jdbc = JdbcClient.create(template);
        this.answerTimeout = answerTimeout;
    }

    @Override
    public ChargeResult charge(PaymentId key, Money amount, TestCard card) {
        ChargeResult result = call(() -> {
            jdbc.sql("""
                            INSERT INTO simulated_gateway_charges (idempotency_key, status, amount, currency)
                            VALUES (:key, :status, :amount, :currency)
                            ON CONFLICT (idempotency_key) DO NOTHING
                            """)
                    .param("key", key.value())
                    .param("status", resultOf(card).name())
                    .param("amount", amount.amount())
                    .param("currency", amount.currency())
                    .update();
            return read(key).orElseThrow();
        });
        if (card == TestCard.NO_ANSWER) {
            waitForNothing();
        }
        return result;
    }

    @Override
    public Optional<ChargeResult> find(PaymentId key) {
        return call(() -> read(key));
    }

    @Override
    public ChargeResult voidCharge(PaymentId key) {
        return call(() -> {
            jdbc.sql("""
                            INSERT INTO simulated_gateway_charges (idempotency_key, status) VALUES (:key, 'VOIDED')
                            ON CONFLICT (idempotency_key) DO NOTHING
                            """)
                    .param("key", key.value())
                    .update();
            return read(key).orElseThrow();
        });
    }

    @Override
    public void refund(PaymentId key) {
        int charges = call(() -> jdbc.sql("""
                        UPDATE simulated_gateway_charges SET refunded_at = COALESCE(refunded_at, clock_timestamp())
                        WHERE idempotency_key = :key AND status = 'APPROVED'
                        """)
                .param("key", key.value())
                .update());
        if (charges != 1) {
            throw new IllegalStateException("The gateway has no charge to give back for " + key);
        }
    }

    private Optional<ChargeResult> read(PaymentId key) {
        return jdbc.sql("SELECT status FROM simulated_gateway_charges WHERE idempotency_key = :key")
                .param("key", key.value())
                .query(String.class).optional().map(ChargeResult::valueOf);
    }

    private static ChargeResult resultOf(TestCard card) {
        return switch (card) {
            case APPROVED, NO_ANSWER -> ChargeResult.APPROVED;
            case DECLINED -> ChargeResult.CARD_DECLINED;
            case INSUFFICIENT_FUNDS -> ChargeResult.INSUFFICIENT_FUNDS;
        };
    }

    /** Without a connection: the statements are over. */
    private void waitForNothing() {
        try {
            Thread.sleep(answerTimeout);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        throw new GatewayUnavailableException("The gateway did not answer in time");
    }

    private static <T> T call(Supplier<T> operation) {
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("The gateway cannot be called inside a transaction");
        }
        try {
            return operation.get();
        } catch (DataAccessException e) {
            throw new GatewayUnavailableException("The gateway did not answer", e);
        }
    }
}
