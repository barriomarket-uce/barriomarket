package ec.barriomarket.payment.adapters.in.rest;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.NotPayableReason;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TenantId;
import ec.barriomarket.payment.domain.model.TestCard;
import ec.barriomarket.payment.ports.in.ChargePermit;
import ec.barriomarket.payment.ports.in.GetPaymentUseCase;
import ec.barriomarket.payment.ports.in.GetPaymentUseCase.OrderPayment;
import ec.barriomarket.payment.ports.in.PayOrderResult;
import ec.barriomarket.payment.ports.in.PayOrderUseCase;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(PaymentController.class)
@Import({RequestDeadline.class, PaymentRequestReader.class, PaymentControllerTest.FixedClock.class})
class PaymentControllerTest {

    private static final Instant NOW = Instant.parse("2026-12-30T12:00:00Z");
    private static final CustomerId CUSTOMER = new CustomerId("customer-sub");
    private static final PayableOrder ORDER = PayableOrder.created(new OrderId(UUID.randomUUID()),
            new PayableOrder.Content(new TenantId("store"), CUSTOMER, Money.of("12.50", "USD")));
    private static final Payment STARTED = Payment.start(PaymentId.random(), ORDER, NOW);
    private static final Payment CAPTURED = STARTED.settled(ChargeResult.APPROVED, NOW.plusSeconds(1));
    private static final String APPROVED_CARD = "4242424242424242";

    @TestConfiguration(proxyBeanMethods = false)
    static class FixedClock {
        @Bean
        Clock clock() {
            return Clock.fixed(NOW, ZoneOffset.UTC);
        }
    }

    @Autowired
    private MockMvc mvc;
    @MockitoBean
    private PayOrderUseCase payOrder;
    @MockitoBean
    private GetPaymentUseCase getPayment;

    private static MockHttpServletRequestBuilder as(String group, MockHttpServletRequestBuilder request) {
        return request.header("X-User-Id", CUSTOMER.value()).header("X-User-Groups", group);
    }

    private static String body(String orderId, String number, String cvc, String expiry) {
        return """
                {"orderId":"%s","card":{"number":"%s","cvc":"%s","expiry":"%s"}}""".formatted(orderId, number, cvc, expiry);
    }

    private ResultActions send(String body) throws Exception {
        return mvc.perform(as("CUSTOMER", post("/api/v1/payments")).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions payWith(String number) throws Exception {
        return send(body(ORDER.id().toString(), number, "907", "12/40"));
    }

    private void answer(PayOrderResult result) {
        when(payOrder.pay(any(), any(), any(), any())).thenReturn(result);
    }

    @Test
    void aChargeIsCreated() throws Exception {
        answer(new PayOrderResult.Approved(CAPTURED, true));
        payWith(APPROVED_CARD).andExpect(status().isCreated())
                .andExpect(header().string("Location", "/api/v1/payments/" + ORDER.id()))
                .andExpect(jsonPath("$.code").value("PAYMENT_APPROVED"))
                .andExpect(jsonPath("$.paymentId").value(CAPTURED.id().toString()))
                .andExpect(jsonPath("$.orderId").value(ORDER.id().toString()))
                .andExpect(jsonPath("$.amount").value("12.50"))
                .andExpect(jsonPath("$.currency").value("USD"))
                .andExpect(jsonPath("$.createdAt").value("2026-12-30T12:00:00Z"))
                .andExpect(jsonPath("$.changedAt").value("2026-12-30T12:00:01Z"));
        verify(payOrder).pay(eq(ORDER.id()), eq(CUSTOMER), eq(TestCard.APPROVED), any(ChargePermit.class));
    }

    @Test
    void repeatingGivesTheSamePayment() throws Exception {
        answer(new PayOrderResult.Approved(CAPTURED, false));
        payWith(APPROVED_CARD).andExpect(status().isOk()).andExpect(header().doesNotExist("Location"))
                .andExpect(jsonPath("$.code").value("PAYMENT_APPROVED"))
                .andExpect(jsonPath("$.paymentId").value(CAPTURED.id().toString()));
    }

    @Test
    void withoutAResultItIsInProcess() throws Exception {
        answer(new PayOrderResult.InProgress(STARTED));
        payWith(APPROVED_CARD).andExpect(status().isAccepted()).andExpect(header().exists("Retry-After"))
                .andExpect(jsonPath("$.code").value("PAYMENT_IN_PROGRESS"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"CARD_DECLINED", "INSUFFICIENT_FUNDS"})
    void aDecline(String result) throws Exception {
        answer(new PayOrderResult.Declined(STARTED.settled(ChargeResult.valueOf(result), NOW)));
        payWith(APPROVED_CARD).andExpect(status().isPaymentRequired())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value(result));
    }

    @Test
    void anAttemptThatWasVoided() throws Exception {
        answer(new PayOrderResult.NotCompleted(STARTED.settled(ChargeResult.VOIDED, NOW)));
        payWith(APPROVED_CARD).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PAYMENT_NOT_COMPLETED"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"CANCELLED", "REJECTED", "ALREADY_PAID", "NOTHING_TO_PAY"})
    void anOrderThatCannotBePaid(String reason) throws Exception {
        answer(new PayOrderResult.NotPayable(NotPayableReason.valueOf(reason)));
        payWith(APPROVED_CARD).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ORDER_NOT_PAYABLE"))
                .andExpect(jsonPath("$.reason").value(reason));
    }

    @Test
    void anUnknownOrder() throws Exception {
        answer(new PayOrderResult.OrderNotFound());
        payWith(APPROVED_CARD).andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("ORDER_NOT_FOUND"));
    }

    @Test
    void unavailableOnlyWithoutACall() throws Exception {
        answer(new PayOrderResult.NotAttempted());
        payWith(APPROVED_CARD).andExpect(status().isServiceUnavailable()).andExpect(header().exists("Retry-After"))
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("PAYMENT_UNAVAILABLE"));
        when(payOrder.pay(any(), any(), any(), any())).thenThrow(new QueryTimeoutException("lock"));
        payWith(APPROVED_CARD).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("PAYMENT_UNAVAILABLE"));
    }

