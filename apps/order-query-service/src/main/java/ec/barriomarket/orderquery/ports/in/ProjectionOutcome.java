package ec.barriomarket.orderquery.ports.in;

/** APPLIED when the row changed; IGNORED for repeated or outdated events. */
public enum ProjectionOutcome {
    APPLIED,
    IGNORED
}
