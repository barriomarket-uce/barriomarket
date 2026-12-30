package ec.barriomarket.inventory.domain.model;

import ec.barriomarket.inventory.domain.event.StockConfirmed;
import ec.barriomarket.inventory.domain.event.StockEvent;
import ec.barriomarket.inventory.domain.event.StockReleased;
import ec.barriomarket.inventory.domain.event.StockReserved;
import ec.barriomarket.inventory.domain.exception.ReservationConflictException;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * The stock of one order, and the only place that decides how it changes (ADR-017). Every method that changes the
 * status returns the movement that the caller has to apply to the stock, in the same transaction; without a
 * movement, nothing changed.
 *
 * <p>A reservation is expired from its expiration time on, whether or not anything noticed it before: every method
 * receives the current time and settles that first.
 *
 * <p>An order that was released before its reservation arrived is recorded without a store or lines, so that
 * reservation is refused.
 */
public final class Reservation {

    /** What an order asks for. */
    public record Content(TenantId tenantId, StockLines lines) {

        public Content {
            Objects.requireNonNull(tenantId);
            Objects.requireNonNull(lines);
        }
    }

    private final OrderId orderId;
    private final Content content;
    private final Instant createdAt;
    private final Instant expiresAt;
    private ReservationStatus status;
    private Instant closedAt;

    private Reservation(OrderId orderId, Content content, ReservationStatus status, Instant createdAt,
                        Instant expiresAt, Instant closedAt) {
        this.orderId = Objects.requireNonNull(orderId);
        this.content = content;
        this.status = Objects.requireNonNull(status);
        this.createdAt = Objects.requireNonNull(createdAt);
        this.expiresAt = expiresAt;
        this.closedAt = closedAt;
        if ((content == null) != (expiresAt == null) || (content == null && status != ReservationStatus.RELEASED)) {
            throw new IllegalArgumentException("Only an order released before its reservation has no content");
        }
    }

    /** A new reservation. The caller applies {@link StockMovement#SET_ASIDE}. */
    public static Reservation open(OrderId orderId, Content content, Instant now, Duration timeToLive) {
        return new Reservation(orderId, Objects.requireNonNull(content), ReservationStatus.RESERVED, now,
                now.plus(timeToLive), null);
    }

    /** The record of a release that arrived before the reservation. */
    public static Reservation releasedBeforeReserving(OrderId orderId, Instant now) {
        return new Reservation(orderId, null, ReservationStatus.RELEASED, now, null, now);
    }

    /** A stored reservation. The content and the expiration are null for a release without a reservation. */
    public static Reservation restore(OrderId orderId, Content content, ReservationStatus status, Instant createdAt,
                                      Instant expiresAt, Instant closedAt) {
        return new Reservation(orderId, content, status, createdAt, expiresAt, closedAt);
    }

    /**
     * The same order arrives again. The reservation does not change, except when it had expired.
     *
     * @throws ReservationConflictException when the order asks for something else
     */
    public Optional<StockMovement> reserveAgain(Content repeated, Instant now) {
        if (content != null && !content.equals(repeated)) {
            throw new ReservationConflictException(orderId);
        }
        return expire(now);
    }

    public Optional<StockMovement> confirm(Instant now) {
        Optional<StockMovement> expired = expire(now);
        if (expired.isPresent() || status != ReservationStatus.RESERVED) {
            return expired;
        }
        close(ReservationStatus.CONFIRMED, now);
        return Optional.of(StockMovement.TAKE_OUT);
    }

    public Optional<StockMovement> release(Instant now) {
        Optional<StockMovement> expired = expire(now);
        if (expired.isPresent()) {
            return expired;
        }
        return switch (status) {
            case RESERVED -> {
                close(ReservationStatus.RELEASED, now);
                yield Optional.of(StockMovement.GIVE_BACK);
            }
            case CONFIRMED -> {
                close(ReservationStatus.RELEASED, now);
                yield Optional.of(StockMovement.RETURN);
            }
            case RELEASED, EXPIRED -> Optional.empty();
        };
    }

    /** Closes the reservation when its time is over. */
    public Optional<StockMovement> expire(Instant now) {
        if (status != ReservationStatus.RESERVED || now.isBefore(expiresAt)) {
            return Optional.empty();
        }
        close(ReservationStatus.EXPIRED, now);
        return Optional.of(StockMovement.GIVE_BACK);
    }

    private void close(ReservationStatus newStatus, Instant now) {
        status = newStatus;
        closedAt = now;
    }

    /** The event of the change that led to the current status. */
    public StockEvent event() {
        TenantId tenantId = content().orElseThrow(() -> new IllegalStateException(
                "The release of the order " + orderId + " moved no stock")).tenantId();
        UUID eventId = UUID.randomUUID();
        return switch (status) {
            case RESERVED -> new StockReserved(eventId, orderId, tenantId, createdAt, expiresAt);
            case CONFIRMED -> new StockConfirmed(eventId, orderId, tenantId, closedAt);
            case RELEASED -> new StockReleased(eventId, orderId, tenantId, closedAt, StockReleased.Reason.RELEASED);
            case EXPIRED -> new StockReleased(eventId, orderId, tenantId, closedAt, StockReleased.Reason.EXPIRED);
        };
    }

    public OrderId orderId() {
        return orderId;
    }

    /** Empty when the order was released before its reservation arrived. */
    public Optional<Content> content() {
        return Optional.ofNullable(content);
    }

    public ReservationStatus status() {
        return status;
    }

    public Instant createdAt() {
        return createdAt;
    }

    public Optional<Instant> expiresAt() {
        return Optional.ofNullable(expiresAt);
    }

    /** Time of the last change; empty while the units are set aside. */
    public Optional<Instant> closedAt() {
        return Optional.ofNullable(closedAt);
    }
}