    @ParameterizedTest
    @CsvSource({"4242424242424242,APPROVED", "4242 4242 4242 4242,APPROVED", "4000-0000-0000-0002,DECLINED",
            "4000000000009995,INSUFFICIENT_FUNDS", "4000000000000119,NO_ANSWER"})
    void theTestCards(String number, TestCard card) throws Exception {
        answer(new PayOrderResult.OrderNotFound());
        payWith(number);
        verify(payOrder).pay(any(), any(), eq(card), any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"4111111111111111", "5555 5555 5555 4444", "", "card", "42424242424242424"})
    void anyOtherNumberIsRefusedBeforeTheGateway(String number) throws Exception {
        String response = payWith(number).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("TEST_CARDS_ONLY")).andReturn().getResponse().getContentAsString();
        if (number.length() > 4) {
            assertThat(response).doesNotContain(number);
        }
        verifyNoInteractions(payOrder);
    }

    /** This month is still valid; the clock says December 2026. */
    @ParameterizedTest
    @CsvSource({"907,12/26,404", "907,11/26,400", "907,12/19,400", "907,13/40,400", "907,1/40,400", "907,12-40,400",
            "907,12/2040,400", "90,12/40,400", "9071,12/40,400", "abc,12/40,400"})
    void theCvcAndTheExpiry(String cvc, String expiry, int expected) throws Exception {
        answer(new PayOrderResult.OrderNotFound());
        String response = send(body(ORDER.id().toString(), APPROVED_CARD, cvc, expiry)).andExpect(status().is(expected))
                .andReturn().getResponse().getContentAsString();
        if (expected == 400) {
            assertThat(response).contains("INVALID_REQUEST").doesNotContain(expiry).doesNotContain(APPROVED_CARD);
            verifyNoInteractions(payOrder);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "", "null", "[]", "\"4242424242424242\"", "4242424242424242", "{",
            "{\"orderId\":\"4242424242424242\",\"card\":{\"number\":\"4242424242424242\",\"cvc\":\"907\",\"expiry\":\"12/40\"}}",
            "{\"orderId\":\"7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10\"}",
            "{\"orderId\":\"7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10\",\"card\":\"4242424242424242\"}",
            "{\"orderId\":\"7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10\",\"card\":{\"number\":4242424242424242,\"cvc\":\"907\",\"expiry\":\"12/40\"}}",
            "{\"orderId\":\"7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10\",\"card\":{\"number\":\"4242424242424242\",\"cvc\":907,\"expiry\":\"12/40\"}}",
            "{\"orderId\":\"7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10\",\"card\":{\"number\":\"4242424242424242\"\"cvc\":\"907\"}}"})
    void aBodyThatCannotBeReadIsNotRepeated(String body) throws Exception {
        String response = send(body).andExpect(status().isBadRequest())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST")).andReturn().getResponse().getContentAsString();
        assertThat(response).doesNotContain("4242").doesNotContain("907");
        verifyNoInteractions(payOrder);
    }

    @Test
    void aBodyThatIsTooLong() throws Exception {
        send(body(ORDER.id().toString(), APPROVED_CARD, "907", "12/40") + " ".repeat(4096))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(payOrder);
    }

    @Test
    void theErrorsOfTheFrameworkRepeatNothing() throws Exception {
        for (MockHttpServletRequestBuilder request : new MockHttpServletRequestBuilder[] {
                post("/api/v1/payments").contentType("text/" + APPROVED_CARD).content(APPROVED_CARD),
                delete("/api/v1/payments/" + APPROVED_CARD),
                get("/api/v1/payments/" + APPROVED_CARD),
                get("/api/v1/payments/" + APPROVED_CARD + "/" + APPROVED_CARD)}) {
            var response = mvc.perform(as("CUSTOMER", request)).andReturn().getResponse();
            assertThat(response.getStatus()).isBetween(400, 499);
            assertThat(response.getContentAsString()).isNotEmpty().doesNotContain("4242");
        }
    }

    @Test
    void readsTheLastAttempt() throws Exception {
        for (var expected : java.util.Map.of(STARTED, "PAYMENT_IN_PROGRESS", CAPTURED, "PAYMENT_APPROVED",
                STARTED.settled(ChargeResult.CARD_DECLINED, NOW), "CARD_DECLINED",
                STARTED.settled(ChargeResult.INSUFFICIENT_FUNDS, NOW), "INSUFFICIENT_FUNDS",
                STARTED.settled(ChargeResult.VOIDED, NOW), "PAYMENT_NOT_COMPLETED",
                CAPTURED.refundRequested(NOW), "REFUND_IN_PROGRESS",
                CAPTURED.refundRequested(NOW).refunded(NOW), "PAYMENT_REFUNDED").entrySet()) {
            when(getPayment.paymentOf(ORDER.id(), CUSTOMER))
                    .thenReturn(Optional.of(new OrderPayment(Optional.of(expected.getKey()))));
            mvc.perform(as("CUSTOMER", get("/api/v1/payments/" + ORDER.id()))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value(expected.getValue()));
        }
    }

    @Test
    void nothingToRead() throws Exception {
        when(getPayment.paymentOf(ORDER.id(), CUSTOMER)).thenReturn(Optional.empty());
        mvc.perform(as("CUSTOMER", get("/api/v1/payments/" + ORDER.id()))).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ORDER_NOT_FOUND"));
        when(getPayment.paymentOf(ORDER.id(), CUSTOMER)).thenReturn(Optional.of(new OrderPayment(Optional.empty())));
        mvc.perform(as("CUSTOMER", get("/api/v1/payments/" + ORDER.id()))).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("PAYMENT_NOT_FOUND"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF", "COURIER", "PLATFORM_ADMIN", ""})
    void onlyForCustomers(String group) throws Exception {
        mvc.perform(as(group, post("/api/v1/payments")).contentType(MediaType.APPLICATION_JSON)
                .content(body(ORDER.id().toString(), APPROVED_CARD, "907", "12/40"))).andExpect(status().isForbidden());
        mvc.perform(as(group, get("/api/v1/payments/" + ORDER.id()))).andExpect(status().isForbidden());
        verifyNoInteractions(payOrder, getPayment);
    }

    @Test
    void withoutACaller() throws Exception {
        mvc.perform(get("/api/v1/payments/" + ORDER.id()).header("X-User-Groups", "CUSTOMER"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(getPayment);
    }
}
