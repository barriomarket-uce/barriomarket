package ec.barriomarket.order.adapters.in.rest;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;

import java.util.Set;

/**
 * RBAC of the REST adapter: compares the X-User-Groups header (set by Kong from cognito:groups)
 * with {@link AllowedGroups} on the endpoint. Runs before the body is read and validated, so a caller
 * without the right group gets 403 even with an invalid body. Fails closed: an API endpoint without
 * {@link AllowedGroups} is denied. Tenant isolation is not decided here: every use case loads the
 * order by id and tenant, so another tenant's order is a 404.
 */
@Component
public class GroupAuthorizationInterceptor implements HandlerInterceptor {

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (!(handler instanceof HandlerMethod method)) {
            return true;
        }
        AllowedGroups allowed = method.getMethodAnnotation(AllowedGroups.class);
        Group[] required = allowed == null ? new Group[0] : allowed.value();
        Set<Group> groups = RequestContextResolver.groups(request.getHeader(RequestContextResolver.GROUPS_HEADER));
        for (Group group : required) {
            if (groups.contains(group)) {
                return true;
            }
        }
        throw new GroupNotAllowedException(required);
    }
}
