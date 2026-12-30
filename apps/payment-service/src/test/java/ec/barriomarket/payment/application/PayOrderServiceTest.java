package ec.barriomarket.payment.application;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.NotPayableReason;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.OrderState;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TenantId;
import ec.barriomarket.payment.domain.model.TestCard;
import ec.barriomarket.payment.ports.in.ChargePermit;
import ec.barriomarket.payment.ports.in.PayOrderResult;
import ec.barriomarket.payment.ports.in.SettlePaymentUseCase;
import ec.barriomarket.payment.ports.in.SettlePaymentUseCase.Settled;
import ec.barriomarket.payment.ports.in.StartPaymentUseCase;
import ec.barriomarket.payment.ports.in.StartPaymentUseCase.Start;
import ec.barriomarket.payment.ports.out.GatewayUnavailableException;
import ec.barriomarket.payment.ports.out.PaymentGateway;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class PayOrderServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-30T12:00:00Z");
    private static final CustomerId CUSTOMER = new CustomerId("customer");
    private static final PayableOrder ORDER = PayableOrder.created(new OrderId(UUID.randomUUID()),
            new PayableOrder.Content(new TenantId("store"), CUSTOMER, Money.of("12.50", "USD")));
    private static final Payment PAYMENT = Payment.start(PaymentId.random(), ORDER, NOW);

    private final StartPaymentUseCase start = mock(StartPaymentUseCase.class);
    private final PaymentGateway gateway = mock(PaymentGateway.class);
    private final SettlePaymentUseCase settle = mock(SettlePaymentUseCase.class);
    private final PayOrderService service = new PayOrderService(start, gateway, settle);

    private PayOrderResult pay(ChargePermit permit) {
        return service.pay(ORDER.id(), CUSTOMER, TestCard.APPROVED, permit);
    }

    private void started() {
        when(start.start(ORDER.id(), CUSTOMER)).thenReturn(new Start.Started(PAYMENT));
    }

    private void settledAs(ChargeResult result, Payment stored, OrderState state) {
        when(gateway.charge(PAYMENT.id(), PAYMENT.amount(), TestCard.APPROVED)).thenReturn(result);
        when(settle.settle(PAYMENT, result)).thenReturn(new Settled(stored, state));
    }

    @Test
    void chargesTheStoredAmountWithTheIdOfThePayment() {
        started();
        Payment captured = PAYMENT.settled(ChargeResult.APPROVED, NOW);
        settledAs(ChargeResult.APPROVED, captured, OrderState.OPEN);
        assertThat(pay(payment -> true)).isEqualTo(new PayOrderResult.Approved(captured, true));
        verify(gateway).charge(PAYMENT.id(), Money.of("12.50", "USD"), TestCard.APPROVED);
    }

    @Test
    void theAnswerIsWhatIsStored() {
        started();
        Payment declined = PAYMENT.settled(ChargeResult.CARD_DECLINED, NOW);
        settledAs(ChargeResult.CARD_DECLINED, declined, OrderState.OPEN);
        assertThat(pay(payment -> true)).isEqualTo(new PayOrderResult.Declined(declined));

        Payment voided = PAYMENT.settled(ChargeResult.VOIDED, NOW);
        settledAs(ChargeResult.VOIDED, voided, OrderState.OPEN);
        assertThat(pay(payment -> true)).isEqualTo(new PayOrderResult.NotCompleted(voided));

        Payment refund = PAYMENT.settled(ChargeResult.APPROVED, NOW).refundRequested(NOW);
        settledAs(ChargeResult.APPROVED, refund, OrderState.REJECTED);
        assertThat(pay(payment -> true)).isEqualTo(new PayOrderResult.NotPayable(NotPayableReason.REJECTED));
    }

    @Test
    void withoutThePermitTheGatewayIsNotCalled() {
        started();
        assertThat(pay(payment -> false)).isEqualTo(new PayOrderResult.NotAttempted());
        verifyNoInteractions(gateway, settle);
    }

    /** The commit may have worked: the resolver voids the attempt if it is there. */
    @Test
    void ifTheAttemptMayNotBeStoredTheGatewayIsNotCalled() {
        when(start.start(any(), any())).thenThrow(new IllegalStateException("connection lost in the commit"));
        assertThatThrownBy(() -> pay(payment -> true)).isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(gateway, settle);
    }

    @Test
    void afterTheCallEveryFailureLeavesThePaymentInProcess() {
        started();
        when(gateway.charge(any(), any(), any())).thenThrow(new GatewayUnavailableException("no answer"));
        assertThat(pay(payment -> true)).isEqualTo(new PayOrderResult.InProgress(PAYMENT));
        verifyNoInteractions(settle);
    }

    @Test
    void alsoWhenTheResultCannotBeStored() {
        started();
        when(gateway.charge(any(), any(), any())).thenReturn(ChargeResult.APPROVED);
        when(settle.settle(any(), any())).thenThrow(new IllegalStateException("no database"));
        assertThat(pay(payment -> true)).isEqualTo(new PayOrderResult.InProgress(PAYMENT));
    }

    @Test
    void anOrderThatIsNotChargedNeedsNoGateway() {
        PayOrderResult answer = new PayOrderResult.OrderNotFound();
        when(start.start(ORDER.id(), CUSTOMER)).thenReturn(new Start.Answered(answer));
        assertThat(pay(payment -> true)).isSameAs(answer);
        verifyNoInteractions(gateway, settle);
    }
}
