package ec.barriomarket.payment.adapters.in.rest;

import ec.barriomarket.shared.web.GroupAuthorizationInterceptor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.List;

@Configuration(proxyBeanMethods = false)
public class RestWebConfiguration implements WebMvcConfigurer {

    private final CustomerResolver customerResolver;
    private final GroupAuthorizationInterceptor groupAuthorizationInterceptor;

    public RestWebConfiguration(CustomerResolver customerResolver,
                                GroupAuthorizationInterceptor groupAuthorizationInterceptor) {
        this.customerResolver = customerResolver;
        this.groupAuthorizationInterceptor = groupAuthorizationInterceptor;
    }

    @Override
    public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
        resolvers.add(customerResolver);
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(groupAuthorizationInterceptor).addPathPatterns("/api/**");
    }
}
