package ec.barriomarket.inventory.adapters.in.rest;

import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.shared.web.AllowedGroups;
import ec.barriomarket.shared.web.CorrelationIdFilter;
import ec.barriomarket.shared.web.Group;
import ec.barriomarket.shared.web.IdentityHeaders;
import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Contact;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.media.MediaType;
import io.swagger.v3.oas.models.media.Schema;
import io.swagger.v3.oas.models.media.StringSchema;
import io.swagger.v3.oas.models.parameters.HeaderParameter;
import io.swagger.v3.oas.models.responses.ApiResponse;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import io.swagger.v3.oas.models.servers.Server;
import org.springdoc.core.customizers.OperationCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.Arrays;
import java.util.List;
import java.util.stream.Collectors;

@Configuration(proxyBeanMethods = false)
public class OpenApiConfiguration {

    private static final String SECURITY_SCHEME = "cognitoAccessToken";

    @Bean
    OpenAPI inventoryOpenApi() {
        return new OpenAPI()
                .info(new Info()
                        .title("inventory-service")
                        .version("v1")
                        .contact(new Contact().name("BarrioMarket").url("https://github.com/barriomarket-uce/barriomarket"))
                        .description("""
                                Stock of the stores: a merchant reads the stock of their store and marks what is sold \
                                out, its owner sets the units for sale, and a customer reads what is left. The stock of the orders is set aside, confirmed and released by gRPC, \
                                inside the cluster. Errors use RFC 9457 problem details."""))
                // Fixed relative server so the generated document does not depend on the host or port.
                .servers(List.of(new Server().url("/").description("Behind the Kong gateway")))
                .components(new Components().addSecuritySchemes(SECURITY_SCHEME, new SecurityScheme()
                        .type(SecurityScheme.Type.HTTP)
                        .scheme("bearer")
                        .bearerFormat("JWT")
                        .description("""
                                Cognito access token (RS256) validated by Kong (ADR-014). Kong rejects ID tokens \
                                and sets the identity headers from the token claims.""")))
                .addSecurityItem(new SecurityRequirement().addList(SECURITY_SCHEME));
    }

    /** Identity and correlation headers, resolved outside the controller signature, and the 403 response. */
    @Bean
    OperationCustomizer identityHeaders() {
        return (operation, handlerMethod) -> {
            if (Arrays.asList(handlerMethod.getMethod().getParameterTypes()).contains(TenantId.class)) {
                operation.addParametersItem(identityHeader(IdentityHeaders.TENANT_HEADER, 64,
                        "Store of the caller (UUID), from the claim tenant_id."));
            }
            operation
                    .addParametersItem(identityHeader(IdentityHeaders.GROUPS_HEADER, 512,
                            "Comma separated Cognito groups of the caller, from the claim cognito:groups."))
                    .addParametersItem(new HeaderParameter()
                            .name(CorrelationIdFilter.HEADER)
                            .required(false)
                            .description("Correlation id propagated to the logs; generated when absent.")
                            .schema(new StringSchema().maxLength(128)));
            AllowedGroups allowed = handlerMethod.getMethodAnnotation(AllowedGroups.class);
            if (allowed != null) {
                String groups = Arrays.stream(allowed.value()).map(Group::name).collect(Collectors.joining(", "));
                operation.getResponses().addApiResponse("403", new ApiResponse()
                        .description("The caller is in none of the groups " + groups)
                        .content(new Content().addMediaType("application/problem+json",
                                new MediaType().schema(new Schema<>().$ref("#/components/schemas/ProblemDetail")))));
            }
            return operation;
        };
    }

    private static HeaderParameter identityHeader(String name, int maxLength, String source) {
        return (HeaderParameter) new HeaderParameter()
                .name(name)
                .required(true)
                .description(source + " Set by Kong; any value sent by the client is replaced.")
                .schema(new StringSchema().maxLength(maxLength));
    }
}
