package ec.barriomarket.tenant.adapters.in.rest;

import ec.barriomarket.shared.web.CorrelationIdFilter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;

import java.util.Map;
import java.util.regex.Pattern;

/**
 * Puts the tenant of the route (the tenant operated on, which for a GLOBAL_ADMIN is not its own) in
 * the MDC for the logs of the request. The correlation id is set earlier by
 * {@link CorrelationIdFilter}. Values that do not look like ids are left out.
 */
@Component
public class TenantMdcInterceptor implements HandlerInterceptor {

    static final String MDC_TENANT_ID = "tenantId";
    static final String TENANT_ID_VARIABLE = "tenantId";

    private static final Pattern SAFE = Pattern.compile("[A-Za-z0-9-]{1,64}");

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE) instanceof Map<?, ?> variables
                && variables.get(TENANT_ID_VARIABLE) instanceof String tenantId
                && SAFE.matcher(tenantId).matches()) {
            MDC.put(MDC_TENANT_ID, tenantId);
        }
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler,
                                Exception ex) {
        MDC.remove(MDC_TENANT_ID);
    }
}
