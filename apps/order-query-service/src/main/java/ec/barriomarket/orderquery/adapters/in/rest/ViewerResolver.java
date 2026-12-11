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
 * from the claims of a validated Cognito access token ({@link IdentityHeaders}, ADR-014). Orders
 * always belong to a tenant, so X-Tenant-Id and X-User-Id are required. TENANT_OWNER and TENANT_STAFF
 * read as tenant members, CUSTOMER as a customer; other groups grant nothing here.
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
        String tenant = IdentityHeaders.requiredId(IdentityHeaders.TENANT_HEADER,
                request.getHeader(IdentityHeaders.TENANT_HEADER));
        String user = IdentityHeaders.requiredId(IdentityHeaders.USER_HEADER,
                request.getHeader(IdentityHeaders.USER_HEADER));
        return new Viewer(tenant, user, roles(IdentityHeaders.groups(request.getHeader(IdentityHeaders.GROUPS_HEADER))));
    }

    static Set<ViewerRole> roles(Set<Group> groups) {
        Set<ViewerRole> roles = EnumSet.noneOf(ViewerRole.class);
        if (groups.contains(Group.TENANT_OWNER) || groups.contains(Group.TENANT_STAFF)) {
            roles.add(ViewerRole.TENANT_MEMBER);
        }
        if (groups.contains(Group.CUSTOMER)) {
            roles.add(ViewerRole.CUSTOMER);
        }
        return roles;
    }
}
