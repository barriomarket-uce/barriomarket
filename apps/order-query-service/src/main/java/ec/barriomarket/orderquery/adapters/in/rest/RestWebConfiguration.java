package ec.barriomarket.orderquery.adapters.in.rest;

import ec.barriomarket.shared.web.GroupAuthorizationInterceptor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.List;

@Configuration(proxyBeanMethods = false)
public class RestWebConfiguration implements WebMvcConfigurer {

    private final ViewerResolver viewerResolver;
    private final OrderMdcInterceptor orderMdcInterceptor;
    private final GroupAuthorizationInterceptor groupAuthorizationInterceptor;

    public RestWebConfiguration(ViewerResolver viewerResolver, OrderMdcInterceptor orderMdcInterceptor,
                                GroupAuthorizationInterceptor groupAuthorizationInterceptor) {
        this.viewerResolver = viewerResolver;
        this.orderMdcInterceptor = orderMdcInterceptor;
        this.groupAuthorizationInterceptor = groupAuthorizationInterceptor;
    }

    @Override
    public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
        resolvers.add(viewerResolver);
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        // MDC first, so a 403 is logged with the tenant and the order id.
        registry.addInterceptor(orderMdcInterceptor).addPathPatterns("/api/**");
        registry.addInterceptor(groupAuthorizationInterceptor).addPathPatterns("/api/**");
    }
}
