package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.shared.web.IdentityHeaders;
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
    private final MockHttpServletResponse response = new MockHttpServletResponse();

    @AfterEach
    void clearMdc() {
        MDC.clear();
    }

    @Test
    void putsTenantAndOrderInTheMdcAndRemovesThemAfterTheRequest() {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/orders/o-1/acceptance");
        request.addHeader(IdentityHeaders.TENANT_HEADER, "tenant-1");
        request.addHeader(IdentityHeaders.GROUPS_HEADER, "TENANT_OWNER");
        request.setAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE,
                Map.of(OrderMdcInterceptor.ORDER_ID_VARIABLE, "2f1c6c0e-5d1b-4b8e-9a43-0c7c1d7f8a11"));

        assertThat(interceptor.preHandle(request, response, new Object())).isTrue();
        assertThat(MDC.get(Correlation.MDC_TENANT_ID)).isEqualTo("tenant-1");
        assertThat(MDC.get(Correlation.MDC_ORDER_ID)).isEqualTo("2f1c6c0e-5d1b-4b8e-9a43-0c7c1d7f8a11");

        interceptor.afterCompletion(request, response, new Object(), null);
        assertThat(MDC.get(Correlation.MDC_TENANT_ID)).isNull();
        assertThat(MDC.get(Correlation.MDC_ORDER_ID)).isNull();
    }

    @Test
    void theHeaderOfACustomerIsNotLogged() {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/orders");
        request.addHeader(IdentityHeaders.TENANT_HEADER, "tenant-1");
        request.addHeader(IdentityHeaders.GROUPS_HEADER, "CUSTOMER");

        interceptor.preHandle(request, response, new Object());

        assertThat(MDC.get(Correlation.MDC_TENANT_ID)).isNull();
    }

    @Test
    void leavesOutValuesThatAreNotIds() {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/orders");
        request.addHeader(IdentityHeaders.TENANT_HEADER, "tenant 1\nforged=line");
        request.addHeader(IdentityHeaders.GROUPS_HEADER, "TENANT_OWNER");

        interceptor.preHandle(request, response, new Object());

        assertThat(MDC.get(Correlation.MDC_TENANT_ID)).isNull();
        assertThat(MDC.get(Correlation.MDC_ORDER_ID)).isNull();
    }
}
