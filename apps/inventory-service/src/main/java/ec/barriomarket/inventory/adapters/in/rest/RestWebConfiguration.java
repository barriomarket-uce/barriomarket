package ec.barriomarket.inventory.adapters.in.rest;

import ec.barriomarket.shared.web.GroupAuthorizationInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.MDC;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.List;

@Configuration(proxyBeanMethods = false)
public class RestWebConfiguration implements WebMvcConfigurer {

    private final TenantResolver tenantResolver;
    private final GroupAuthorizationInterceptor groupAuthorizationInterceptor;

    public RestWebConfiguration(TenantResolver tenantResolver,
                                GroupAuthorizationInterceptor groupAuthorizationInterceptor) {
        this.tenantResolver = tenantResolver;
        this.groupAuthorizationInterceptor = groupAuthorizationInterceptor;
    }

    @Override
    public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
        resolvers.add(tenantResolver);
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            /** The threads of the server are reused. */
            @Override
            public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler,
                                        Exception ex) {
                MDC.remove(TenantResolver.MDC_TENANT_ID);
            }
        }).addPathPatterns("/api/**");
        registry.addInterceptor(groupAuthorizationInterceptor).addPathPatterns("/api/**");
    }
}
