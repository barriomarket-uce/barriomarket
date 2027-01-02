package ec.barriomarket.tenant.adapters.in.rest;

import ec.barriomarket.shared.web.AllowedGroups;
import ec.barriomarket.tenant.domain.exception.DuplicateRucException;
import ec.barriomarket.tenant.domain.exception.InvalidRucException;
import ec.barriomarket.tenant.domain.exception.InvalidTenantTransitionException;
import ec.barriomarket.tenant.domain.exception.OperationNotAllowedException;
import ec.barriomarket.tenant.domain.exception.TenantNotFoundException;
import ec.barriomarket.tenant.domain.exception.UserAlreadyAssignedException;
import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.PlanTier;
import ec.barriomarket.tenant.domain.model.Ruc;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.TenantStatus;
import ec.barriomarket.tenant.domain.model.UserAccount;
import ec.barriomarket.tenant.domain.model.UserGroup;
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
import ec.barriomarket.tenant.ports.in.TenantUser;
import ec.barriomarket.tenant.ports.out.IdentityDirectoryUnavailableException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.BadSqlGrammarException;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;

import java.sql.SQLException;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(TenantController.class)
@Import(RequestDeadline.class)
class TenantControllerTest {

    private static final Instant NOW = Instant.parse("2026-12-10T12:00:00Z");
    private static final TenantId TENANT = TenantId.newId();
    private static final String VALID_TENANT = """
            {"tradeName": "La Esquina", "ruc": "1790011674001", "plan": "PRO"}
            """;

    @Autowired
    private MockMvc mvc;

    @MockitoBean
    private RegisterTenantUseCase registerTenant;
    @MockitoBean
    private GetTenantUseCase getTenant;
    @MockitoBean
    private SuspendTenantUseCase suspendTenant;
    @MockitoBean
    private ReactivateTenantUseCase reactivateTenant;
    @MockitoBean
    private ChangeTenantPlanUseCase changePlan;
    @MockitoBean
    private AssignUserUseCase assignUser;
    @MockitoBean
    private ListTenantUsersUseCase listUsers;

    /** Headers of a GLOBAL_ADMIN token: no tenant claim. */
    private static MockHttpServletRequestBuilder asAdmin(MockHttpServletRequestBuilder request) {
        return request.header("X-User-Id", "admin-sub").header("X-User-Groups", "GLOBAL_ADMIN");
    }

    private static MockHttpServletRequestBuilder asMember(MockHttpServletRequestBuilder request, String group) {
        return request.header("X-Tenant-Id", TENANT.toString()).header("X-User-Id", "member-sub")
                .header("X-User-Groups", group);
    }

    private static Tenant tenant() {
        return Tenant.restore(new Tenant.Snapshot(TENANT, "La Esquina", Ruc.of("1790011674001"), PlanTier.PRO,
                TenantStatus.ACTIVE, NOW, NOW, 0));
    }

    @Test
    void everyEndpointDeclaresItsGroups() {
        assertThat(Arrays.stream(TenantController.class.getDeclaredMethods())
                .filter(m -> m.isAnnotationPresent(PostMapping.class) || m.isAnnotationPresent(GetMapping.class)
                        || m.isAnnotationPresent(PutMapping.class)))
                .hasSize(7)
                .allSatisfy(m -> assertThat(m.getAnnotation(AllowedGroups.class)).as(m.getName()).isNotNull());
    }

    @Test
    void registerReturns201WithLocationAndTheAdminAsActor() throws Exception {
        when(registerTenant.register(any())).thenReturn(tenant());

        mvc.perform(asAdmin(post("/api/v1/tenants")).contentType(MediaType.APPLICATION_JSON).content(VALID_TENANT))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", "http://localhost/api/v1/tenants/" + TENANT))
                .andExpect(jsonPath("$.id").value(TENANT.toString()))
                .andExpect(jsonPath("$.rucType").value("PRIVATE_COMPANY"))
                .andExpect(jsonPath("$.status").value("ACTIVE"));

        ArgumentCaptor<RegisterTenantCommand> command = ArgumentCaptor.forClass(RegisterTenantCommand.class);
        verify(registerTenant).register(command.capture());
        assertThat(command.getValue().actor()).isEqualTo(
                new Actor("admin-sub", java.util.Set.of(UserGroup.GLOBAL_ADMIN), Optional.empty()));
        assertThat(command.getValue().ruc()).isEqualTo("1790011674001");
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF", "CUSTOMER", "COURIER"})
    void onlyGlobalAdminRegisters(String group) throws Exception {
        mvc.perform(asMember(post("/api/v1/tenants"), group).contentType(MediaType.APPLICATION_JSON)
                        .content(VALID_TENANT))
                .andExpect(status().isForbidden())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.allowedGroups[0]").value("GLOBAL_ADMIN"));
        verifyNoInteractions(registerTenant);
    }

    @Test
    void invalidBodiesAndRucsAre400() throws Exception {
        mvc.perform(asAdmin(post("/api/v1/tenants")).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"tradeName\": \"\", \"ruc\": \"123\", \"plan\": \"PRO\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.title").value("Validation failed"));

        when(registerTenant.register(any())).thenThrow(new InvalidRucException("Invalid check digit"));
        mvc.perform(asAdmin(post("/api/v1/tenants")).contentType(MediaType.APPLICATION_JSON).content(VALID_TENANT))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.title").value("Invalid RUC"));
    }

