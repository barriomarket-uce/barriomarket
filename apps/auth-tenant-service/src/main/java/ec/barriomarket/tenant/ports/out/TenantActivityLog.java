package ec.barriomarket.tenant.ports.out;

/**
 * Logs tenant operations: every write at INFO once committed, and every operation of a
 * GLOBAL_ADMIN (reads included) as an audit line with the actor, the operation and the tenant.
 */
public interface TenantActivityLog {

    void record(TenantActivity activity);
}
