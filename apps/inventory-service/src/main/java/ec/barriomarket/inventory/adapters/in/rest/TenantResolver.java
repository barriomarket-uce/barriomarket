package ec.barriomarket.inventory.adapters.in.rest;

import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.shared.web.IdentityHeaders;
import org.slf4j.MDC;
import org.springframework.core.MethodParameter;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

/** The store of the caller: the header X-Tenant-Id, which Kong sets from the claim tenant_id (ADR-014). */
@Component
public class TenantResolver implements HandlerMethodArgumentResolver {

    static final String MDC_TENANT_ID = "tenantId";

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return TenantId.class.equals(parameter.getParameterType());
    }

    @Override
    public TenantId resolveArgument(MethodParameter parameter, ModelAndViewContainer mavContainer,
                                    NativeWebRequest webRequest, WebDataBinderFactory binderFactory) {
        TenantId tenantId = TenantId.of(IdentityHeaders.requiredId(IdentityHeaders.TENANT_HEADER,
                webRequest.getHeader(IdentityHeaders.TENANT_HEADER)));
        MDC.put(MDC_TENANT_ID, tenantId.toString());
        return tenantId;
    }
}
