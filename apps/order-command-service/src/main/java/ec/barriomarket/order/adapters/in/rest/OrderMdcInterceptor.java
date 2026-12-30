package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.shared.web.CorrelationIdFilter;
import ec.barriomarket.shared.web.IdentityHeaders;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;

import java.util.Map;
import java.util.regex.Pattern;

/**
 * Puts the tenant of a merchant and, on the routes that carry it, the order id in the MDC for the logs of the
 * request. The correlation id is set earlier by {@link CorrelationIdFilter}. Values that do not look
 * like ids are left out; the request is still validated by the controller.
 */
@Component
public class OrderMdcInterceptor implements HandlerInterceptor {

    static final String ORDER_ID_VARIABLE = "orderId";

    private static final Pattern SAFE = Pattern.compile("[A-Za-z0-9._:-]{1,64}");

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        // The header of a customer is ignored everywhere, so the logs do not show it either
        if (IdentityHeaders.isMerchant(IdentityHeaders.groups(request.getHeader(IdentityHeaders.GROUPS_HEADER)))) {
            putIfSafe(Correlation.MDC_TENANT_ID, request.getHeader(IdentityHeaders.TENANT_HEADER));
        }
        if (request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE) instanceof Map<?, ?> variables
                && variables.get(ORDER_ID_VARIABLE) instanceof String orderId) {
            putIfSafe(Correlation.MDC_ORDER_ID, orderId);
        }
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler,
                                Exception ex) {
        MDC.remove(Correlation.MDC_TENANT_ID);
        MDC.remove(Correlation.MDC_ORDER_ID);
    }

    private static void putIfSafe(String key, String value) {
        if (value != null && SAFE.matcher(value).matches()) {
            MDC.put(key, value);
        }
    }
}
