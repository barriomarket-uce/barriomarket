package ec.barriomarket.payment.adapters.in.rest;

/** The number is not the one of a test card (422). It may be a real card, so nothing about it is kept. */
class TestCardsOnlyException extends RuntimeException {

    TestCardsOnlyException() {
        super("The card is not a test card", null, false, false);
    }
}
