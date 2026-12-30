package ec.barriomarket.inventory.adapters.in.grpc;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

import java.time.Duration;

/**
 * grpc.server.*
 *
 * @param port               0 for a free one
 * @param callTimeout        every call is answered within this time, counted from its arrival
 * @param maxCalls           calls in progress; the next ones are UNAVAILABLE at once
 * @param maxConnectionAge   the clients reconnect after this time and spread over the replicas
 * @param maxConnectionGrace time for the calls in progress of a connection that is too old
 * @param shutdownGrace      time for the calls in progress when the service stops
 */
@ConfigurationProperties("grpc.server")
public record GrpcServerProperties(
        @DefaultValue("9090") int port,
        @DefaultValue("2500ms") Duration callTimeout,
        @DefaultValue("100") int maxCalls,
        @DefaultValue("5m") Duration maxConnectionAge,
        @DefaultValue("10s") Duration maxConnectionGrace,
        @DefaultValue("5s") Duration shutdownGrace) {
}
