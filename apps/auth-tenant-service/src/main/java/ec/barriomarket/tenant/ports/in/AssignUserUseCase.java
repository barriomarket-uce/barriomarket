package ec.barriomarket.tenant.ports.in;

public interface AssignUserUseCase {

    /**
     * Assigns a pool user (created and invited by e-mail when new) to the tenant with one group.
     * Repeating the same assignment is safe: it completes a partial earlier attempt and reports
     * {@code created = false}.
     */
    AssignmentResult assign(AssignUserCommand command);
}
