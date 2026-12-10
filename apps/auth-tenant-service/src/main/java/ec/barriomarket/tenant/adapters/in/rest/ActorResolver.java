package ec.barriomarket.tenant.adapters.in.rest;

import ec.barriomarket.shared.web.Group;
import ec.barriomarket.shared.web.IdentityHeaders;
import ec.barriomarket.shared.web.InvalidIdentityHeaderException;
import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.UserGroup;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.MethodParameter;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Builds the {@link Actor} of a request from the identity headers that Kong sets (ADR-014):
 * <ul>
 *   <li>X-User-Id: claim sub (required);</li>
 *   <li>X-Tenant-Id: claim tenant_id (optional: GLOBAL_ADMIN has none; tenant users always do);</li>
 *   <li>X-User-Groups: claim cognito:groups.</li>
 * </ul>
 */
@Component
public class ActorResolver implements HandlerMethodArgumentResolver {

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return Actor.class.equals(parameter.getParameterType());
    }

    @Override
    public Actor resolveArgument(MethodParameter parameter, ModelAndViewContainer mavContainer,
                                 NativeWebRequest webRequest, WebDataBinderFactory binderFactory) {
        HttpServletRequest request = webRequest.getNativeRequest(HttpServletRequest.class);
        if (request == null) {
            throw new InvalidIdentityHeaderException("No HTTP request");
        }
        return resolve(request);
    }

    static Actor resolve(HttpServletRequest request) {
        String user = IdentityHeaders.requiredId(IdentityHeaders.USER_HEADER,
                request.getHeader(IdentityHeaders.USER_HEADER));
        Optional<String> tenant = IdentityHeaders.optionalId(IdentityHeaders.TENANT_HEADER,
                request.getHeader(IdentityHeaders.TENANT_HEADER));
        Set<UserGroup> groups = IdentityHeaders.groups(request.getHeader(IdentityHeaders.GROUPS_HEADER)).stream()
                .map(Group::name)
                .map(UserGroup::valueOf)
                .collect(Collectors.toSet());
        return new Actor(user, groups, tenant);
    }
}
