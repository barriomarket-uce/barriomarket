package ec.barriomarket.tenant.ports.in;

import ec.barriomarket.tenant.domain.model.UserAccount;

/**
 * @param account the assignment
 * @param created false when the same assignment already existed (the request was a retry)
 */
public record AssignmentResult(UserAccount account, boolean created) {
}
