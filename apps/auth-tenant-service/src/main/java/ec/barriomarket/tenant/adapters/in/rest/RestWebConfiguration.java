package ec.barriomarket.tenant.adapters.in.rest;

import ec.barriomarket.shared.web.GroupAuthorizationInterceptor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.List;

@Configuration(proxyBeanMethods = false)
public class RestWebConfiguration implements WebMvcConfigurer {

    private final ActorResolver actorResolver;
    private final TenantMdcInterceptor tenantMdcInterceptor;
    private final GroupAuthorizationInterceptor groupAuthorizationInterceptor;

    public RestWebConfiguration(ActorResolver actorResolver, TenantMdcInterceptor tenantMdcInterceptor,
                                GroupAuthorizationInterceptor groupAuthorizationInterceptor) {
        this.actorResolver = actorResolver;
        this.tenantMdcInterceptor = tenantMdcInterceptor;
        this.groupAuthorizationInterceptor = groupAuthorizationInterceptor;
    }

    @Override
    public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
        resolvers.add(actorResolver);
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        // MDC first, so a 403 is logged with the tenant.
        registry.addInterceptor(tenantMdcInterceptor).addPathPatterns("/api/**");
        // The public configuration has no caller; every other endpoint stays denied without its groups.
        registry.addInterceptor(groupAuthorizationInterceptor).addPathPatterns("/api/**")
                .excludePathPatterns(PublicConfigController.PATH);
    }
}
