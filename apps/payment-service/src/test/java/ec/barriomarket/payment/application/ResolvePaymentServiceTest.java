package ec.barriomarket.payment.application;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.OrderState;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TenantId;
import ec.barriomarket.payment.ports.in.ClaimPaymentUseCase;
import ec.barriomarket.payment.ports.in.CompleteRefundUseCase;
import ec.barriomarket.payment.ports.in.SettlePaymentUseCase;
import ec.barriomarket.payment.ports.in.SettlePaymentUseCase.Settled;
import ec.barriomarket.payment.ports.out.GatewayUnavailableException;
import ec.barriomarket.payment.ports.out.PaymentGateway;
import ec.barriomarket.payment.ports.out.PaymentMonitor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class ResolvePaymentServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-30T12:00:00Z");
    private static final Payment PAYMENT = Payment.start(PaymentId.random(),
            PayableOrder.created(new OrderId(UUID.randomUUID()), new PayableOrder.Content(new TenantId("store"),
                    new CustomerId("customer"), Money.of("12.50", "USD"))), NOW);
    private static final Payment REFUND = PAYMENT.settled(ChargeResult.APPROVED, NOW).refundRequested(NOW);

    private final ClaimPaymentUseCase claim = mock(ClaimPaymentUseCase.class);
    private final PaymentGateway gateway = mock(PaymentGateway.class);
    private final SettlePaymentUseCase settle = mock(SettlePaymentUseCase.class);
    private final CompleteRefundUseCase complete = mock(CompleteRefundUseCase.class);
    private final PaymentMonitor monitor = mock(PaymentMonitor.class);
    private final ResolvePaymentService service =
            new ResolvePaymentService(claim, gateway, settle, complete, monitor);

    @BeforeEach
    void settles() {
        when(settle.settle(any(), any())).thenReturn(new Settled(PAYMENT, OrderState.OPEN));
    }

    @Test
    void withNothingPendingItAsksNobody() {
        when(claim.claimNext()).thenReturn(Optional.empty());
        assertThat(service.resolveNext()).isFalse();
        verifyNoInteractions(gateway, settle, complete);
    }

    @ParameterizedTest
    @EnumSource(ChargeResult.class)
    void storesWhatTheGatewayKnows(ChargeResult result) {
        when(claim.claimNext()).thenReturn(Optional.of(PAYMENT));
        when(gateway.find(PAYMENT.id())).thenReturn(Optional.of(result));
        assertThat(service.resolveNext()).isTrue();
        verify(settle).settle(PAYMENT, result);
        verify(gateway, never()).voidCharge(any());
    }

    /** VOIDED only if the gateway says so: a charge can arrive between the question and the void. */
    @ParameterizedTest
    @EnumSource(ChargeResult.class)
    void anUnknownAttemptEndsAsTheVoidSays(ChargeResult result) {
        when(claim.claimNext()).thenReturn(Optional.of(PAYMENT));
        when(gateway.find(PAYMENT.id())).thenReturn(Optional.empty());
        when(gateway.voidCharge(PAYMENT.id())).thenReturn(result);
        service.resolveNext();
        verify(settle).settle(PAYMENT, result);
    }

    @Test
    void withoutAnAnswerThePaymentStaysAsItWas() {
        when(claim.claimNext()).thenReturn(Optional.of(PAYMENT));
        when(gateway.find(any())).thenReturn(Optional.empty());
        when(gateway.voidCharge(any())).thenThrow(new GatewayUnavailableException("no answer"));
        assertThat(service.resolveNext()).isTrue();
        verifyNoInteractions(settle, complete);
    }

    @Test
    void refunds() {
        when(claim.claimNext()).thenReturn(Optional.of(REFUND));
        assertThat(service.resolveNext()).isTrue();
        verify(gateway).refund(REFUND.id());
        verify(complete).complete(REFUND);
        verify(monitor, never()).refundFailed();
    }

    @Test
    void aRefundThatFailsIsCountedAndNotStored() {
        when(claim.claimNext()).thenReturn(Optional.of(REFUND));
        doThrow(new GatewayUnavailableException("no answer")).when(gateway).refund(any());
        assertThat(service.resolveNext()).isTrue();
        verify(monitor).refundFailed();
        verifyNoInteractions(complete);
    }
}
