package ec.barriomarket.order.adapters.in.rest;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.MethodParameter;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

import java.util.regex.Pattern;

/**
 * The only place that knows where the tenant and the customer come from. Today they are the
 * X-Tenant-Id and X-Customer-Id headers; with REQ-05 they will be read from the JWT claims that Kong
 * validates, without touching the controller or the use cases.
 */
@Component
public class RequestContextResolver implements HandlerMethodArgumentResolver {

    public static final String TENANT_HEADER = "X-Tenant-Id";
    public static final String CUSTOMER_HEADER = "X-Customer-Id";

    private static final Pattern ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}");

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return RequestContext.class.equals(parameter.getParameterType());
    }

    @Override
    public RequestContext resolveArgument(MethodParameter parameter, ModelAndViewContainer mavContainer,
                                          NativeWebRequest webRequest, WebDataBinderFactory binderFactory) {
        HttpServletRequest request = webRequest.getNativeRequest(HttpServletRequest.class);
        String tenant = request == null ? null : request.getHeader(TENANT_HEADER);
        String customer = request == null ? null : request.getHeader(CUSTOMER_HEADER);
        if (tenant == null || !ID.matcher(tenant).matches()) {
            throw new MissingRequestContextException(TENANT_HEADER + " header is missing or invalid");
        }
        if (customer != null && !ID.matcher(customer).matches()) {
            throw new MissingRequestContextException(CUSTOMER_HEADER + " header is invalid");
        }
        return new RequestContext(tenant, customer);
    }

    /** Customer of the request; creating an order requires it. */
    static String requireCustomer(RequestContext context) {
        if (context.customerId() == null) {
            throw new MissingRequestContextException(CUSTOMER_HEADER + " header is required");
        }
        return context.customerId();
    }
}
