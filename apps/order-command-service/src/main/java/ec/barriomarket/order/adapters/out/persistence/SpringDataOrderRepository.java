package ec.barriomarket.order.adapters.out.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;
import java.util.UUID;

public interface SpringDataOrderRepository extends JpaRepository<OrderJpaEntity, UUID> {

    Optional<OrderJpaEntity> findByIdAndTenantId(UUID id, String tenantId);

    Optional<OrderJpaEntity> findByIdAndCustomerId(UUID id, String customerId);

    Optional<OrderJpaEntity> findByCustomerIdAndIdempotencyKey(String customerId, UUID idempotencyKey);
}
