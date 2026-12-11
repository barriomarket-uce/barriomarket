package ec.barriomarket.shared.outbox;

import org.apache.avro.specific.SpecificRecord;

/** Turns the payload stored in an outbox row back into the Avro record that the relay sends. */
@FunctionalInterface
public interface OutboxPayloadCodec {

    /**
     * @param eventType the event type stored in the row (the Avro record name)
     * @param json      the Avro JSON encoding of the record
     */
    SpecificRecord fromJson(String eventType, String json);
}
