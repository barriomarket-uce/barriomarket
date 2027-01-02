package ec.barriomarket.tenant.adapters.in.rest;

import ec.barriomarket.shared.web.AllowedGroups;
import ec.barriomarket.shared.web.Group;
import ec.barriomarket.tenant.adapters.in.rest.dto.AssignUserRequest;
import ec.barriomarket.tenant.adapters.in.rest.dto.ChangePlanRequest;
import ec.barriomarket.tenant.adapters.in.rest.dto.RegisterTenantRequest;
import ec.barriomarket.tenant.adapters.in.rest.dto.TenantResponse;
import ec.barriomarket.tenant.adapters.in.rest.dto.TenantUserResponse;
import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.ports.in.AssignUserCommand;
import ec.barriomarket.tenant.ports.in.AssignUserUseCase;
import ec.barriomarket.tenant.ports.in.AssignmentResult;
import ec.barriomarket.tenant.ports.in.ChangeTenantPlanUseCase;
import ec.barriomarket.tenant.ports.in.GetTenantUseCase;
import ec.barriomarket.tenant.ports.in.ListTenantUsersUseCase;
import ec.barriomarket.tenant.ports.in.ReactivateTenantUseCase;
import ec.barriomarket.tenant.ports.in.RegisterTenantCommand;
import ec.barriomarket.tenant.ports.in.RegisterTenantUseCase;
import ec.barriomarket.tenant.ports.in.SuspendTenantUseCase;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;

import java.net.URI;
import java.util.List;
import java.util.UUID;

/**
 * Tenant life cycle and user assignment. {@link AllowedGroups} on each endpoint is its RBAC rule
 * (403); a tenant user asking for another tenant gets 404, so the API never reveals that it exists.
 */
