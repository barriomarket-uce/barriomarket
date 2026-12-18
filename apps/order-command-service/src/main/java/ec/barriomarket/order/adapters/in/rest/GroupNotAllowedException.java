package ec.barriomarket.order.adapters.in.rest;

import java.util.Arrays;
import java.util.List;

/** The caller belongs to none of the groups allowed for the endpoint (403). */
public class GroupNotAllowedException extends RuntimeException {

    private final transient List<Group> allowed;

    public GroupNotAllowedException(Group[] allowed) {
        super(allowed.length == 0
                ? "This operation is not available"
                : "This operation requires one of the groups " + Arrays.toString(allowed));
        this.allowed = List.of(allowed);
    }

    public List<Group> allowed() {
        return allowed;
    }
}
