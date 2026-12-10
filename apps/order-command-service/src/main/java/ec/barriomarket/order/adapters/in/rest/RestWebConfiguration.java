package ec.barriomarket.order.adapters.in.rest;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.List;

@Configuration(proxyBeanMethods = false)
public class RestWebConfiguration implements WebMvcConfigurer {

    private final RequestContextResolver requestContextResolver;
    private final OrderMdcInterceptor orderMdcInterceptor;

    public RestWebConfiguration(RequestContextResolver requestContextResolver,
                                OrderMdcInterceptor orderMdcInterceptor) {
        this.requestContextResolver = requestContextResolver;
        this.orderMdcInterceptor = orderMdcInterceptor;
    }

    @Override
    public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
        resolvers.add(requestContextResolver);
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(orderMdcInterceptor).addPathPatterns("/api/**");
    }
}
