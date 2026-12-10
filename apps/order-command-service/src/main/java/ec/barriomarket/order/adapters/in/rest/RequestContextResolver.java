package ec.barriomarket.order.adapters.in.rest;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.MethodParameter;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

import java.util.EnumSet;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * The only place that knows where the caller identity comes from: the headers that Kong sets from
 * the claims of a validated Cognito access token (ADR-014). Kong removes any value sent by the
 * client, and the bm-apps NetworkPolicy only admits traffic from Kong, Prometheus and the namespace
 * itself. In local development (Docker Compose, no Kong) the client sends the headers directly.
 * <ul>
 *   <li>X-Tenant-Id: claim tenant_id (required);</li>
 *   <li>X-User-Id: claim sub (required; the customer of a new order);</li>
 *   <li>X-User-Groups: claim cognito:groups, comma separated (unknown groups are ignored).</li>
 * </ul>
 */
@Component
public class RequestContextResolver implements HandlerMethodArgumentResolver {

    public static final String TENANT_HEADER = "X-Tenant-Id";
    public static final String USER_HEADER = "X-User-Id";
    public static final String GROUPS_HEADER = "X-User-Groups";

    private static final Pattern ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}");
    private static final Pattern GROUP_NAME = Pattern.compile("[A-Za-z0-9_.-]{1,128}");
    private static final int MAX_GROUPS = 32;

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return RequestContext.class.equals(parameter.getParameterType());
    }

    @Override
    public RequestContext resolveArgument(MethodParameter parameter, ModelAndViewContainer mavContainer,
                                          NativeWebRequest webRequest, WebDataBinderFactory binderFactory) {
        HttpServletRequest request = webRequest.getNativeRequest(HttpServletRequest.class);
        if (request == null) {
            throw new MissingRequestContextException("No HTTP request");
        }
        return resolve(request);
    }

    static RequestContext resolve(HttpServletRequest request) {
        String tenant = request.getHeader(TENANT_HEADER);
        String user = request.getHeader(USER_HEADER);
        if (tenant == null || !ID.matcher(tenant).matches()) {
            throw new MissingRequestContextException(TENANT_HEADER + " header is missing or invalid");
        }
        if (user == null || !ID.matcher(user).matches()) {
            throw new MissingRequestContextException(USER_HEADER + " header is missing or invalid");
        }
        return new RequestContext(tenant, user, groups(request.getHeader(GROUPS_HEADER)));
    }

    /**
     * Parses the X-User-Groups header. A missing or empty header means no group; a malformed one is
     * rejected with 400 instead of being partly trusted.
     */
    static Set<Group> groups(String header) {
        Set<Group> groups = EnumSet.noneOf(Group.class);
        if (header == null || header.isBlank()) {
            return groups;
        }
        String[] names = header.split(",", -1);
        if (names.length > MAX_GROUPS) {
            throw new MissingRequestContextException(GROUPS_HEADER + " header has too many groups");
        }
        for (String raw : names) {
            String name = raw.trim();
            if (!GROUP_NAME.matcher(name).matches()) {
                throw new MissingRequestContextException(GROUPS_HEADER + " header is invalid");
            }
            Group.fromName(name).ifPresent(groups::add);
        }
        return groups;
    }
}
