package ec.barriomarket.orderquery.adapters.in.rest;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.servlet.HandlerMapping;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class OrderMdcInterceptorTest {

    private final OrderMdcInterceptor interceptor = new OrderMdcInterceptor();

    @AfterEach
    void clear() {
        MDC.clear();
    }

    @Test
    void putsTheTenantAndTheOrderAndRemovesThemAfterwards() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("X-Tenant-Id", "tenant-a");
        request.addHeader("X-User-Groups", "TENANT_STAFF");
        request.setAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE, Map.of("orderId", "order-1"));
        MockHttpServletResponse response = new MockHttpServletResponse();

        interceptor.preHandle(request, response, new Object());
        assertThat(MDC.get("tenantId")).isEqualTo("tenant-a");
        assertThat(MDC.get("orderId")).isEqualTo("order-1");

        interceptor.afterCompletion(request, response, new Object(), null);
        assertThat(MDC.get("tenantId")).isNull();
        assertThat(MDC.get("orderId")).isNull();
    }

    @Test
    void theHeaderOfACustomerIsNotLogged() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("X-Tenant-Id", "tenant-a");
        request.addHeader("X-User-Groups", "CUSTOMER");

        interceptor.preHandle(request, new MockHttpServletResponse(), new Object());

        assertThat(MDC.get("tenantId")).isNull();
    }

    @Test
    void leavesOutValuesThatDoNotLookLikeIds() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("X-Tenant-Id", "tenant a\nforged");
        request.addHeader("X-User-Groups", "TENANT_STAFF");

        interceptor.preHandle(request, new MockHttpServletResponse(), new Object());

        assertThat(MDC.get("tenantId")).isNull();
    }
}