@RestController
@RequestMapping("/api/v1/tenants")
@Tag(name = "tenants", description = "Tenants (merchants) and their users")
@ApiResponse(responseCode = "400", description = "Invalid request, body or identity headers",
        content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
public class TenantController {

    private static final String PROBLEM_JSON = "application/problem+json";
    private static final String NOT_READ = "The database did not answer in time; nothing changes, try again after Retry-After";
    private static final String NOT_CONFIRMED = """
            Nobody knows if the change was stored: it may have been, now or later. Read the tenant before repeating it""";

    private final RegisterTenantUseCase registerTenant;
    private final GetTenantUseCase getTenant;
    private final SuspendTenantUseCase suspendTenant;
    private final ReactivateTenantUseCase reactivateTenant;
    private final ChangeTenantPlanUseCase changePlan;
    private final AssignUserUseCase assignUser;
    private final ListTenantUsersUseCase listUsers;
    private final RequestDeadline deadline;

    TenantController(RegisterTenantUseCase registerTenant, GetTenantUseCase getTenant,
                     SuspendTenantUseCase suspendTenant, ReactivateTenantUseCase reactivateTenant,
                     ChangeTenantPlanUseCase changePlan, AssignUserUseCase assignUser,
                     ListTenantUsersUseCase listUsers, RequestDeadline deadline) {
        this.registerTenant = registerTenant;
        this.getTenant = getTenant;
        this.suspendTenant = suspendTenant;
        this.reactivateTenant = reactivateTenant;
        this.changePlan = changePlan;
        this.assignUser = assignUser;
        this.listUsers = listUsers;
        this.deadline = deadline;
    }

    @PostMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "registerTenant", summary = "Register a tenant",
            description = "Creates an ACTIVE tenant and records TenantRegistered (topic tenant-events).")
    @AllowedGroups(Group.GLOBAL_ADMIN)
    @ApiResponse(responseCode = "201", description = "Tenant registered; Location points to it")
    @ApiResponse(responseCode = "409", description = "A tenant with this RUC already exists",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "503", description = """
            Nobody knows if the tenant was stored: it may have been, now or later. Repeating the request is safe: a \
            tenant that was stored answers 409 (Duplicate RUC)""",
            headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "integer")),
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<TenantResponse> register(@Parameter(hidden = true) Actor actor,
                                                   @Valid @RequestBody RegisterTenantRequest body) {
        Tenant tenant = registerTenant.register(
                new RegisterTenantCommand(actor, body.tradeName(), body.ruc(), body.plan()));
        URI location = ServletUriComponentsBuilder.fromCurrentRequest().path("/{id}")
                .buildAndExpand(tenant.id().value()).toUri();
        return ResponseEntity.created(location).body(TenantResponse.of(tenant));
    }

    @GetMapping(path = "/{tenantId}", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "getTenant", summary = "Get a tenant",
            description = "GLOBAL_ADMIN sees every tenant; TENANT_OWNER and TENANT_STAFF only their own.")
    @AllowedGroups({Group.GLOBAL_ADMIN, Group.TENANT_OWNER, Group.TENANT_STAFF})
    @ApiResponse(responseCode = "200", description = "The tenant")
    @ApiResponse(responseCode = "404", description = "No such tenant, or it is not the caller's tenant",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "503", description = NOT_READ,
            headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "integer")),
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public TenantResponse get(@Parameter(hidden = true) Actor actor, @PathVariable UUID tenantId) {
        return TenantResponse.of(getTenant.get(actor, new TenantId(tenantId)));
    }

    @PostMapping("/{tenantId}/suspension")
    @Operation(operationId = "suspendTenant", summary = "Suspend a tenant",
            description = "ACTIVE -> SUSPENDED; records TenantSuspended. order-command-service then rejects its orders.")
    @AllowedGroups(Group.GLOBAL_ADMIN)
    @ApiResponse(responseCode = "204", description = "Tenant suspended")
    @ApiResponse(responseCode = "404", description = "No such tenant",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = "The tenant is not ACTIVE",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "503", description = NOT_CONFIRMED,
            headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "integer")),
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<Void> suspend(@Parameter(hidden = true) Actor actor, @PathVariable UUID tenantId) {
        suspendTenant.suspend(actor, new TenantId(tenantId));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{tenantId}/reactivation")
    @Operation(operationId = "reactivateTenant", summary = "Reactivate a tenant",
            description = "SUSPENDED -> ACTIVE; records TenantReactivated.")
    @AllowedGroups(Group.GLOBAL_ADMIN)
    @ApiResponse(responseCode = "204", description = "Tenant reactivated")
    @ApiResponse(responseCode = "404", description = "No such tenant",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = "The tenant is not SUSPENDED",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "503", description = NOT_CONFIRMED,
            headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "integer")),
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<Void> reactivate(@Parameter(hidden = true) Actor actor, @PathVariable UUID tenantId) {
        reactivateTenant.reactivate(actor, new TenantId(tenantId));
        return ResponseEntity.noContent().build();
    }

    @PutMapping(path = "/{tenantId}/plan", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "changeTenantPlan", summary = "Change the plan of a tenant",
            description = "Records TenantPlanChanged; the current plan is accepted and changes nothing.")
    @AllowedGroups(Group.GLOBAL_ADMIN)
    @ApiResponse(responseCode = "200", description = "The tenant with its plan")
    @ApiResponse(responseCode = "404", description = "No such tenant",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = "Concurrent update",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "503", description = NOT_CONFIRMED,
            headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "integer")),
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public TenantResponse changePlan(@Parameter(hidden = true) Actor actor, @PathVariable UUID tenantId,
                                     @Valid @RequestBody ChangePlanRequest body) {
        return TenantResponse.of(changePlan.changePlan(actor, new TenantId(tenantId), body.plan()));
    }

    @PostMapping(path = "/{tenantId}/users", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "assignUser", summary = "Assign a user to a tenant",
            description = """
                    Creates the user in the Cognito pool (custom:tenant_id and group; Cognito e-mails a temporary \
                    password) or completes an existing user of this tenant. Repeating the request is safe.""")
    @AllowedGroups({Group.GLOBAL_ADMIN, Group.TENANT_OWNER})
    @ApiResponse(responseCode = "201", description = "User assigned")
    @ApiResponse(responseCode = "200", description = "The same assignment already existed (retry)")
    @ApiResponse(responseCode = "404", description = "No such tenant, or it is not the caller's tenant",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = """
            The tenant is suspended, or the e-mail belongs to another tenant or group""",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "503", description = """
            The identity directory or the database did not answer in time. The user may exist in the directory, without \
            its group or without its assignment here. The same request, with the same e-mail and group, completes it""",
            headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "integer")),
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<TenantUserResponse> assignUser(@Parameter(hidden = true) Actor actor,
                                                         @PathVariable UUID tenantId,
                                                         @Valid @RequestBody AssignUserRequest body) {
        AssignmentResult result = deadline.change(() -> assignUser.assign(
                new AssignUserCommand(actor, new TenantId(tenantId), body.email(), body.group())));
        return ResponseEntity.status(result.created() ? 201 : 200).body(TenantUserResponse.of(result.account()));
    }

    @GetMapping(path = "/{tenantId}/users", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "listTenantUsers", summary = "List the users of a tenant",
            description = "The assignments of the tenant with the status of each user in the Cognito pool.")
    @AllowedGroups({Group.GLOBAL_ADMIN, Group.TENANT_OWNER})
    @ApiResponse(responseCode = "200", description = "Users of the tenant, ordered by e-mail")
    @ApiResponse(responseCode = "404", description = "No such tenant, or it is not the caller's tenant",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "503", description = """
            The identity directory or the database did not answer in time; nothing changes, try again after Retry-After""",
            headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "integer")),
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public List<TenantUserResponse> listUsers(@Parameter(hidden = true) Actor actor, @PathVariable UUID tenantId) {
        return deadline.read(() -> listUsers.list(actor, new TenantId(tenantId))).stream().map(TenantUserResponse::of)
                .toList();
    }
}
