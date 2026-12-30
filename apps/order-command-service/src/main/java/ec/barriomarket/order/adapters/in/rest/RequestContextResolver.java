package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.shared.web.Group;
import ec.barriomarket.shared.web.IdentityHeaders;
import ec.barriomarket.shared.web.InvalidIdentityHeaderException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.MethodParameter;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

import java.util.Set;

/**
 * The only place of this service that knows where the caller identity comes from: the headers that
 * Kong sets from the claims of a validated Cognito access token ({@link IdentityHeaders}, ADR-014).
 * <ul>
 *   <li>X-Tenant-Id: claim tenant_id (required for TENANT_OWNER and TENANT_STAFF, ignored for the others);</li>
 *   <li>X-User-Id: claim sub (required; the customer of a new order);</li>
 *   <li>X-User-Groups: claim cognito:groups, comma separated (unknown groups are ignored).</li>
 * </ul>
 */
@Component
public class RequestContextResolver implements HandlerMethodArgumentResolver {

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return RequestContext.class.equals(parameter.getParameterType());
    }

    @Override
    public RequestContext resolveArgument(MethodParameter parameter, ModelAndViewContainer mavContainer,
                                          NativeWebRequest webRequest, WebDataBinderFactory binderFactory) {
        HttpServletRequest request = webRequest.getNativeRequest(HttpServletRequest.class);
        if (request == null) {
            throw new InvalidIdentityHeaderException("No HTTP request");
        }
        return resolve(request);
    }

    static RequestContext resolve(HttpServletRequest request) {
        Set<Group> groups = IdentityHeaders.groups(request.getHeader(IdentityHeaders.GROUPS_HEADER));
        String user = IdentityHeaders.requiredId(IdentityHeaders.USER_HEADER,
                request.getHeader(IdentityHeaders.USER_HEADER));
        return new RequestContext(IdentityHeaders.merchantTenant(
                request.getHeader(IdentityHeaders.TENANT_HEADER), groups), user, groups);
    }
}
