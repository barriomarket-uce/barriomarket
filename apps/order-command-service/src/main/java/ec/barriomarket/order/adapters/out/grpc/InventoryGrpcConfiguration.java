package ec.barriomarket.order.adapters.out.grpc;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Duration;

/** Client of the gRPC port of inventory-service. Like the others, it connects on the first call. */
@Configuration(proxyBeanMethods = false)
public class InventoryGrpcConfiguration {

    /** Spring closes the channel through {@link GrpcStockReservations#close()}. */
    @Bean(destroyMethod = "close")
    GrpcStockReservations stockReservations(@Value("${inventory.grpc.target}") String target,
                                            @Value("${inventory.grpc.deadline}") Duration deadline) {
        return new GrpcStockReservations(FleetGrpcConfiguration.channel(target), deadline);
    }
}
