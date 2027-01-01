package ec.barriomarket.inventory.ports.in;

/**
 * The permission to start, which whoever waits for the result can take away. Starting and giving up are one single
 * decision: once one of them happens, the other one cannot.
 */
@FunctionalInterface
public interface StartPermit {

    /** For a caller that waits until the end. */
    StartPermit ALWAYS = () -> {
    };

    /** Called with the connection in hand, before the first statement. Throws if the caller already gave up. */
    void start();
}