    @Test
    void duplicateRucIs409() throws Exception {
        when(registerTenant.register(any())).thenThrow(new DuplicateRucException("1790011674001"));
        mvc.perform(asAdmin(post("/api/v1/tenants")).contentType(MediaType.APPLICATION_JSON).content(VALID_TENANT))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.title").value("Duplicate RUC"));
    }

    @Test
    void missingUserHeaderIs400() throws Exception {
        mvc.perform(get("/api/v1/tenants/{id}", TENANT).header("X-User-Groups", "GLOBAL_ADMIN"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.title").value("Missing request context"));
    }

    @Test
    void ownerGetsItsTenant() throws Exception {
        when(getTenant.get(any(), eq(TENANT))).thenReturn(tenant());
        mvc.perform(asMember(get("/api/v1/tenants/{id}", TENANT), "TENANT_OWNER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ruc").value("1790011674001"))
                .andExpect(jsonPath("$.plan").value("PRO"));
    }

    @Test
    void anotherTenantIs404() throws Exception {
        TenantId other = TenantId.newId();
        when(getTenant.get(any(), eq(other))).thenThrow(new TenantNotFoundException(other));
        mvc.perform(asMember(get("/api/v1/tenants/{id}", other), "TENANT_STAFF"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.tenantId").value(other.toString()));
    }

    @ParameterizedTest
    @ValueSource(strings = {"CUSTOMER", "COURIER"})
    void customersAndCouriersCannotReadTenants(String group) throws Exception {
        mvc.perform(asMember(get("/api/v1/tenants/{id}", TENANT), group)).andExpect(status().isForbidden());
        verifyNoInteractions(getTenant);
    }

    @Test
    void suspendAndReactivateReturn204() throws Exception {
        mvc.perform(asAdmin(post("/api/v1/tenants/{id}/suspension", TENANT))).andExpect(status().isNoContent());
        mvc.perform(asAdmin(post("/api/v1/tenants/{id}/reactivation", TENANT))).andExpect(status().isNoContent());
        verify(suspendTenant).suspend(any(), eq(TENANT));
        verify(reactivateTenant).reactivate(any(), eq(TENANT));
    }

    @Test
    void ownerCannotSuspend() throws Exception {
        mvc.perform(asMember(post("/api/v1/tenants/{id}/suspension", TENANT), "TENANT_OWNER"))
                .andExpect(status().isForbidden());
        verifyNoInteractions(suspendTenant);
    }

    @Test
    void invalidTransitionIs409WithBothStatuses() throws Exception {
        doThrow(new InvalidTenantTransitionException(TENANT, TenantStatus.SUSPENDED, TenantStatus.SUSPENDED))
                .when(suspendTenant).suspend(any(), eq(TENANT));
        mvc.perform(asAdmin(post("/api/v1/tenants/{id}/suspension", TENANT)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.currentStatus").value("SUSPENDED"))
                .andExpect(jsonPath("$.requestedStatus").value("SUSPENDED"));
    }

    @Test
    void changePlanReturnsTheTenant() throws Exception {
        when(changePlan.changePlan(any(), eq(TENANT), eq("PRO"))).thenReturn(tenant());
        mvc.perform(asAdmin(put("/api/v1/tenants/{id}/plan", TENANT)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"plan\": \"PRO\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.plan").value("PRO"));
    }

    @Test
    void assignReturns201ForANewUserAnd200ForARetry() throws Exception {
        UserAccount account = new UserAccount(new Email("cajero@x.ec"), TENANT, UserGroup.TENANT_STAFF, "member-sub",
                NOW);
        when(assignUser.assign(any())).thenReturn(new AssignmentResult(account, true),
                new AssignmentResult(account, false));
        String body = "{\"email\": \"cajero@x.ec\", \"group\": \"TENANT_STAFF\"}";

        mvc.perform(asMember(post("/api/v1/tenants/{id}/users", TENANT), "TENANT_OWNER")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.email").value("cajero@x.ec"))
                .andExpect(jsonPath("$.group").value("TENANT_STAFF"));
        mvc.perform(asMember(post("/api/v1/tenants/{id}/users", TENANT), "TENANT_OWNER")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk());

        ArgumentCaptor<AssignUserCommand> command = ArgumentCaptor.forClass(AssignUserCommand.class);
        verify(assignUser, org.mockito.Mockito.times(2)).assign(command.capture());
        assertThat(command.getValue().actor().tenantId()).contains(TENANT.toString());
        assertThat(command.getValue().tenantId()).isEqualTo(TENANT);
    }

    @Test
    void staffCannotAssignUsers() throws Exception {
        mvc.perform(asMember(post("/api/v1/tenants/{id}/users", TENANT), "TENANT_STAFF")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\": \"a@x.ec\", \"group\": \"COURIER\"}"))
                .andExpect(status().isForbidden());
        verifyNoInteractions(assignUser);
    }

    @Test
    void assignmentErrorsMapTo403And409And503() throws Exception {
        String body = "{\"email\": \"a@x.ec\", \"group\": \"TENANT_OWNER\"}";
        when(assignUser.assign(any()))
                .thenThrow(new OperationNotAllowedException("Group TENANT_OWNER cannot be assigned"))
                .thenThrow(new UserAlreadyAssignedException("other tenant"))
                .thenThrow(new IdentityDirectoryUnavailableException("timeout", null));

        mvc.perform(asMember(post("/api/v1/tenants/{id}/users", TENANT), "TENANT_OWNER")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isForbidden());
        mvc.perform(asMember(post("/api/v1/tenants/{id}/users", TENANT), "TENANT_OWNER")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isConflict());
        mvc.perform(asMember(post("/api/v1/tenants/{id}/users", TENANT), "TENANT_OWNER")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().string("Retry-After", "2"))
                .andExpect(jsonPath("$.title").value("Identity directory unavailable"))
                .andExpect(jsonPath("$.detail").value(containsString("may exist there without the assignment")));
    }

    /** The same failure of the database means something else in a read and in a change. */
    @Test
    void aDatabaseThatDoesNotAnswerIsA503ThatSaysWhatMayHaveChanged() throws Exception {
        QueryTimeoutException late = new QueryTimeoutException("late");
        when(getTenant.get(any(), any())).thenThrow(late);
        when(listUsers.list(any(), any())).thenThrow(late);
        when(registerTenant.register(any())).thenThrow(late);
        doThrow(late).when(suspendTenant).suspend(any(), any());
        doThrow(late).when(reactivateTenant).reactivate(any(), any());
        when(changePlan.changePlan(any(), any(), any())).thenThrow(late);
        when(assignUser.assign(any())).thenThrow(late);

        for (MockHttpServletRequestBuilder read : List.of(get("/api/v1/tenants/{id}", TENANT),
                get("/api/v1/tenants/{id}/users", TENANT))) {
            expectNotConfirmed(read, "Nothing changes");
        }
        for (MockHttpServletRequestBuilder change : List.of(
                post("/api/v1/tenants").content(VALID_TENANT),
                post("/api/v1/tenants/{id}/suspension", TENANT),
                post("/api/v1/tenants/{id}/reactivation", TENANT),
                put("/api/v1/tenants/{id}/plan", TENANT).content("{\"plan\": \"PRO\"}"),
                post("/api/v1/tenants/{id}/users", TENANT)
                        .content("{\"email\": \"a@x.ec\", \"group\": \"COURIER\"}"))) {
            expectNotConfirmed(change, "may have been stored");
        }
    }

    private void expectNotConfirmed(MockHttpServletRequestBuilder request, String detail) throws Exception {
        mvc.perform(asAdmin(request).contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().string("Retry-After", "2"))
                .andExpect(jsonPath("$.title").value("Not confirmed"))
                .andExpect(jsonPath("$.detail").value(containsString(detail)));
    }

    /** Trying again would not help: it is not hidden behind a 503. */
    @Test
    void anErrorOfTheServiceIsNotA503() {
        when(getTenant.get(any(), any()))
                .thenThrow(new BadSqlGrammarException("read", "SELECT", new SQLException("no table")));

        assertThatThrownBy(() -> mvc.perform(asAdmin(get("/api/v1/tenants/{id}", TENANT))))
                .hasCauseInstanceOf(BadSqlGrammarException.class);
    }

    @Test
    void listUsersShowsTheDirectoryStatus() throws Exception {
        UserAccount account = new UserAccount(new Email("a@x.ec"), TENANT, UserGroup.COURIER, "admin-sub", NOW);
        when(listUsers.list(any(), eq(TENANT))).thenReturn(List.of(new TenantUser(account, "CONFIRMED", true)));

        mvc.perform(asAdmin(get("/api/v1/tenants/{id}/users", TENANT)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].email").value("a@x.ec"))
                .andExpect(jsonPath("$[0].directoryStatus").value("CONFIRMED"))
                .andExpect(jsonPath("$[0].enabled").value(true));
    }

    @Test
    void anInvalidPathIdIs400() throws Exception {
        mvc.perform(asAdmin(get("/api/v1/tenants/{id}", "not-a-uuid"))).andExpect(status().isBadRequest());
        verifyNoInteractions(getTenant);
    }

    @Test
    void anInvalidTenantHeaderIs400() throws Exception {
        mvc.perform(get("/api/v1/tenants/{id}", UUID.randomUUID()).header("X-Tenant-Id", "bad value!")
                        .header("X-User-Id", "u").header("X-User-Groups", "TENANT_OWNER"))
                .andExpect(status().isBadRequest());
    }
}
