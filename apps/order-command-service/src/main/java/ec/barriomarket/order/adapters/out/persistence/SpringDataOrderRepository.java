package ec.barriomarket.order.adapters.out.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface SpringDataOrderRepository extends JpaRepository<OrderJpaEntity, UUID> {

    Optional<OrderJpaEntity> findByIdAndTenantId(UUID id, String tenantId);

    Optional<OrderJpaEntity> findByIdAndCustomerId(UUID id, String customerId);

    Optional<OrderJpaEntity> findByCustomerIdAndIdempotencyKey(String customerId, UUID idempotencyKey);

    /** clock_timestamp() is the time of the statement, not the one of the start of the transaction. */
    @Query(nativeQuery = true, value = """
            SELECT id FROM orders WHERE status = 'CREATED' AND payment_due_at <= clock_timestamp()
            ORDER BY payment_due_at LIMIT :limit""")
    List<UUID> findPaymentDue(@Param("limit") int limit);

    @Query(nativeQuery = true, value = """
            SELECT * FROM orders WHERE id = :id AND status = 'CREATED' AND payment_due_at <= clock_timestamp()
            FOR UPDATE SKIP LOCKED""")
    Optional<OrderJpaEntity> lockIfPaymentDue(@Param("id") UUID id);
}
