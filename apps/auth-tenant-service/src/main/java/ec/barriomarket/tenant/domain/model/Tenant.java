package ec.barriomarket.tenant.domain.model;

import ec.barriomarket.tenant.domain.event.TenantEvent;
import ec.barriomarket.tenant.domain.event.TenantPlanChanged;
import ec.barriomarket.tenant.domain.event.TenantReactivated;
import ec.barriomarket.tenant.domain.event.TenantRegistered;
import ec.barriomarket.tenant.domain.event.TenantSuspended;
import ec.barriomarket.tenant.domain.exception.InvalidTenantException;
import ec.barriomarket.tenant.domain.exception.InvalidTenantTransitionException;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Aggregate root of the Auth and Tenant context: a merchant with its RUC, plan and status.
 * <pre>
 *   register -> ACTIVE --suspend--> SUSPENDED --reactivate--> ACTIVE
 * </pre>
 * Every change records one domain event carrying the version the tenant will have once stored;
 * {@code version} is the persisted version used for optimistic locking.
 */
public final class Tenant {

    static final int MAX_TRADE_NAME = 120;

    private final TenantId id;
    private final String tradeName;
    private final Ruc ruc;
    private final Instant createdAt;
    private final long version;
    private PlanTier plan;
    private TenantStatus status;
    private Instant updatedAt;
    private final List<TenantEvent> pendingEvents = new ArrayList<>();

    private Tenant(Snapshot s) {
        this.id = Objects.requireNonNull(s.id(), "id");
        this.tradeName = requireTradeName(s.tradeName());
        this.ruc = Objects.requireNonNull(s.ruc(), "ruc");
        this.plan = Objects.requireNonNull(s.plan(), "plan");
        this.status = Objects.requireNonNull(s.status(), "status");
        this.createdAt = Objects.requireNonNull(s.createdAt(), "createdAt");
        this.updatedAt = Objects.requireNonNull(s.updatedAt(), "updatedAt");
        this.version = s.version();
    }

    /** Registers a new ACTIVE tenant (version 0) and records {@link TenantRegistered}. */
    public static Tenant register(TenantId id, String tradeName, Ruc ruc, PlanTier plan, Instant now) {
        Tenant tenant = new Tenant(new Snapshot(id, tradeName, ruc, plan, TenantStatus.ACTIVE, now, now, 0L));
        tenant.pendingEvents.add(new TenantRegistered(UUID.randomUUID(), id, 0L, now, tenant.tradeName, ruc, plan,
                TenantStatus.ACTIVE));
        return tenant;
    }

    /** Rebuilds a stored tenant without recording events. */
    public static Tenant restore(Snapshot snapshot) {
        return new Tenant(snapshot);
    }

    /** ACTIVE -> SUSPENDED: the tenant stops receiving orders and users. */
    public void suspend(Instant now) {
        transition(TenantStatus.ACTIVE, TenantStatus.SUSPENDED, now);
        pendingEvents.add(new TenantSuspended(UUID.randomUUID(), id, nextVersion(), now));
    }

    /** SUSPENDED -> ACTIVE. */
    public void reactivate(Instant now) {
        transition(TenantStatus.SUSPENDED, TenantStatus.ACTIVE, now);
        pendingEvents.add(new TenantReactivated(UUID.randomUUID(), id, nextVersion(), now));
    }

    /**
     * Changes the plan in any status. Asking for the current plan changes nothing and records no
     * event (an idempotent PUT); returns whether the plan changed.
     */
    public boolean changePlan(PlanTier newPlan, Instant now) {
        Objects.requireNonNull(newPlan, "newPlan");
        if (newPlan == plan) {
            return false;
        }
        PlanTier previous = plan;
        plan = newPlan;
        updatedAt = now;
        pendingEvents.add(new TenantPlanChanged(UUID.randomUUID(), id, nextVersion(), now, previous, newPlan));
        return true;
    }

    private void transition(TenantStatus from, TenantStatus to, Instant now) {
        if (status != from) {
            throw new InvalidTenantTransitionException(id, status, to);
        }
        status = to;
        updatedAt = now;
    }

    /** One command changes a stored tenant at most once, so its event carries version + 1. */
    private long nextVersion() {
        return version + 1;
    }

    /** Returns the recorded events and forgets them. */
    public List<TenantEvent> pullEvents() {
        List<TenantEvent> events = List.copyOf(pendingEvents);
        pendingEvents.clear();
        return events;
    }

    public boolean isActive() {
        return status == TenantStatus.ACTIVE;
    }

    public Snapshot snapshot() {
        return new Snapshot(id, tradeName, ruc, plan, status, createdAt, updatedAt, version);
    }

    public TenantId id() {
        return id;
    }

    public String tradeName() {
        return tradeName;
    }

    public Ruc ruc() {
        return ruc;
    }

    public PlanTier plan() {
        return plan;
    }

    public TenantStatus status() {
        return status;
    }

    public long version() {
        return version;
    }

    public Instant createdAt() {
        return createdAt;
    }

    public Instant updatedAt() {
        return updatedAt;
    }

    private static String requireTradeName(String value) {
        String trimmed = value == null ? "" : value.strip();
        if (trimmed.length() < 2 || trimmed.length() > MAX_TRADE_NAME) {
            throw new InvalidTenantException("The trade name needs 2 to " + MAX_TRADE_NAME + " characters");
        }
        return trimmed;
    }

    /** Persisted state of a tenant. */
    public record Snapshot(TenantId id, String tradeName, Ruc ruc, PlanTier plan, TenantStatus status,
                           Instant createdAt, Instant updatedAt, long version) {
    }
}
