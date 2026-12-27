package ec.barriomarket.tenant.adapters.in.rest;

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
    OpenAPI authTenantOpenApi() {
        return new OpenAPI()
                .info(new Info()
                        .title("auth-tenant-service")
                        .version("v1")
                        .contact(new Contact().name("BarrioMarket").url("https://github.com/barriomarket-uce/barriomarket"))
                        .description("""
                                Auth and Tenant context: tenant (merchant) life cycle and the assignment of Cognito \
                                users to a tenant. Every change stores the tenant and its domain event atomically \
                                (transactional outbox, topic tenant-events). Operations of a GLOBAL_ADMIN are \
                                audited in the logs. Errors use RFC 9457 problem details."""))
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

    /**
     * Identity and correlation headers, resolved outside the controller signature, and the 403 response.
     * The public configuration has none of them.
     */
    @Bean
    OperationCustomizer identityHeaders() {
        return (operation, handlerMethod) -> {
            if (handlerMethod.getBeanType() == PublicConfigController.class) {
                return operation;
            }
            operation
                    .addParametersItem(identityHeader(IdentityHeaders.TENANT_HEADER, 64, false, """
                            Tenant of the caller, from the claim tenant_id. Present for TENANT_OWNER and TENANT_STAFF; \
                            absent for GLOBAL_ADMIN, whose token has no tenant."""))
                    .addParametersItem(identityHeader(IdentityHeaders.USER_HEADER, 64, true,
                            "Caller, from the claim sub; recorded as the actor of every change."))
                    .addParametersItem(identityHeader(IdentityHeaders.GROUPS_HEADER, 512, true,
                            "Comma separated Cognito groups of the caller, from the claim cognito:groups."))
                    .addParametersItem(new HeaderParameter()
                            .name(CorrelationIdFilter.HEADER)
                            .required(false)
                            .description("Correlation id propagated to the logs and the Kafka headers; generated when absent.")
                            .schema(new StringSchema().maxLength(128)));
            AllowedGroups allowed = handlerMethod.getMethodAnnotation(AllowedGroups.class);
            if (allowed != null) {
                String groups = Arrays.stream(allowed.value()).map(Group::name).collect(Collectors.joining(", "));
                operation.getResponses().addApiResponse("403", new ApiResponse()
                        .description("The caller is in none of the groups " + groups
                                + ", or may not perform this operation on the tenant")
                        .content(new Content().addMediaType("application/problem+json",
                                new MediaType().schema(new Schema<>().$ref("#/components/schemas/ProblemDetail")))));
            }
            return operation;
        };
    }

    private static HeaderParameter identityHeader(String name, int maxLength, boolean required, String source) {
        return (HeaderParameter) new HeaderParameter()
                .name(name)
                .required(required)
                .description(source + " Set by Kong; any value sent by the client is replaced.")
                .schema(new StringSchema().maxLength(maxLength));
    }
}
