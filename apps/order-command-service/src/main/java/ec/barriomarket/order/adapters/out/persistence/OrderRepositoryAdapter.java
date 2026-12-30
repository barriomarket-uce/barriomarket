package ec.barriomarket.order.adapters.out.persistence;

import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.ports.out.OrderRepository;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Component;

import java.util.Objects;
import java.util.Optional;

/** JPA implementation of {@link OrderRepository}; runs inside the use case transaction. */
@Component
public class OrderRepositoryAdapter implements OrderRepository {

    private final SpringDataOrderRepository jpa;

    public OrderRepositoryAdapter(SpringDataOrderRepository jpa) {
        this.jpa = jpa;
    }

    @Override
    public Optional<Order> findByIdAndTenant(OrderId id, String tenantId) {
        return jpa.findByIdAndTenantId(id.value(), tenantId).map(OrderPersistenceMapper::toDomain);
    }

    @Override
    public Optional<Order> findByIdAndCustomer(OrderId id, String customerId) {
        return jpa.findByIdAndCustomerId(id.value(), customerId).map(OrderPersistenceMapper::toDomain);
    }

    @Override
    public void save(Order order) {
        try {
            Optional<OrderJpaEntity> existing = jpa.findById(order.id().value());
            if (existing.isEmpty()) {
                jpa.saveAndFlush(OrderPersistenceMapper.newEntity(order));
                return;
            }
            OrderJpaEntity entity = existing.get();
            if (!Objects.equals(entity.getVersion(), order.version())) {
                throw new OrderConcurrencyException(order.id());
            }
            OrderPersistenceMapper.applyChanges(order.snapshot(), entity);
            // Flush here so a concurrent update surfaces as a domain exception, not at commit time.
            jpa.saveAndFlush(entity);
        } catch (OptimisticLockingFailureException e) {
            throw new OrderConcurrencyException(order.id());
        }
    }
}
