package ec.barriomarket.order.adapters.out.persistence;

import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.Submission;
import ec.barriomarket.order.ports.out.DuplicateSubmissionException;
import ec.barriomarket.order.ports.out.OrderRepository;
import ec.barriomarket.order.ports.out.PlacedOrder;
import org.hibernate.exception.ConstraintViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/** JPA implementation of {@link OrderRepository}; runs inside the use case transaction. */
@Component
public class OrderRepositoryAdapter implements OrderRepository {

    /** V4__order_idempotency.sql */
    private static final String IDEMPOTENCY_CONSTRAINT = "orders_customer_idempotency_key";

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
    public Optional<PlacedOrder> findPlaced(String customerId, UUID idempotencyKey) {
        return jpa.findByCustomerIdAndIdempotencyKey(customerId, idempotencyKey)
                .map(e -> new PlacedOrder(new OrderId(e.getId()), e.getRequestHash()));
    }

    @Override
    public List<OrderId> findPaymentDue(int limit) {
        return jpa.findPaymentDue(limit).stream().map(OrderId::new).toList();
    }

    @Override
    public Optional<Order> lockIfPaymentDue(OrderId id) {
        return jpa.lockIfPaymentDue(id.value()).map(OrderPersistenceMapper::toDomain);
    }

    @Override
    public void place(Order order, Submission submission) {
        OrderJpaEntity entity = OrderPersistenceMapper.newEntity(order);
        entity.setSubmission(submission.key(), submission.requestHash());
        try {
            // Flush here so the constraint answers inside the use case, not at commit time
            jpa.saveAndFlush(entity);
        } catch (DataIntegrityViolationException e) {
            if (e.getCause() instanceof ConstraintViolationException violation
                    && IDEMPOTENCY_CONSTRAINT.equals(violation.getConstraintName())) {
                throw new DuplicateSubmissionException(e);
            }
            throw e;
        }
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
