package ec.barriomarket.orderquery.adapters.in.rest;

import ec.barriomarket.orderquery.domain.model.Viewer;
import ec.barriomarket.orderquery.domain.model.ViewerRole;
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

import java.util.EnumSet;
import java.util.Set;

/**
 * The only place of this service that knows where the reader comes from: the headers that Kong sets
 * from the claims of a validated Cognito access token ({@link IdentityHeaders}, ADR-014). X-User-Id
 * is required. TENANT_OWNER and TENANT_STAFF read as members of the tenant of X-Tenant-Id, required for
 * them; CUSTOMER reads as a customer, without a tenant; other groups grant nothing here.
 */
@Component
public class ViewerResolver implements HandlerMethodArgumentResolver {

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return Viewer.class.equals(parameter.getParameterType());
    }

    @Override
    public Viewer resolveArgument(MethodParameter parameter, ModelAndViewContainer mavContainer,
                                  NativeWebRequest webRequest, WebDataBinderFactory binderFactory) {
        HttpServletRequest request = webRequest.getNativeRequest(HttpServletRequest.class);
        if (request == null) {
            throw new InvalidIdentityHeaderException("No HTTP request");
        }
        return resolve(request);
    }

    static Viewer resolve(HttpServletRequest request) {
        Set<Group> groups = IdentityHeaders.groups(request.getHeader(IdentityHeaders.GROUPS_HEADER));
        String user = IdentityHeaders.requiredId(IdentityHeaders.USER_HEADER,
                request.getHeader(IdentityHeaders.USER_HEADER));
        return new Viewer(IdentityHeaders.merchantTenant(request.getHeader(IdentityHeaders.TENANT_HEADER), groups),
                user, roles(groups));
    }

    static Set<ViewerRole> roles(Set<Group> groups) {
        Set<ViewerRole> roles = EnumSet.noneOf(ViewerRole.class);
        if (IdentityHeaders.isMerchant(groups)) {
            roles.add(ViewerRole.TENANT_MEMBER);
        }
        if (groups.contains(Group.CUSTOMER)) {
            roles.add(ViewerRole.CUSTOMER);
        }
        return roles;
    }
}
