package ec.barriomarket.order.ports.out;

/**
 * The work of a {@link UnitOfWork} ended well, but the database did not answer to the commit. It may be stored, or be
 * stored later: not finding it afterwards proves nothing.
 */
public class UnknownCommitException extends RuntimeException {

    public UnknownCommitException(Throwable cause) {
        super("The database did not confirm the transaction", cause);
    }
}
