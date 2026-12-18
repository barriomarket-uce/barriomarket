package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.order.adapters.common.Correlation;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.media.StringSchema;
import io.swagger.v3.oas.models.parameters.HeaderParameter;
import io.swagger.v3.oas.models.servers.Server;
import org.springdoc.core.customizers.OperationCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.List;

@Configuration(proxyBeanMethods = false)
public class OpenApiConfiguration {

    @Bean
    OpenAPI orderCommandOpenApi() {
        return new OpenAPI()
                .info(new Info()
                        .title("order-command-service")
                        .version("v1")
                        .description("""
                                Write side of Core Order (CQRS): checkout and order state changes. Every change \
                                stores the order and its domain event atomically (transactional outbox); the events \
                                reach Kafka (order-events, order-ready-topic) asynchronously. Reads are served by \
                                order-query-service, so this API has no GET endpoints. Errors use RFC 9457 \
                                problem details."""))
                // Fixed relative server so the generated document does not depend on the host or port.
                .servers(List.of(new Server().url("/").description("Behind the Kong gateway")));
    }

    /** Identity and correlation headers, resolved outside the controller signature. */
    @Bean
    OperationCustomizer identityHeaders() {
        return (operation, handlerMethod) -> operation
                .addParametersItem(new HeaderParameter()
                        .name(RequestContextResolver.TENANT_HEADER)
                        .required(true)
                        .description("Tenant (merchant) of the request. Will come from the JWT claims in REQ-05.")
                        .schema(new StringSchema().maxLength(64)))
                .addParametersItem(new HeaderParameter()
                        .name(Correlation.HEADER)
                        .required(false)
                        .description("Correlation id propagated to the logs and the Kafka headers; generated when absent.")
                        .schema(new StringSchema().maxLength(128)));
    }
}
