package ec.barriomarket.order.ports.out;

/**
 * Records the commands applied to orders (state change and version), so the life cycle of an
 * order can be followed in the logs.
 */
public interface OrderCommandLog {

    /** Called inside the transaction of the command, after the order and its events are stored. */
    void commandApplied(OrderCommandApplied applied);
}
