package ec.barriomarket.payment.adapters.in.rest;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.shared.web.IdentityHeaders;
import org.springframework.core.MethodParameter;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

/** The caller: the header X-User-Id, which Kong sets from the claim sub (ADR-014). A customer has no tenant (BM-57). */
@Component
public class CustomerResolver implements HandlerMethodArgumentResolver {

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return CustomerId.class.equals(parameter.getParameterType());
    }

    @Override
    public CustomerId resolveArgument(MethodParameter parameter, ModelAndViewContainer mavContainer,
                                      NativeWebRequest webRequest, WebDataBinderFactory binderFactory) {
        return new CustomerId(IdentityHeaders.requiredId(IdentityHeaders.USER_HEADER,
                webRequest.getHeader(IdentityHeaders.USER_HEADER)));
    }
}
