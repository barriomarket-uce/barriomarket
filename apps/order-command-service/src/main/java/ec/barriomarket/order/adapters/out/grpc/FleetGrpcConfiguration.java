package ec.barriomarket.order.adapters.out.grpc;

import io.grpc.ManagedChannel;
import io.grpc.ManagedChannelBuilder;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Duration;
import java.util.concurrent.TimeUnit;

/**
 * Client of the gRPC port of fleet-dispatch-engine. The channel connects on the first call, so the
 * service starts and stays ready without the engine. Plaintext inside the cluster (ADR-004).
 */
@Configuration(proxyBeanMethods = false)
public class FleetGrpcConfiguration {

    /** Spring closes the channel through {@link GrpcTripCanceller#close()}. */
    @Bean(destroyMethod = "close")
    GrpcTripCanceller tripCanceller(@Value("${fleet.grpc.target}") String target,
                                    @Value("${fleet.grpc.deadline}") Duration deadline) {
        return new GrpcTripCanceller(channel(target), deadline);
    }

    static ManagedChannel channel(String target) {
        return ManagedChannelBuilder.forTarget(target)
                .usePlaintext()
                // Cancellations are rare: do not keep a connection open between them
                .idleTimeout(30, TimeUnit.SECONDS)
                .build();
    }
}
