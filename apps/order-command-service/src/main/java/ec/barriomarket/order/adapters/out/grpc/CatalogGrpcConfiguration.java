package ec.barriomarket.order.adapters.out.grpc;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Duration;

/**
 * Client of the gRPC port of catalog-service. The channel is like the one of the dispatch engine: it connects on the
 * first call, so this service starts and stays ready without the catalog.
 */
@Configuration(proxyBeanMethods = false)
public class CatalogGrpcConfiguration {

    /** Spring closes the channel through {@link GrpcStoreCatalog#close()}. */
    @Bean(destroyMethod = "close")
    GrpcStoreCatalog storeCatalog(@Value("${catalog.grpc.target}") String target,
                                  @Value("${catalog.grpc.deadline}") Duration deadline) {
        return new GrpcStoreCatalog(FleetGrpcConfiguration.channel(target), deadline);
    }
}
