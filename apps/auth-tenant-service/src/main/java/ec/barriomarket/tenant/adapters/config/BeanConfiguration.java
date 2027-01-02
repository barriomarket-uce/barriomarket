package ec.barriomarket.tenant.adapters.config;

import ec.barriomarket.tenant.adapters.out.logging.Slf4jTenantActivityLog;
import ec.barriomarket.tenant.application.AssignUserService;
import ec.barriomarket.tenant.application.ChangeTenantPlanService;
import ec.barriomarket.tenant.application.GetTenantService;
import ec.barriomarket.tenant.application.ListTenantUsersService;
import ec.barriomarket.tenant.application.ReactivateTenantService;
import ec.barriomarket.tenant.application.RegisterTenantService;
import ec.barriomarket.tenant.application.SuspendTenantService;
import ec.barriomarket.tenant.domain.service.RoleAssignmentPolicy;
import ec.barriomarket.tenant.domain.service.TenantAccessPolicy;
import ec.barriomarket.tenant.ports.in.AssignUserUseCase;
import ec.barriomarket.tenant.ports.in.ChangeTenantPlanUseCase;
import ec.barriomarket.tenant.ports.in.GetTenantUseCase;
import ec.barriomarket.tenant.ports.in.ListTenantUsersUseCase;
import ec.barriomarket.tenant.ports.in.ReactivateTenantUseCase;
import ec.barriomarket.tenant.ports.in.RegisterTenantUseCase;
import ec.barriomarket.tenant.ports.in.SuspendTenantUseCase;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import ec.barriomarket.tenant.ports.out.IdentityDirectory;
import ec.barriomarket.tenant.ports.out.TenantActivityLog;
import ec.barriomarket.tenant.ports.out.TenantRepository;
import ec.barriomarket.tenant.ports.out.UserAccountRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;

/**
 * Wires the framework-free application services and wraps each write use case in a transactional
 * decorator (READ COMMITTED; bm.transaction-timeout limits its statements).
 */
@Configuration(proxyBeanMethods = false)
public class BeanConfiguration {

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    TenantAccessPolicy tenantAccessPolicy() {
        return new TenantAccessPolicy();
    }

    @Bean
    RoleAssignmentPolicy roleAssignmentPolicy(TenantAccessPolicy access) {
        return new RoleAssignmentPolicy(access);
    }

    @Bean
    TenantActivityLog tenantActivityLog() {
        return new Slf4jTenantActivityLog();
    }

    @Bean
    TransactionTemplate useCaseTransaction(PlatformTransactionManager transactionManager,
                                           @Value("${bm.transaction-timeout}") Duration timeout) {
        TransactionTemplate template = new TransactionTemplate(transactionManager);
        template.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        template.setTimeout((int) timeout.toSeconds());
        return template;
    }

    @Bean
    RegisterTenantUseCase registerTenantUseCase(TenantRepository tenants, DomainEventPublisher publisher,
                                                TenantActivityLog activityLog, TenantAccessPolicy access, Clock clock,
                                                TransactionTemplate useCaseTransaction) {
        return new TransactionalRegisterTenantUseCase(
                new RegisterTenantService(tenants, publisher, activityLog, access, clock), useCaseTransaction);
    }

    @Bean
    GetTenantUseCase getTenantUseCase(TenantRepository tenants, DomainEventPublisher publisher,
                                      TenantActivityLog activityLog, TenantAccessPolicy access) {
        return new GetTenantService(tenants, publisher, activityLog, access);
    }

    @Bean
    SuspendTenantUseCase suspendTenantUseCase(TenantRepository tenants, DomainEventPublisher publisher,
                                              TenantActivityLog activityLog, TenantAccessPolicy access, Clock clock,
                                              TransactionTemplate useCaseTransaction) {
        return new TransactionalSuspendTenantUseCase(
                new SuspendTenantService(tenants, publisher, activityLog, access, clock), useCaseTransaction);
    }

    @Bean
    ReactivateTenantUseCase reactivateTenantUseCase(TenantRepository tenants, DomainEventPublisher publisher,
                                                    TenantActivityLog activityLog, TenantAccessPolicy access,
                                                    Clock clock, TransactionTemplate useCaseTransaction) {
        return new TransactionalReactivateTenantUseCase(
                new ReactivateTenantService(tenants, publisher, activityLog, access, clock), useCaseTransaction);
    }

    @Bean
    ChangeTenantPlanUseCase changeTenantPlanUseCase(TenantRepository tenants, DomainEventPublisher publisher,
                                                    TenantActivityLog activityLog, TenantAccessPolicy access,
                                                    Clock clock, TransactionTemplate useCaseTransaction) {
        return new TransactionalChangeTenantPlanUseCase(
                new ChangeTenantPlanService(tenants, publisher, activityLog, access, clock), useCaseTransaction);
    }

    @Bean
    AssignUserUseCase assignUserUseCase(TenantRepository tenants, DomainEventPublisher publisher,
                                        UserAccountRepository accounts, IdentityDirectory directory,
                                        TenantActivityLog activityLog, RoleAssignmentPolicy policy, Clock clock,
                                        TransactionTemplate useCaseTransaction) {
        return new TransactionalAssignUserUseCase(
                new AssignUserService(tenants, publisher, accounts, directory, activityLog, policy, clock),
                useCaseTransaction);
    }

    @Bean
    ListTenantUsersUseCase listTenantUsersUseCase(TenantRepository tenants, DomainEventPublisher publisher,
                                                  UserAccountRepository accounts, IdentityDirectory directory,
                                                  TenantActivityLog activityLog, TenantAccessPolicy access) {
        return new ListTenantUsersService(tenants, publisher, accounts, directory, activityLog, access);
    }
}
